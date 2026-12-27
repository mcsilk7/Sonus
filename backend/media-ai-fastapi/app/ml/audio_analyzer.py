from __future__ import annotations

import logging
import subprocess
import threading
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from scipy import signal

logger = logging.getLogger(__name__)

EMBEDDING_DIM = 512
CLAP_SAMPLE_RATE = 48000
ANALYSIS_CLIP_SECONDS = 30.0
MIN_AUDIO_SAMPLES = CLAP_SAMPLE_RATE  # Require at least 1 second of decoded audio


@dataclass(slots=True)
class AudioAnalysisResult:
    embedding: np.ndarray  # shape (512,), float32, L2-normalized
    bpm: float
    energy: float


class AudioAnalysisError(Exception):
    pass


class ClapAudioAnalyzer:
    """
    Lazy singleton audio analyzer powered by LAION-CLAP (512-dim audio embeddings).
    Runs on CPU by default and automatically uses CUDA when available unless forced to CPU.
    Heavy ML dependencies (torch, transformers) are imported ONLY on first model load so
    the FastAPI streaming API process never loads model weights into RAM.
    """

    _instance: ClapAudioAnalyzer | None = None
    _init_lock = threading.Lock()

    def __init__(self, model_id: str, device_preference: str = "auto") -> None:
        self._model_id = model_id
        self._device_preference = device_preference
        self._model: Any = None
        self._processor: Any = None
        self._device: Any = None
        self._load_lock = threading.Lock()

    @classmethod
    def get_instance(
        cls,
        model_id: str = "laion/clap-htsat-unfused",
        device_preference: str = "auto",
    ) -> ClapAudioAnalyzer:
        if cls._instance is None:
            with cls._init_lock:
                if cls._instance is None:
                    cls._instance = cls(model_id=model_id, device_preference=device_preference)
        return cls._instance

    def _ensure_loaded(self) -> None:
        if self._model is not None and self._processor is not None:
            return

        with self._load_lock:
            if self._model is not None and self._processor is not None:
                return

            import torch
            from transformers import ClapModel, ClapProcessor

            if self._device_preference == "cuda" and torch.cuda.is_available():
                device = torch.device("cuda")
            elif self._device_preference == "auto" and torch.cuda.is_available():
                device = torch.device("cuda")
            else:
                device = torch.device("cpu")

            logger.info(
                "Loading LAION-CLAP model '%s' on device=%s (cached in HF_HOME)",
                self._model_id,
                device,
            )
            processor = ClapProcessor.from_pretrained(self._model_id)
            model = ClapModel.from_pretrained(self._model_id)
            model.to(device)
            model.eval()

            self._processor = processor
            self._model = model
            self._device = device
            logger.info("LAION-CLAP model loaded successfully on %s", device)

    def analyze_file(self, audio_path: Path) -> AudioAnalysisResult:
        if not audio_path.exists() or audio_path.stat().st_size == 0:
            raise AudioAnalysisError(f"Audio file missing or empty: {audio_path}")

        waveform = extract_middle_clip_pcm(
            audio_path=audio_path,
            clip_seconds=ANALYSIS_CLIP_SECONDS,
            sample_rate=CLAP_SAMPLE_RATE,
        )
        embedding = self._compute_clap_embedding(waveform)
        bpm = estimate_bpm(waveform, CLAP_SAMPLE_RATE)
        energy = estimate_energy(waveform, CLAP_SAMPLE_RATE)

        return AudioAnalysisResult(
            embedding=embedding,
            bpm=bpm,
            energy=energy,
        )

    def _compute_clap_embedding(self, waveform: np.ndarray) -> np.ndarray:
        self._ensure_loaded()
        import torch

        inputs = self._processor(
            audios=waveform,
            sampling_rate=CLAP_SAMPLE_RATE,
            return_tensors="pt",
        )
        inputs = {k: v.to(self._device) for k, v in inputs.items()}

        with torch.no_grad():
            features = self._model.get_audio_features(**inputs)
            if not isinstance(features, torch.Tensor):
                features = getattr(features, "pooler_output", features[0])

        vec = features[0].detach().cpu().numpy().astype(np.float32)
        if vec.shape != (EMBEDDING_DIM,):
            raise AudioAnalysisError(
                f"Unexpected CLAP embedding shape {vec.shape}; expected ({EMBEDDING_DIM},)"
            )

        norm = float(np.linalg.norm(vec))
        if not np.isfinite(norm) or norm < 1e-12:
            raise AudioAnalysisError("CLAP produced a zero or non-finite embedding vector")

        return (vec / norm).astype(np.float32)


def probe_duration_seconds(audio_path: Path) -> float | None:
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-show_entries",
        "format=duration",
        "-of",
        "default=noprint_wrappers=1:nokey=1",
        str(audio_path),
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=20,
            check=False,
        )
        if proc.returncode != 0:
            return None
        raw = proc.stdout.strip()
        if not raw or raw == "N/A":
            return None
        dur = float(raw)
        return dur if np.isfinite(dur) and dur > 0 else None
    except (ValueError, subprocess.SubprocessError):
        return None


def extract_middle_clip_pcm(
    audio_path: Path,
    clip_seconds: float = ANALYSIS_CLIP_SECONDS,
    sample_rate: int = CLAP_SAMPLE_RATE,
) -> np.ndarray:
    """
    Uses ffmpeg to extract a mono float32 clip (default 30s) centered on the track midpoint.
    """
    duration = probe_duration_seconds(audio_path)
    start_sec = 0.0
    if duration is not None and duration > clip_seconds:
        start_sec = max(0.0, (duration - clip_seconds) / 2.0)

    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-ss",
        f"{start_sec:.3f}",
        "-i",
        str(audio_path),
        "-t",
        f"{clip_seconds:.3f}",
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(sample_rate),
        "-f",
        "f32le",
        "pipe:1",
    ]
    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            timeout=60,
            check=False,
        )
    except subprocess.SubprocessError as exc:
        raise AudioAnalysisError(f"ffmpeg execution failed: {exc}") from exc

    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise AudioAnalysisError(f"ffmpeg decoding failed (rc={proc.returncode}): {err}")

    pcm = np.frombuffer(proc.stdout, dtype=np.float32)
    if pcm.size < MIN_AUDIO_SAMPLES:
        # Fallback: retry from start (0.0s) in case container seek metadata was inaccurate
        if start_sec > 0.0:
            return _decode_from_start(audio_path, clip_seconds, sample_rate)
        raise AudioAnalysisError(
            f"Decoded audio clip too short ({pcm.size} samples) for {audio_path}"
        )

    return np.nan_to_num(pcm, nan=0.0, posinf=0.0, neginf=0.0).copy()


def _decode_from_start(audio_path: Path, clip_seconds: float, sample_rate: int) -> np.ndarray:
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        "-i",
        str(audio_path),
        "-t",
        f"{clip_seconds:.3f}",
        "-vn",
        "-ac",
        "1",
        "-ar",
        str(sample_rate),
        "-f",
        "f32le",
        "pipe:1",
    ]
    proc = subprocess.run(cmd, capture_output=True, timeout=60, check=False)
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="ignore").strip()
        raise AudioAnalysisError(f"ffmpeg fallback decoding failed: {err}")
    pcm = np.frombuffer(proc.stdout, dtype=np.float32)
    if pcm.size < MIN_AUDIO_SAMPLES:
        raise AudioAnalysisError(f"Decoded audio clip too short ({pcm.size} samples)")
    return np.nan_to_num(pcm, nan=0.0, posinf=0.0, neginf=0.0).copy()


def estimate_energy(waveform: np.ndarray, sample_rate: int = CLAP_SAMPLE_RATE) -> float:
    """
    Computes a perceptually calibrated energy score in [0.0, 1.0] from short-window RMS.
    """
    frame_len = max(256, int(sample_rate * 0.05))  # 50 ms windows
    n_frames = waveform.size // frame_len
    if n_frames == 0:
        rms = float(np.sqrt(np.mean(np.square(waveform))))
        return float(np.clip(np.tanh(rms * 4.0), 0.0, 1.0))

    framed = waveform[: n_frames * frame_len].reshape(n_frames, frame_len)
    rms_frames = np.sqrt(np.mean(np.square(framed), axis=1))
    mean_rms = float(np.mean(rms_frames))
    p90_rms = float(np.percentile(rms_frames, 90))
    blended = 0.65 * mean_rms + 0.35 * p90_rms
    energy = float(np.clip(np.tanh(blended * 4.2), 0.0, 1.0))
    return round(energy, 4)


def estimate_bpm(waveform: np.ndarray, sample_rate: int = CLAP_SAMPLE_RATE) -> float:
    """
    Estimates tempo (BPM) via log-spectral-flux onset envelope + autocorrelation with
    a gentle perceptual tempo prior around 120 BPM. Pure numpy/scipy (no numba/librosa).
    """
    # Downsample by 4 (48 kHz -> 12 kHz) for fast STFT
    decim = 4
    ds_rate = sample_rate / decim
    audio_ds = waveform[::decim]

    nperseg = 512
    hop = 256
    if audio_ds.size < nperseg * 4:
        return 120.0

    _, _, zxx = signal.stft(
        audio_ds,
        fs=ds_rate,
        window="hann",
        nperseg=nperseg,
        noverlap=nperseg - hop,
    )
    mag = np.log1p(10.0 * np.abs(zxx))
    flux = np.maximum(0.0, np.diff(mag, axis=1)).mean(axis=0)
    if flux.size < 16 or float(np.std(flux)) < 1e-8:
        return 120.0

    flux = flux - np.mean(flux)
    n_fft = 1 << int(np.ceil(np.log2(flux.size * 2)))
    spec = np.fft.rfft(flux, n=n_fft)
    ac = np.fft.irfft(spec * np.conj(spec), n=n_fft)[: flux.size]

    env_fps = ds_rate / hop
    min_bpm, max_bpm = 60.0, 190.0
    min_lag = max(1, int(np.floor(60.0 * env_fps / max_bpm)))
    max_lag = min(ac.size - 2, int(np.ceil(60.0 * env_fps / min_bpm)))
    if max_lag <= min_lag:
        return 120.0

    lags = np.arange(min_lag, max_lag + 1, dtype=np.float64)
    bpms = 60.0 * env_fps / lags
    # Log-normal perceptual prior centered at 120 BPM to reduce octave confusion
    prior = np.exp(-0.5 * (np.log2(bpms / 120.0) / 0.85) ** 2)
    scored = ac[min_lag : max_lag + 1] * prior

    best_idx = int(np.argmax(scored))
    best_lag = min_lag + best_idx

    # Parabolic peak refinement
    if 0 < best_lag < ac.size - 1:
        y0, y1, y2 = float(ac[best_lag - 1]), float(ac[best_lag]), float(ac[best_lag + 1])
        denom = y0 - 2.0 * y1 + y2
        if abs(denom) > 1e-12:
            delta = 0.5 * (y0 - y2) / denom
            refined_lag = best_lag + float(np.clip(delta, -0.5, 0.5))
        else:
            refined_lag = float(best_lag)
    else:
        refined_lag = float(best_lag)

    bpm = float(60.0 * env_fps / max(refined_lag, 1.0))
    return round(float(np.clip(bpm, min_bpm, max_bpm)), 2)
