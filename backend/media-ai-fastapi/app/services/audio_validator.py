from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from pathlib import Path

logger = logging.getLogger(__name__)

MIN_VALID_AUDIO_BYTES = 16 * 1024  # 16 KB minimum for a real cached audio track

HLS_PROTOCOLS = frozenset({"m3u8", "m3u8_native", "hls"})

_AUDIO_MIME_BY_EXT: dict[str, str] = {
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "webm": "audio/webm",
    "ogg": "audio/ogg",
    "oga": "audio/ogg",
    "opus": "audio/ogg",
    "flac": "audio/flac",
    "wav": "audio/wav",
    "aac": "audio/aac",
}

_EXT_BY_AUDIO_MIME: dict[str, str] = {
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/mp4": "m4a",
    "audio/x-m4a": "m4a",
    "audio/webm": "webm",
    "audio/ogg": "ogg",
    "audio/opus": "ogg",
    "audio/flac": "flac",
    "audio/x-flac": "flac",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/aac": "aac",
}

_NON_AUDIO_MIME_PREFIXES = (
    "text/",
    "application/json",
    "application/xml",
    "application/xhtml",
    "application/vnd.apple.mpegurl",
    "application/x-mpegurl",
    "audio/mpegurl",
    "audio/x-mpegurl",
)

_GENERIC_BINARY_MIMES = frozenset(
    {
        "application/octet-stream",
        "binary/octet-stream",
        "application/force-download",
    }
)


@dataclass(slots=True)
class AudioValidationResult:
    valid: bool
    reason: str | None
    size_bytes: int
    mime_type: str
    extension: str
    duration_seconds: float | None = None


def is_hls_protocol(protocol: str | None) -> bool:
    if not protocol:
        return False
    lowered = protocol.strip().lower()
    return lowered in HLS_PROTOCOLS or "m3u8" in lowered


def is_hls_url(url: str | None) -> bool:
    if not url:
        return False
    lowered = url.strip().lower()
    path_only = lowered.split("?", 1)[0]
    return (
        path_only.endswith(".m3u8")
        or ".m3u8" in lowered
        or "/hls/" in lowered
        or lowered.endswith("/hls")
        or "playlist.m3u8" in lowered
    )


def is_hls_content_type(content_type: str | None) -> bool:
    if not content_type:
        return False
    base = content_type.split(";", 1)[0].strip().lower()
    return base in (
        "application/vnd.apple.mpegurl",
        "application/x-mpegurl",
        "audio/mpegurl",
        "audio/x-mpegurl",
    )


def is_hls_bytes(head: bytes) -> bool:
    if not head:
        return False
    stripped = head.lstrip(b"\xef\xbb\xbf \t\r\n")
    return stripped.startswith(b"#EXTM3U") or stripped.startswith(b"#EXT-X-")


def detect_poisoned_bytes(head: bytes) -> str | None:
    """
    Returns a non-None reason string if the leading bytes clearly indicate a
    non-audio payload (HLS playlist, HTML/XML error page, or JSON error body).
    """
    if not head:
        return "empty_payload"

    stripped = head.lstrip(b"\xef\xbb\xbf \t\r\n")
    lower = stripped[:64].lower()

    if stripped.startswith(b"#EXTM3U") or stripped.startswith(b"#EXT-X-"):
        return "hls_m3u8_playlist"
    if (
        lower.startswith(b"<html")
        or lower.startswith(b"<!doctype html")
        or lower.startswith(b"<?xml")
        or lower.startswith(b"<error")
        or lower.startswith(b"<head")
    ):
        return "html_or_xml_document"
    if stripped.startswith(b"{") or stripped.startswith(b"["):
        # Check if it looks like UTF-8 JSON text rather than random binary bytes
        try:
            sample = stripped[:128].decode("utf-8")
            if any(token in sample for token in ('":', '"error"', '"message"', '"status"', '"code"')):
                return "json_error_payload"
        except UnicodeDecodeError:
            pass
    return None


def detect_audio_container_from_bytes(head: bytes) -> tuple[str, str] | None:
    """
    Inspects magic bytes of an audio file / first chunk and returns `(mime_type, ext)`
    if a known audio container signature is detected, or `None` otherwise.
    """
    if not head or len(head) < 4:
        return None

    # MP3 with ID3v2 header
    if head[:3] == b"ID3":
        return ("audio/mpeg", "mp3")

    # WebM / Matroska (EBML header)
    if head[:4] == b"\x1a\x45\xdf\xa3":
        return ("audio/webm", "webm")

    # Ogg (Opus / Vorbis)
    if head[:4] == b"OggS":
        return ("audio/ogg", "ogg")

    # FLAC
    if head[:4] == b"fLaC":
        return ("audio/flac", "flac")

    # WAV (RIFF....WAVE)
    if len(head) >= 12 and head[:4] == b"RIFF" and head[8:12] == b"WAVE":
        return ("audio/wav", "wav")

    # ISO Base Media File Format (MP4 / M4A): size (4 bytes) + "ftyp"
    if len(head) >= 12 and head[4:8] == b"ftyp":
        return ("audio/mp4", "m4a")

    # Raw MPEG audio frame sync (MP3) or ADTS AAC sync, allowing small leading NUL padding
    trimmed = head.lstrip(b"\x00")
    if len(trimmed) >= 2 and trimmed[0] == 0xFF:
        b1 = trimmed[1]
        # ADTS AAC: 12-bit syncword 0xFFF with layer bits == 00
        if (b1 & 0xF6) == 0xF0:
            return ("audio/aac", "aac")
        # MPEG Audio (Layer I/II/III): 11-bit syncword (0xFFE0), non-zero layer & valid version
        if (b1 & 0xE0) == 0xE0 and (b1 & 0x18) != 0x08 and (b1 & 0x06) != 0x00:
            return ("audio/mpeg", "mp3")

    return None


def normalize_audio_mime_type(mime_type: str | None, ext: str | None = None) -> str:
    """
    Normalizes an audio Content-Type so `application/octet-stream`, `text/*`,
    or HLS playlist MIME types are never propagated as browser-playable audio.
    """
    if mime_type:
        base = mime_type.split(";", 1)[0].strip().lower()
        if (
            base
            and base not in _GENERIC_BINARY_MIMES
            and not any(base.startswith(p) for p in _NON_AUDIO_MIME_PREFIXES)
        ):
            if base == "audio/mp3":
                return "audio/mpeg"
            if base == "audio/x-m4a":
                return "audio/mp4"
            if base == "audio/opus":
                return "audio/ogg"
            if base.startswith("audio/"):
                return base

    if ext:
        cleaned_ext = ext.strip().lower().lstrip(".")
        if cleaned_ext in _AUDIO_MIME_BY_EXT:
            return _AUDIO_MIME_BY_EXT[cleaned_ext]

    return "audio/mpeg"


def extension_for_audio_mime(mime_type: str | None, fallback: str = "mp3") -> str:
    if mime_type:
        base = mime_type.split(";", 1)[0].strip().lower()
        if base in _EXT_BY_AUDIO_MIME:
            return _EXT_BY_AUDIO_MIME[base]
    return fallback.strip().lower().lstrip(".") or "mp3"


def _mime_ext_from_ffprobe_format(format_name: str, codec_name: str) -> tuple[str, str] | None:
    formats = {part.strip().lower() for part in format_name.split(",") if part.strip()}
    codec = codec_name.strip().lower()

    if "hls" in formats or "applehttp" in formats:
        return None
    if "mp3" in formats or codec == "mp3":
        return ("audio/mpeg", "mp3")
    if "matroska" in formats or "webm" in formats:
        return ("audio/webm", "webm")
    if "ogg" in formats:
        return ("audio/ogg", "ogg")
    if "flac" in formats or codec == "flac":
        return ("audio/flac", "flac")
    if "wav" in formats:
        return ("audio/wav", "wav")
    if "mp4" in formats or "m4a" in formats or "mov" in formats or "3gp" in formats:
        return ("audio/mp4", "m4a")
    if "aac" in formats or codec == "aac":
        return ("audio/aac", "aac")
    if codec == "opus":
        return ("audio/ogg", "ogg")
    return None


async def probe_audio_with_ffprobe(
    path: Path, timeout_seconds: float = 10.0
) -> tuple[bool, str | None, str | None, str | None, float | None]:
    """
    Runs `ffprobe` on `path` and verifies it contains a decodable audio stream
    (not an HLS manifest or corrupted file).
    Returns: `(ok, error_reason, detected_mime, detected_ext, duration_seconds)`.
    """
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-select_streams",
        "a:0",
        "-show_entries",
        "stream=codec_type,codec_name:format=format_name,duration",
        "-of",
        "json",
        str(path),
    ]
    try:
        proc = await asyncio.create_subprocess_exec(
            *cmd,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
    except FileNotFoundError:
        logger.debug("ffprobe binary not found; relying on magic-byte audio validation")
        return (True, None, None, None, None)

    try:
        stdout_bytes, stderr_bytes = await asyncio.wait_for(
            proc.communicate(), timeout=timeout_seconds
        )
    except asyncio.TimeoutError:
        try:
            proc.kill()
            await proc.communicate()
        except ProcessLookupError:
            pass
        return (False, "ffprobe_timeout", None, None, None)

    if proc.returncode != 0:
        err = stderr_bytes.decode("utf-8", errors="replace").strip()
        return (False, f"ffprobe_failed: {err[:160] or proc.returncode}", None, None, None)

    try:
        data = json.loads(stdout_bytes.decode("utf-8", errors="replace") or "{}")
    except json.JSONDecodeError:
        return (False, "ffprobe_invalid_json", None, None, None)

    streams = data.get("streams") or []
    if not streams:
        return (False, "ffprobe_no_audio_stream", None, None, None)

    stream0 = streams[0]
    if stream0.get("codec_type") != "audio":
        return (False, "ffprobe_non_audio_stream", None, None, None)

    fmt = data.get("format") or {}
    format_name = str(fmt.get("format_name") or "")
    codec_name = str(stream0.get("codec_name") or "")
    formats_set = {p.strip().lower() for p in format_name.split(",") if p.strip()}
    if formats_set & {"hls", "applehttp", "tty", "bin"}:
        return (False, f"ffprobe_rejected_format:{format_name}", None, None, None)

    duration_raw = fmt.get("duration")
    duration_seconds: float | None = None
    if duration_raw is not None:
        try:
            duration_seconds = float(duration_raw)
        except (TypeError, ValueError):
            duration_seconds = None
    if duration_seconds is not None and duration_seconds <= 0.0:
        return (False, "ffprobe_zero_duration", None, None, duration_seconds)

    detected = _mime_ext_from_ffprobe_format(format_name, codec_name)
    detected_mime = detected[0] if detected else None
    detected_ext = detected[1] if detected else None
    return (True, None, detected_mime, detected_ext, duration_seconds)


async def validate_audio_file(
    path: Path,
    *,
    expected_mime: str | None = None,
    expected_ext: str | None = None,
    min_bytes: int = MIN_VALID_AUDIO_BYTES,
    run_ffprobe: bool = True,
) -> AudioValidationResult:
    """
    Validates a local audio file before uploading it to R2/MinIO cache:
      1. File exists and size >= `min_bytes` (default 16 KB).
      2. Leading bytes are NOT `#EXTM3U`, HTML/XML, or JSON error payload.
      3. Magic bytes match a known audio container OR `ffprobe` verifies a real audio stream.
      4. Resolves an exact audio `Content-Type` (never `application/octet-stream`).
    """
    fallback_mime = normalize_audio_mime_type(expected_mime, expected_ext)
    fallback_ext = extension_for_audio_mime(fallback_mime, expected_ext or "mp3")

    if not path.is_file():
        return AudioValidationResult(
            valid=False,
            reason="file_missing",
            size_bytes=0,
            mime_type=fallback_mime,
            extension=fallback_ext,
        )

    size_bytes = path.stat().st_size
    if size_bytes < min_bytes:
        return AudioValidationResult(
            valid=False,
            reason=f"file_too_small ({size_bytes} < {min_bytes} bytes)",
            size_bytes=size_bytes,
            mime_type=fallback_mime,
            extension=fallback_ext,
        )

    try:
        with path.open("rb") as f:
            head = f.read(512)
    except OSError as exc:
        return AudioValidationResult(
            valid=False,
            reason=f"read_error: {exc}",
            size_bytes=size_bytes,
            mime_type=fallback_mime,
            extension=fallback_ext,
        )

    poison_reason = detect_poisoned_bytes(head)
    if poison_reason is not None:
        return AudioValidationResult(
            valid=False,
            reason=poison_reason,
            size_bytes=size_bytes,
            mime_type=fallback_mime,
            extension=fallback_ext,
        )

    magic_detected = detect_audio_container_from_bytes(head)
    resolved_mime = magic_detected[0] if magic_detected else fallback_mime
    resolved_ext = magic_detected[1] if magic_detected else fallback_ext
    duration_seconds: float | None = None

    if run_ffprobe:
        ok, err_reason, probe_mime, probe_ext, duration_seconds = await probe_audio_with_ffprobe(
            path
        )
        if not ok:
            return AudioValidationResult(
                valid=False,
                reason=err_reason or "ffprobe_validation_failed",
                size_bytes=size_bytes,
                mime_type=resolved_mime,
                extension=resolved_ext,
                duration_seconds=duration_seconds,
            )
        if probe_mime:
            resolved_mime = probe_mime
        if probe_ext:
            resolved_ext = probe_ext
    elif magic_detected is None:
        return AudioValidationResult(
            valid=False,
            reason="unrecognized_audio_magic_bytes",
            size_bytes=size_bytes,
            mime_type=resolved_mime,
            extension=resolved_ext,
        )

    resolved_mime = normalize_audio_mime_type(resolved_mime, resolved_ext)
    resolved_ext = extension_for_audio_mime(resolved_mime, resolved_ext)

    return AudioValidationResult(
        valid=True,
        reason=None,
        size_bytes=size_bytes,
        mime_type=resolved_mime,
        extension=resolved_ext,
        duration_seconds=duration_seconds,
    )
