from __future__ import annotations

import hashlib
import unicodedata
from pathlib import Path

from audio_metadata import (
    build_audio_filename_index,
    compute_sha256,
    resolve_audio_file,
)
from migrate import LegacyUser, normalize_legacy_users, slugify_for_email


def test_compute_sha256(tmp_path: Path) -> None:
    sample = tmp_path / "sample.mp3"
    payload = b"sonus-legacy-audio-bytes"
    sample.write_bytes(payload)

    expected = hashlib.sha256(payload).hexdigest()
    assert compute_sha256(sample) == expected


def test_resolve_audio_file_handles_prefix_and_unicode_normalization(tmp_path: Path) -> None:
    # Create filename using NFD (decomposed 'ę'), while legacy DB may store NFC
    nfd_name = unicodedata.normalize("NFD", "Czarne Zastępy.mp3")
    audio_file = tmp_path / nfd_name
    audio_file.write_bytes(b"fake-mp3")

    index = build_audio_filename_index(tmp_path)
    nfc_legacy_path = "/app/uploads/audio/" + unicodedata.normalize("NFC", "Czarne Zastępy.mp3")

    resolved = resolve_audio_file(nfc_legacy_path, tmp_path, "/app/uploads/audio", index)
    assert resolved is not None
    assert resolved.resolve() == audio_file.resolve()


def test_normalize_legacy_users_resolves_case_insensitive_collisions() -> None:
    legacy_users = [
        LegacyUser(legacy_id=5, username="kuba", password_hash="$2a$10$hash1", role="USER"),
        LegacyUser(legacy_id=12, username="szymon", password_hash="$2a$10$hash2", role="USER"),
        LegacyUser(legacy_id=13, username="Szymon", password_hash="$2a$10$hash3", role="USER"),
        LegacyUser(legacy_id=16, username="Artur W", password_hash="$2a$10$hash4", role="USER"),
    ]

    result = normalize_legacy_users(legacy_users, "legacy.sonus.local")
    by_id = {u.legacy_id: u for u in result}

    assert by_id[5].username == "kuba"
    assert by_id[5].email == "kuba@legacy.sonus.local"
    assert by_id[5].password_hash == "$2a$10$hash1"
    assert by_id[5].renamed is False

    assert by_id[12].username == "szymon"
    assert by_id[12].renamed is False

    assert by_id[13].username == "Szymon_13"
    assert by_id[13].email == "szymon_13@legacy.sonus.local"
    assert by_id[13].renamed is True

    assert by_id[16].username == "Artur W"
    assert by_id[16].email == "artur.w@legacy.sonus.local"


def test_slugify_for_email() -> None:
    assert slugify_for_email("Artur W") == "artur.w"
    assert slugify_for_email("rtoip.76") == "rtoip.76"
    assert slugify_for_email("Żółć") == "zolc"
