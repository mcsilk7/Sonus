from __future__ import annotations

import hashlib
import mimetypes
import unicodedata
from dataclasses import dataclass
from pathlib import Path

from mutagen import File as MutagenFile

SUPPORTED_AUDIO_EXTENSIONS: frozenset[str] = frozenset(
    {".mp3", ".flac", ".m4a", ".mp4", ".ogg", ".opus", ".wav", ".webm", ".aac", ".wma"}
)

_EXT_MIME_MAP: dict[str, str] = {
    ".mp3": "audio/mpeg",
    ".flac": "audio/flac",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".ogg": "audio/ogg",
    ".opus": "audio/opus",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".aac": "audio/aac",
    ".wma": "audio/x-ms-wma",
}


@dataclass(slots=True)
class AudioFileMetadata:
    path: Path
    sha256: str
    extension: str
    file_size_bytes: int
    mime_type: str
    duration_ms: int | None
    title: str | None
    artist: str | None
    album: str | None


def compute_sha256(path: Path, chunk_size: int = 65536) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(chunk_size):
            digest.update(chunk)
    return digest.hexdigest()


def guess_mime_type(path: Path, mutagen_mimes: list[str] | None = None) -> str:
    if mutagen_mimes:
        for mime in mutagen_mimes:
            if mime and mime.startswith("audio/"):
                return mime
    ext = path.suffix.lower()
    if ext in _EXT_MIME_MAP:
        return _EXT_MIME_MAP[ext]
    guessed, _ = mimetypes.guess_type(str(path))
    return guessed or "application/octet-stream"


def _first_tag(tags: object, keys: tuple[str, ...]) -> str | None:
    if tags is None:
        return None
    for key in keys:
        try:
            value = tags.get(key)  # type: ignore[attr-defined]
        except Exception:
            value = None
        if isinstance(value, list) and value:
            text = str(value[0]).strip()
            if text:
                return text
        elif isinstance(value, str) and value.strip():
            return value.strip()
    return None


def extract_audio_metadata(path: Path) -> AudioFileMetadata:
    sha256 = compute_sha256(path)
    file_size_bytes = path.stat().st_size
    ext = path.suffix.lower() or ".mp3"

    duration_ms: int | None = None
    title: str | None = None
    artist: str | None = None
    album: str | None = None
    mutagen_mimes: list[str] | None = None

    audio_easy = MutagenFile(path, easy=True)
    if audio_easy is not None:
        if getattr(audio_easy, "info", None) is not None and getattr(audio_easy.info, "length", None):
            duration_ms = max(0, int(round(float(audio_easy.info.length) * 1000)))
        mutagen_mimes = list(getattr(audio_easy, "mime", []) or [])
        title = _first_tag(audio_easy.tags, ("title",))
        artist = _first_tag(audio_easy.tags, ("artist", "albumartist", "performer"))
        album = _first_tag(audio_easy.tags, ("album",))
    else:
        audio_raw = MutagenFile(path)
        if audio_raw is not None:
            if getattr(audio_raw, "info", None) is not None and getattr(audio_raw.info, "length", None):
                duration_ms = max(0, int(round(float(audio_raw.info.length) * 1000)))
            mutagen_mimes = list(getattr(audio_raw, "mime", []) or [])

    mime_type = guess_mime_type(path, mutagen_mimes)

    return AudioFileMetadata(
        path=path,
        sha256=sha256,
        extension=ext,
        file_size_bytes=file_size_bytes,
        mime_type=mime_type,
        duration_ms=duration_ms,
        title=title,
        artist=artist,
        album=album,
    )


def build_audio_filename_index(audio_dir: Path) -> dict[str, Path]:
    """
    Build a Unicode-normalized (NFC) lookup table of filenames inside audio_dir
    so legacy paths resolve reliably across Linux/macOS NFD/NFC differences.
    """
    index: dict[str, Path] = {}
    if not audio_dir.exists():
        return index

    for candidate in audio_dir.rglob("*"):
        if not candidate.is_file():
            continue
        rel_posix = candidate.relative_to(audio_dir).as_posix()
        index.setdefault(unicodedata.normalize("NFC", rel_posix), candidate)
        index.setdefault(unicodedata.normalize("NFC", candidate.name), candidate)
    return index


def resolve_audio_file(
    legacy_file_path: str | None,
    audio_dir: Path,
    legacy_prefix: str,
    filename_index: dict[str, Path],
) -> Path | None:
    if not legacy_file_path or not legacy_file_path.strip():
        return None

    raw = legacy_file_path.strip().replace("\\", "/")
    normalized_prefix = legacy_prefix.strip().replace("\\", "/").rstrip("/")

    rel_candidate = raw
    if normalized_prefix and raw.startswith(normalized_prefix + "/"):
        rel_candidate = raw[len(normalized_prefix) + 1 :]
    else:
        rel_candidate = raw.lstrip("/")

    # 1. Relative path directly under audio_dir
    direct_rel = audio_dir / rel_candidate
    if direct_rel.is_file():
        return direct_rel

    # 2. Basename directly under audio_dir
    basename = Path(raw).name
    direct_base = audio_dir / basename
    if direct_base.is_file():
        return direct_base

    # 3. Unicode NFC-normalized lookup in prebuilt index
    nfc_rel = unicodedata.normalize("NFC", rel_candidate)
    if nfc_rel in filename_index:
        return filename_index[nfc_rel]

    nfc_base = unicodedata.normalize("NFC", basename)
    if nfc_base in filename_index:
        return filename_index[nfc_base]

    # 4. Exact absolute path as stored in legacy DB
    abs_path = Path(raw)
    if abs_path.is_file():
        return abs_path

    return None
