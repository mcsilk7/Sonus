from __future__ import annotations

import logging
from pathlib import Path

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

logger = logging.getLogger(__name__)


class R2StorageUploader:
    """
    Idempotent uploader for Cloudflare R2 (production) and MinIO (local dev).
    Checks object existence via head_object before uploading so re-runs skip
    already-uploaded files.
    """

    def __init__(
        self,
        endpoint_url: str,
        region: str,
        bucket_name: str,
        access_key_id: str,
        secret_access_key: str,
    ) -> None:
        self._bucket = bucket_name
        self._client = boto3.client(
            "s3",
            endpoint_url=endpoint_url,
            region_name=region,
            aws_access_key_id=access_key_id,
            aws_secret_access_key=secret_access_key,
            config=Config(
                signature_version="s3v4",
                s3={"addressing_style": "path"},
                connect_timeout=10,
                read_timeout=60,
                retries={"max_attempts": 3, "mode": "standard"},
                request_checksum_calculation="when_required",
                response_checksum_validation="when_required",
            ),
        )

    def ensure_bucket_exists(self) -> None:
        try:
            self._client.head_bucket(Bucket=self._bucket)
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchBucket", "NotFound"):
                logger.info("Creating missing S3/R2 bucket '%s'", self._bucket)
                self._client.create_bucket(Bucket=self._bucket)
            else:
                raise

    def object_exists(self, storage_key: str) -> bool:
        try:
            self._client.head_object(Bucket=self._bucket, Key=storage_key)
            return True
        except ClientError as exc:
            code = str(exc.response.get("Error", {}).get("Code", ""))
            if code in ("404", "NoSuchKey", "NotFound"):
                return False
            raise

    def upload_if_missing(
        self,
        local_path: Path,
        storage_key: str,
        content_type: str,
        force: bool = False,
    ) -> bool:
        """
        Uploads local_path to storage_key unless it already exists (or force=True).
        Returns True if uploaded, False if skipped because already present.
        """
        if not force and self.object_exists(storage_key):
            return False

        self._client.upload_file(
            Filename=str(local_path),
            Bucket=self._bucket,
            Key=storage_key,
            ExtraArgs={"ContentType": content_type},
        )
        return True
