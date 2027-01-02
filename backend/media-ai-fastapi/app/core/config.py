from functools import lru_cache
from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_env: str = "development"
    database_url: str = "postgresql://sonus:sonus_dev_password@localhost:5432/sonus"
    redis_url: str = "redis://:sonus_redis_dev_password@localhost:6379/0"
    redis_events_stream: str = "sonus:events"
    redis_consumer_group: str = "sonus-ml-group"
    redis_consumer_name: str = ""
    redis_playlist_imports_stream: str = "sonus:playlist-imports"
    redis_import_consumer_group: str = "sonus-import-group"
    core_spring_url: str = "http://core-spring:8080"
    internal_api_key: str = "sonus_internal_dev_key_change_in_prod"

    # Object storage (Cloudflare R2 in prod, MinIO in dev)
    s3_endpoint_url: str = "http://minio:9000"
    s3_public_endpoint_url: str = "http://localhost:9000"
    s3_public_custom_domain: str = ""
    s3_region: str = "us-east-1"
    s3_bucket_name: str = "sonus-audio"
    s3_access_key_id: str = "minioadmin"
    s3_secret_access_key: str = "minioadmin"
    s3_presigned_url_ttl_seconds: int = 3600

    # Audio streaming & caching settings
    audio_cache_dir: str = "/tmp/sonus-cache"
    stream_url_cache_ttl_seconds: int = 900
    cache_lock_ttl_seconds: int = 600
    search_provider_timeout_seconds: float = 12.0
    cache_max_size_bytes: int = 5 * 1024 * 1024 * 1024  # 5 GiB default
    lru_cleaner_interval_seconds: int = 300  # Run LRU check every 5 minutes
    recommendation_discovery_timeout_seconds: float = 8.0

    # yt-dlp anti-bot protection (optional — cookies, proxy, PO Token provider)
    ytdlp_cookies_file: str = ""
    ytdlp_proxy_url: str = ""
    ytdlp_pot_provider_url: str = ""

    # Aggressive Redis TTLs for ytmusicapi metadata & explore (anti-rate-limit)
    cache_ttl_charts_seconds: int = 6 * 3600
    cache_ttl_moods_seconds: int = 6 * 3600
    cache_ttl_artist_seconds: int = 24 * 3600
    cache_ttl_album_seconds: int = 24 * 3600
    cache_ttl_lyrics_seconds: int = 7 * 24 * 3600
    cache_ttl_lyrics_not_found_seconds: int = 24 * 3600
    cache_ttl_suggestions_seconds: int = 3600

    # ML Worker & LAION-CLAP settings (loaded lazily only inside the worker)
    clap_model_id: str = "laion/clap-htsat-unfused"
    ml_device: str = "auto"  # auto | cpu | cuda
    worker_block_ms: int = 5000
    worker_batch_size: int = 10
    ml_analysis_lock_ttl_seconds: int = 300

    # Playlist import worker settings (Etap 23)
    import_youtube_delay_ms: int = 220
    import_match_cache_ttl_seconds: int = 24 * 3600
    import_progress_batch_size: int = 5
    import_match_min_score: float = 0.62
    import_youtube_max_retries: int = 3

    @property
    def cache_path(self) -> Path:
        path = Path(self.audio_cache_dir)
        path.mkdir(parents=True, exist_ok=True)
        return path


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    return Settings()
