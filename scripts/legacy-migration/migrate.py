#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from uuid import UUID

import psycopg
from dotenv import load_dotenv
from psycopg.rows import dict_row

from audio_metadata import (
    SUPPORTED_AUDIO_EXTENSIONS,
    AudioFileMetadata,
    build_audio_filename_index,
    extract_audio_metadata,
    resolve_audio_file,
)
from storage_uploader import R2StorageUploader

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [sonus-migrate] %(message)s",
)
logger = logging.getLogger("sonus-migrate")


@dataclass(slots=True)
class LegacyUser:
    legacy_id: int
    username: str
    password_hash: str
    role: str | None


@dataclass(slots=True)
class NormalizedUser:
    legacy_id: int
    original_username: str
    username: str
    email: str
    password_hash: str
    renamed: bool = False


@dataclass(slots=True)
class LegacySong:
    legacy_id: int
    title: str
    artist: str
    album: str | None
    duration_sec: int
    cover_url: str | None
    file_path: str | None


@dataclass(slots=True)
class PreparedTrack:
    sha256: str
    audio: AudioFileMetadata
    storage_key: str
    title: str
    artist: str
    album: str | None
    duration_ms: int
    cover_url: str | None
    legacy_song_ids: list[int] = field(default_factory=list)


@dataclass(slots=True)
class MigrationReport:
    dry_run: bool
    users_total: int = 0
    users_created: int = 0
    users_reused: int = 0
    users_renamed: list[dict[str, Any]] = field(default_factory=list)
    legacy_songs_total: int = 0
    unique_tracks_prepared: int = 0
    deduplicated_songs: int = 0
    orphan_audio_imported: int = 0
    r2_uploaded: int = 0
    r2_skipped_existing: int = 0
    missing_audio_files: list[dict[str, Any]] = field(default_factory=list)
    likes_inserted: int = 0
    likes_skipped: int = 0
    playlists_processed: int = 0
    playlist_tracks_inserted: int = 0
    playlist_tracks_skipped: int = 0


def slugify_for_email(value: str) -> str:
    decomposed = unicodedata.normalize("NFKD", value)
    ascii_only = decomposed.encode("ascii", "ignore").decode("ascii").lower()
    slug = re.sub(r"[^a-z0-9._-]+", ".", ascii_only).strip("._-")
    return slug or "user"


def normalize_legacy_users(
    legacy_users: list[LegacyUser], email_domain: str
) -> list[NormalizedUser]:
    """
    Normalizes legacy users for Sonus:
    - Preserves original BCrypt password hashes ($2a$...)
    - Resolves case-insensitive username collisions (e.g. 'szymon' vs 'Szymon')
    - Synthesizes unique deterministic email addresses
    """
    seen_usernames_lower: set[str] = set()
    seen_emails_lower: set[str] = set()
    normalized: list[NormalizedUser] = []

    for user in sorted(legacy_users, key=lambda u: u.legacy_id):
        raw_username = (user.username or f"user_{user.legacy_id}").strip()
        candidate_username = raw_username[:64]
        renamed = False

        if candidate_username.lower() in seen_usernames_lower:
            suffix = f"_{user.legacy_id}"
            candidate_username = f"{raw_username[: 64 - len(suffix)]}{suffix}"
            renamed = True
        seen_usernames_lower.add(candidate_username.lower())

        base_local = slugify_for_email(candidate_username)
        candidate_email = f"{base_local}@{email_domain}"
        if candidate_email.lower() in seen_emails_lower:
            candidate_email = f"{base_local}.{user.legacy_id}@{email_domain}"
        seen_emails_lower.add(candidate_email.lower())

        normalized.append(
            NormalizedUser(
                legacy_id=user.legacy_id,
                original_username=raw_username,
                username=candidate_username,
                email=candidate_email,
                password_hash=user.password_hash,
                renamed=renamed,
            )
        )

    return normalized


def _clean_str(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned if cleaned else None


def load_legacy_data(
    legacy_conn: psycopg.Connection[dict[str, Any]],
) -> tuple[
    list[LegacyUser],
    list[LegacySong],
    list[dict[str, Any]],
    list[dict[str, Any]],
    dict[int, list[int]],
]:
    with legacy_conn.cursor() as cur:
        cur.execute(
            """
            SELECT user_id, password, role, username
            FROM public.users
            ORDER BY user_id ASC
            """
        )
        legacy_users = [
            LegacyUser(
                legacy_id=int(row["user_id"]),
                username=str(row["username"] or f"user_{row['user_id']}"),
                password_hash=str(row["password"] or ""),
                role=row["role"],
            )
            for row in cur.fetchall()
        ]

        cur.execute(
            """
            SELECT
                s.id,
                s.title,
                s.artist,
                s.duration,
                s.cover_path,
                s.file_path,
                a.title AS album_title,
                a.cover_path AS album_cover_path
            FROM public.songs s
            LEFT JOIN public.albums a ON a.id = s.album_id
            ORDER BY s.id ASC
            """
        )
        legacy_songs = [
            LegacySong(
                legacy_id=int(row["id"]),
                title=_clean_str(row["title"]) or f"Untitled ({row['id']})",
                artist=_clean_str(row["artist"]) or "Unknown Artist",
                album=_clean_str(row["album_title"]),
                duration_sec=max(0, int(row["duration"] or 0)),
                cover_url=_clean_str(row["cover_path"]) or _clean_str(row["album_cover_path"]),
                file_path=_clean_str(row["file_path"]),
            )
            for row in cur.fetchall()
        ]

        cur.execute(
            """
            SELECT id, added_at, song_id, user_id
            FROM public.favorite_songs
            ORDER BY id ASC
            """
        )
        legacy_likes = list(cur.fetchall())

        # Legacy user_playlists has no PK/unique constraint and contains duplicate rows.
        cur.execute(
            """
            SELECT DISTINCT
                up.user_id,
                p.id AS playlist_id,
                p.name,
                p.description,
                p.cover_path
            FROM public.user_playlists up
            JOIN public.playlists p ON p.id = up.playlist_id
            ORDER BY up.user_id ASC, p.id ASC
            """
        )
        legacy_playlists = list(cur.fetchall())

        cur.execute(
            """
            SELECT playlist_id, song_id
            FROM public.playlist_songs
            ORDER BY playlist_id ASC, ctid ASC
            """
        )
        playlist_songs_map: dict[int, list[int]] = {}
        for row in cur.fetchall():
            pid = int(row["playlist_id"])
            sid = int(row["song_id"])
            playlist_songs_map.setdefault(pid, []).append(sid)

    return legacy_users, legacy_songs, legacy_likes, legacy_playlists, playlist_songs_map


def prepare_tracks(
    legacy_songs: list[LegacySong],
    audio_dir: Path,
    legacy_prefix: str,
    import_orphan_audio: bool,
    workers: int,
    report: MigrationReport,
) -> dict[str, PreparedTrack]:
    filename_index = build_audio_filename_index(audio_dir)

    song_to_path: dict[int, Path] = {}
    unique_paths: dict[Path, Path] = {}

    for song in legacy_songs:
        resolved = resolve_audio_file(song.file_path, audio_dir, legacy_prefix, filename_index)
        if resolved is None:
            report.missing_audio_files.append(
                {
                    "legacySongId": song.legacy_id,
                    "title": song.title,
                    "artist": song.artist,
                    "filePath": song.file_path,
                }
            )
            continue
        canonical = resolved.resolve()
        song_to_path[song.legacy_id] = canonical
        unique_paths[canonical] = resolved

    orphan_paths: list[Path] = []
    if import_orphan_audio and audio_dir.exists():
        referenced_canonical = set(unique_paths.keys())
        for candidate in sorted(audio_dir.rglob("*")):
            if (
                candidate.is_file()
                and candidate.suffix.lower() in SUPPORTED_AUDIO_EXTENSIONS
                and candidate.resolve() not in referenced_canonical
            ):
                canonical = candidate.resolve()
                unique_paths[canonical] = candidate
                orphan_paths.append(canonical)

    logger.info(
        "Extracting SHA-256 & mutagen metadata for %d unique local audio file(s) using %d worker(s)...",
        len(unique_paths),
        workers,
    )

    path_metadata: dict[Path, AudioFileMetadata] = {}
    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(extract_audio_metadata, path): canonical
            for canonical, path in unique_paths.items()
        }
        for future in as_completed(futures):
            canonical = futures[future]
            try:
                path_metadata[canonical] = future.result()
            except Exception as exc:
                logger.error("Failed to inspect audio file %s: %s", canonical, exc)

    tracks_by_sha: dict[str, PreparedTrack] = {}
    for song in legacy_songs:
        canonical = song_to_path.get(song.legacy_id)
        if canonical is None:
            continue
        meta = path_metadata.get(canonical)
        if meta is None:
            report.missing_audio_files.append(
                {
                    "legacySongId": song.legacy_id,
                    "title": song.title,
                    "artist": song.artist,
                    "filePath": song.file_path,
                    "reason": "Metadata extraction failed",
                }
            )
            continue

        duration_ms = meta.duration_ms if (meta.duration_ms and meta.duration_ms > 0) else song.duration_sec * 1000
        album = song.album or meta.album
        title = song.title or meta.title or meta.path.stem
        artist = song.artist or meta.artist or "Unknown Artist"

        if meta.sha256 in tracks_by_sha:
            existing = tracks_by_sha[meta.sha256]
            existing.legacy_song_ids.append(song.legacy_id)
            report.deduplicated_songs += 1
            if existing.album is None and album is not None:
                existing.album = album
            if existing.cover_url is None and song.cover_url is not None:
                existing.cover_url = song.cover_url
            if existing.duration_ms == 0 and duration_ms > 0:
                existing.duration_ms = duration_ms
        else:
            tracks_by_sha[meta.sha256] = PreparedTrack(
                sha256=meta.sha256,
                audio=meta,
                storage_key=f"local/{meta.sha256}{meta.extension}",
                title=title[:512],
                artist=artist[:512],
                album=album[:512] if album else None,
                duration_ms=duration_ms,
                cover_url=song.cover_url,
                legacy_song_ids=[song.legacy_id],
            )

    for canonical in orphan_paths:
        meta = path_metadata.get(canonical)
        if meta is None or meta.sha256 in tracks_by_sha:
            continue
        tracks_by_sha[meta.sha256] = PreparedTrack(
            sha256=meta.sha256,
            audio=meta,
            storage_key=f"local/{meta.sha256}{meta.extension}",
            title=(meta.title or meta.path.stem)[:512],
            artist=(meta.artist or "Unknown Artist")[:512],
            album=meta.album[:512] if meta.album else None,
            duration_ms=meta.duration_ms or 0,
            cover_url=None,
            legacy_song_ids=[],
        )
        report.orphan_audio_imported += 1

    report.unique_tracks_prepared = len(tracks_by_sha)
    return tracks_by_sha


def upload_tracks_to_r2(
    tracks_by_sha: dict[str, PreparedTrack],
    uploader: R2StorageUploader,
    workers: int,
    force_upload: bool,
    report: MigrationReport,
) -> None:
    uploader.ensure_bucket_exists()
    logger.info(
        "Uploading %d unique audio object(s) to R2/S3 (workers=%d, force=%s)...",
        len(tracks_by_sha),
        workers,
        force_upload,
    )

    with ThreadPoolExecutor(max_workers=workers) as executor:
        futures = {
            executor.submit(
                uploader.upload_if_missing,
                track.audio.path,
                track.storage_key,
                track.audio.mime_type,
                force_upload,
            ): track
            for track in tracks_by_sha.values()
        }
        for future in as_completed(futures):
            track = futures[future]
            uploaded = future.result()
            if uploaded:
                report.r2_uploaded += 1
            else:
                report.r2_skipped_existing += 1


def write_to_target_db(
    target_conn: psycopg.Connection[dict[str, Any]],
    normalized_users: list[NormalizedUser],
    tracks_by_sha: dict[str, PreparedTrack],
    legacy_likes: list[dict[str, Any]],
    legacy_playlists: list[dict[str, Any]],
    playlist_songs_map: dict[int, list[int]],
    report: MigrationReport,
) -> None:
    legacy_user_to_uuid: dict[int, UUID] = {}
    legacy_song_to_uuid: dict[int, UUID] = {}

    with target_conn.cursor() as cur:
        # 1. Users
        for user in normalized_users:
            cur.execute(
                """
                SELECT id FROM users
                WHERE LOWER(username) = LOWER(%s) OR LOWER(email) = LOWER(%s)
                LIMIT 1
                """,
                (user.username, user.email),
            )
            existing = cur.fetchone()
            if existing is not None:
                legacy_user_to_uuid[user.legacy_id] = existing["id"]
                report.users_reused += 1
            else:
                cur.execute(
                    """
                    INSERT INTO users (email, username, password_hash)
                    VALUES (%s, %s, %s)
                    RETURNING id
                    """,
                    (user.email, user.username, user.password_hash),
                )
                row = cur.fetchone()
                assert row is not None
                legacy_user_to_uuid[user.legacy_id] = row["id"]
                report.users_created += 1

        # 2. Tracks (LOCAL + SHA-256)
        for track in tracks_by_sha.values():
            cur.execute(
                """
                INSERT INTO tracks (
                    source_provider,
                    external_id,
                    title,
                    artist,
                    album,
                    duration_ms,
                    cover_url,
                    source_url,
                    storage_key,
                    mime_type,
                    file_size_bytes,
                    is_cached
                )
                VALUES (
                    'LOCAL', %s, %s, %s, %s,
                    %s, %s, NULL, %s,
                    %s, %s, TRUE
                )
                ON CONFLICT (source_provider, external_id) DO UPDATE SET
                    title = EXCLUDED.title,
                    artist = EXCLUDED.artist,
                    album = COALESCE(tracks.album, EXCLUDED.album),
                    duration_ms = CASE
                        WHEN EXCLUDED.duration_ms > 0 THEN EXCLUDED.duration_ms
                        ELSE tracks.duration_ms
                    END,
                    cover_url = COALESCE(tracks.cover_url, EXCLUDED.cover_url),
                    storage_key = EXCLUDED.storage_key,
                    mime_type = EXCLUDED.mime_type,
                    file_size_bytes = EXCLUDED.file_size_bytes,
                    is_cached = TRUE,
                    updated_at = NOW()
                RETURNING id
                """,
                (
                    track.sha256,
                    track.title,
                    track.artist,
                    track.album,
                    track.duration_ms,
                    track.cover_url,
                    track.storage_key,
                    track.audio.mime_type,
                    track.audio.file_size_bytes,
                ),
            )
            row = cur.fetchone()
            assert row is not None
            track_uuid: UUID = row["id"]
            for legacy_song_id in track.legacy_song_ids:
                legacy_song_to_uuid[legacy_song_id] = track_uuid

        # 3. Likes (favorite_songs -> liked_tracks)
        for like in legacy_likes:
            user_uuid = legacy_user_to_uuid.get(int(like["user_id"]))
            track_uuid = legacy_song_to_uuid.get(int(like["song_id"]))
            if user_uuid is None or track_uuid is None:
                report.likes_skipped += 1
                continue

            added_at: datetime | None = like.get("added_at")
            if added_at is None:
                liked_at = datetime.now(timezone.utc)
            elif added_at.tzinfo is None:
                liked_at = added_at.replace(tzinfo=timezone.utc)
            else:
                liked_at = added_at.astimezone(timezone.utc)

            cur.execute(
                """
                INSERT INTO liked_tracks (user_id, track_id, liked_at)
                VALUES (%s, %s, %s)
                ON CONFLICT (user_id, track_id) DO NOTHING
                """,
                (user_uuid, track_uuid, liked_at),
            )
            if cur.rowcount > 0:
                report.likes_inserted += 1

        # 4. Playlists & Playlist Tracks
        for pl in legacy_playlists:
            legacy_user_id = int(pl["user_id"])
            legacy_playlist_id = int(pl["playlist_id"])
            user_uuid = legacy_user_to_uuid.get(legacy_user_id)
            if user_uuid is None:
                continue

            playlist_name = (_clean_str(pl.get("name")) or f"Playlist {legacy_playlist_id}")[:255]
            description = _clean_str(pl.get("description"))
            cover_url = _clean_str(pl.get("cover_path"))

            cur.execute(
                """
                SELECT id FROM playlists
                WHERE user_id = %s AND name = %s
                LIMIT 1
                """,
                (user_uuid, playlist_name),
            )
            existing_pl = cur.fetchone()
            if existing_pl is not None:
                playlist_uuid: UUID = existing_pl["id"]
            else:
                cur.execute(
                    """
                    INSERT INTO playlists (user_id, name, description, cover_url, is_public)
                    VALUES (%s, %s, %s, %s, FALSE)
                    RETURNING id
                    """,
                    (user_uuid, playlist_name, description, cover_url),
                )
                row = cur.fetchone()
                assert row is not None
                playlist_uuid = row["id"]

            report.playlists_processed += 1

            cur.execute(
                """
                SELECT COALESCE(MAX(position), -1) AS max_pos
                FROM playlist_tracks
                WHERE playlist_id = %s
                """,
                (playlist_uuid,),
            )
            max_pos_row = cur.fetchone()
            next_position = int(max_pos_row["max_pos"]) + 1 if max_pos_row else 0

            seen_track_uuids: set[UUID] = set()
            for legacy_song_id in playlist_songs_map.get(legacy_playlist_id, []):
                track_uuid = legacy_song_to_uuid.get(legacy_song_id)
                if track_uuid is None:
                    report.playlist_tracks_skipped += 1
                    continue
                if track_uuid in seen_track_uuids:
                    continue
                seen_track_uuids.add(track_uuid)

                cur.execute(
                    """
                    INSERT INTO playlist_tracks (playlist_id, track_id, position)
                    VALUES (%s, %s, %s)
                    ON CONFLICT (playlist_id, track_id) DO NOTHING
                    """,
                    (playlist_uuid, track_uuid, next_position),
                )
                if cur.rowcount > 0:
                    report.playlist_tracks_inserted += 1
                    next_position += 1

    target_conn.commit()


def build_default_target_db_url() -> str:
    if env_url := os.getenv("TARGET_DATABASE_URL"):
        return env_url
    user = os.getenv("POSTGRES_USER", "sonus")
    password = os.getenv("POSTGRES_PASSWORD", "sonus_dev_password")
    port = os.getenv("POSTGRES_PORT", "5432")
    db = os.getenv("POSTGRES_DB", "sonus")
    return f"postgresql://{user}:{password}@localhost:{port}/{db}"


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Migrate legacy Sonus PostgreSQL database and local audio files into Sonus MVP 1.0 (PostgreSQL + Cloudflare R2/MinIO)."
    )
    parser.add_argument(
        "--env-file",
        type=Path,
        default=None,
        help="Path to .env file (auto-loads S3_* and POSTGRES_* defaults if provided).",
    )
    parser.add_argument(
        "--legacy-db-url",
        default=None,
        help="PostgreSQL connection URL for legacy database (or env LEGACY_DATABASE_URL).",
    )
    parser.add_argument(
        "--target-db-url",
        default=None,
        help="PostgreSQL connection URL for new Sonus database (or env TARGET_DATABASE_URL / .env POSTGRES_*).",
    )
    parser.add_argument(
        "--audio-dir",
        type=Path,
        required=True,
        help="Local directory containing the legacy audio files.",
    )
    parser.add_argument(
        "--legacy-path-prefix",
        default="/app/uploads/audio",
        help="Path prefix stored in legacy songs.file_path to strip before resolving inside --audio-dir (default: /app/uploads/audio).",
    )
    parser.add_argument(
        "--legacy-email-domain",
        default="legacy.sonus.local",
        help="Domain used to synthesize email addresses for legacy users without email (default: legacy.sonus.local).",
    )
    parser.add_argument(
        "--s3-endpoint-url",
        default=None,
        help="S3/R2 endpoint URL reachable from this host (defaults to S3_PUBLIC_ENDPOINT_URL or S3_ENDPOINT_URL).",
    )
    parser.add_argument("--s3-region", default=None, help="S3/R2 region (defaults to S3_REGION).")
    parser.add_argument("--s3-bucket", default=None, help="S3/R2 bucket name (defaults to S3_BUCKET_NAME).")
    parser.add_argument("--s3-access-key", default=None, help="S3/R2 access key (defaults to S3_ACCESS_KEY_ID).")
    parser.add_argument("--s3-secret-key", default=None, help="S3/R2 secret key (defaults to S3_SECRET_ACCESS_KEY).")
    parser.add_argument(
        "--workers",
        type=int,
        default=4,
        help="Number of worker threads for SHA-256 hashing, mutagen reading, and R2 uploads (default: 4).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate legacy data, resolve files, and inspect metadata without uploading to R2 or writing to target DB.",
    )
    parser.add_argument(
        "--force-upload",
        action="store_true",
        help="Re-upload audio files to R2/MinIO even if the SHA-256 object already exists.",
    )
    parser.add_argument(
        "--require-all-audio",
        action="store_true",
        help="Abort migration if any legacy song's audio file is missing on disk.",
    )
    parser.add_argument(
        "--import-orphan-audio",
        action="store_true",
        help="Also import audio files in --audio-dir not referenced in legacy songs table.",
    )
    return parser.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)

    if args.env_file:
        load_dotenv(args.env_file)
    else:
        default_repo_env = Path(__file__).resolve().parents[2] / ".env"
        if default_repo_env.is_file():
            load_dotenv(default_repo_env)

    legacy_db_url = args.legacy_db_url or os.getenv("LEGACY_DATABASE_URL")
    if not legacy_db_url:
        logger.error("Missing --legacy-db-url (or LEGACY_DATABASE_URL environment variable).")
        return 2

    target_db_url = args.target_db_url or build_default_target_db_url()
    audio_dir: Path = args.audio_dir.resolve()
    if not audio_dir.is_dir():
        logger.error("Audio directory does not exist or is not a directory: %s", audio_dir)
        return 2

    s3_endpoint = (
        args.s3_endpoint_url
        or os.getenv("S3_PUBLIC_ENDPOINT_URL")
        or os.getenv("S3_ENDPOINT_URL")
        or "http://localhost:9000"
    )
    s3_region = args.s3_region or os.getenv("S3_REGION", "us-east-1")
    s3_bucket = args.s3_bucket or os.getenv("S3_BUCKET_NAME", "sonus-audio")
    s3_access_key = args.s3_access_key or os.getenv("S3_ACCESS_KEY_ID", "minioadmin")
    s3_secret_key = args.s3_secret_key or os.getenv("S3_SECRET_ACCESS_KEY", "minioadmin")

    report = MigrationReport(dry_run=args.dry_run)

    logger.info("Connecting to legacy PostgreSQL database...")
    with psycopg.connect(legacy_db_url, row_factory=dict_row) as legacy_conn:
        (
            legacy_users,
            legacy_songs,
            legacy_likes,
            legacy_playlists,
            playlist_songs_map,
        ) = load_legacy_data(legacy_conn)

    report.users_total = len(legacy_users)
    report.legacy_songs_total = len(legacy_songs)
    logger.info(
        "Loaded legacy data: %d users, %d songs, %d likes, %d playlists.",
        len(legacy_users),
        len(legacy_songs),
        len(legacy_likes),
        len(legacy_playlists),
    )

    normalized_users = normalize_legacy_users(legacy_users, args.legacy_email_domain)
    for user in normalized_users:
        if user.renamed:
            logger.warning(
                "Case-insensitive username collision for legacy user_id=%d ('%s') -> renamed to '%s' (%s)",
                user.legacy_id,
                user.original_username,
                user.username,
                user.email,
            )
            report.users_renamed.append(
                {
                    "legacyUserId": user.legacy_id,
                    "originalUsername": user.original_username,
                    "newUsername": user.username,
                    "email": user.email,
                }
            )

    tracks_by_sha = prepare_tracks(
        legacy_songs=legacy_songs,
        audio_dir=audio_dir,
        legacy_prefix=args.legacy_path_prefix,
        import_orphan_audio=args.import_orphan_audio,
        workers=max(1, args.workers),
        report=report,
    )

    if report.missing_audio_files:
        logger.warning(
            "%d legacy song(s) had missing/unreadable audio files in %s",
            len(report.missing_audio_files),
            audio_dir,
        )
        if args.require_all_audio:
            logger.error("Aborting because --require-all-audio was specified.")
            print(json.dumps(asdict(report), indent=2, ensure_ascii=False))
            return 1

    if args.dry_run:
        logger.info("Dry-run enabled: skipping R2 upload and target database writes.")
        print(json.dumps(asdict(report), indent=2, ensure_ascii=False))
        return 0

    uploader = R2StorageUploader(
        endpoint_url=s3_endpoint,
        region=s3_region,
        bucket_name=s3_bucket,
        access_key_id=s3_access_key,
        secret_access_key=s3_secret_key,
    )
    upload_tracks_to_r2(
        tracks_by_sha=tracks_by_sha,
        uploader=uploader,
        workers=max(1, args.workers),
        force_upload=args.force_upload,
        report=report,
    )

    logger.info("Writing migrated data to target Sonus PostgreSQL database...")
    with psycopg.connect(target_db_url, row_factory=dict_row) as target_conn:
        write_to_target_db(
            target_conn=target_conn,
            normalized_users=normalized_users,
            tracks_by_sha=tracks_by_sha,
            legacy_likes=legacy_likes,
            legacy_playlists=legacy_playlists,
            playlist_songs_map=playlist_songs_map,
            report=report,
        )

    logger.info("Migration completed successfully.")
    print(json.dumps(asdict(report), indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
