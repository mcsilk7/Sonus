from __future__ import annotations

import asyncio
import logging
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from app.core.config import Settings

logger = logging.getLogger(__name__)


class StorageService:
    """
    S3-compatible object storage client for Cloudflare R2 (production) and MinIO (local dev).
    Uses two boto3 clients:
      - internal_client (s3_endpoint_url): container-to-container uploads & metadata checks
      - public_client (s3_public_endpoint_url): SigV4 presigned URLs matching the client-reachable host
    """

    def __init__(self, settings: Settings) -> None:
        self._bucket = settings.s3_bucket_name
        self._default_ttl = settings.s3_presigned_url_ttl_seconds
        self._public_custom_domain = settings.s3_public_custom_domain.strip().rstrip("/")

        s3_config = Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            connect_timeout=5,
            read_timeout=30,
            retries={"max_attempts": 2, "mode": "standard"},
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        )

        self._internal_client = boto3.client(
            "s3",
            endpoint_url=settings.s3_endpoint_url,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key_id,
            aws_secret_access_key=settings.s3_secret_access_key,
            config=s3_config,
        )
        self._public_client = boto3.client(
            "s3",
            endpoint_url=settings.s3_public_endpoint_url,
            region_name=settings.s3_region,
            aws_access_key_id=settings.s3_access_key_id,
            aws_secret_access_key=settings.s3_secret_access_key,
            config=s3_config,
        )

    async def ensure_bucket_exists(self) -> None:
        await asyncio.to_thread(self._ensure_bucket_sync)

    async def upload_file(self, local_path: Path, storage_key: str, content_type: str) -> None:
        await asyncio.to_thread(self._upload_file_sync, local_path, storage_key, content_type)

    async def download_file(self, storage_key: str, destination: Path) -> None:
        await asyncio.to_thread(self._download_file_sync, storage_key, destination)

    async def delete_object(self, storage_key: str) -> None:
        await asyncio.to_thread(self._delete_object_sync, storage_key)

    async def generate_presigned_url(
        self, storage_key: str, ttl_seconds: int | None = None
    ) -> tuple[str, int]:
        ttl = ttl_seconds or self._default_ttl
        url = await asyncio.to_thread(self._generate_presigned_url_sync, storage_key, ttl)
        return url, ttl

    async def object_exists(self, storage_key: str) -> bool:
        return await asyncio.to_thread(self._object_exists_sync, storage_key)

    async def inspect_object_head(
        self, storage_key: str, max_bytes: int = 512
    ) -> tuple[int, str | None, bytes] | None:
        """
        Returns `(content_length, content_type, head_bytes)` for an S3/MinIO object,
        or `None` if the object does not exist. Only downloads the first `max_bytes` bytes.
        """
        return await asyncio.to_thread(self._inspect_object_head_sync, storage_key, max_bytes)

    def _ensure_bucket_sync(self) -> None:
        try:
            self._internal_client.head_bucket(Bucket=self._bucket)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchBucket", "NotFound"):
                logger.info("Creating missing S3/R2 bucket '%s'", self._bucket)
                self._internal_client.create_bucket(Bucket=self._bucket)
            else:
                logger.warning("Unable to verify S3/R2 bucket '%s': %s", self._bucket, exc)
        except Exception as exc:
            logger.warning("S3/R2 endpoint not reachable at startup: %s", exc)

    def _upload_file_sync(self, local_path: Path, storage_key: str, content_type: str) -> None:
        self._internal_client.upload_file(
            Filename=str(local_path),
            Bucket=self._bucket,
            Key=storage_key,
            ExtraArgs={"ContentType": content_type},
        )

    def _download_file_sync(self, storage_key: str, destination: Path) -> None:
        destination.parent.mkdir(parents=True, exist_ok=True)
        self._internal_client.download_file(
            Bucket=self._bucket,
            Key=storage_key,
            Filename=str(destination),
        )

    def _delete_object_sync(self, storage_key: str) -> None:
        try:
            self._internal_client.delete_object(Bucket=self._bucket, Key=storage_key)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return
            raise

    def _generate_presigned_url_sync(self, storage_key: str, ttl_seconds: int) -> str:
        if self._public_custom_domain:
            clean_key = storage_key.lstrip("/")
            return f"{self._public_custom_domain}/{clean_key}"
        return str(
            self._public_client.generate_presigned_url(
                ClientMethod="get_object",
                Params={"Bucket": self._bucket, "Key": storage_key},
                ExpiresIn=ttl_seconds,
            )
        )

    def _object_exists_sync(self, storage_key: str) -> bool:
        try:
            self._internal_client.head_object(Bucket=self._bucket, Key=storage_key)
            return True
        except ClientError:
            return False

    def _inspect_object_head_sync(
        self, storage_key: str, max_bytes: int
    ) -> tuple[int, str | None, bytes] | None:
        try:
            head_meta = self._internal_client.head_object(Bucket=self._bucket, Key=storage_key)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return None
            raise

        size = int(head_meta.get("ContentLength") or 0)
        content_type = head_meta.get("ContentType")
        if size <= 0:
            return (0, str(content_type) if content_type else None, b"")

        byte_end = min(size - 1, max(0, max_bytes - 1))
        obj = self._internal_client.get_object(
            Bucket=self._bucket,
            Key=storage_key,
            Range=f"bytes=0-{byte_end}",
        )
        body = obj["Body"]
        try:
            head_bytes = body.read(max_bytes)
        finally:
            body.close()

        return (size, str(content_type) if content_type else None, head_bytes)
