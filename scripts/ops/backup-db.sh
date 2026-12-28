#!/usr/bin/env bash
# =============================================================================
# Sonus PostgreSQL Daily Backup Script (with 14-day retention + optional R2 upload)
#
# Usage:
#   ./scripts/ops/backup-db.sh
#   ENV_FILE=/path/to/.env.prod COMPOSE_FILE=docker-compose.prod.yml ./scripts/ops/backup-db.sh
#
# Cron example (daily at 03:30):
#   30 3 * * * cd /opt/sonus && ./scripts/ops/backup-db.sh >> /var/log/sonus-backup.log 2>&1
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/../.." && pwd)"

COMPOSE_FILE="${COMPOSE_FILE:-${REPO_ROOT}/docker-compose.prod.yml}"
ENV_FILE="${ENV_FILE:-${REPO_ROOT}/.env.prod}"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "[ERROR] Environment file not found: ${ENV_FILE}" >&2
  exit 1
fi

set -a
# shellcheck source=/dev/null
source "${ENV_FILE}"
set +a

POSTGRES_DB="${POSTGRES_DB:-sonus}"
POSTGRES_USER="${POSTGRES_USER:-sonus}"
BACKUP_DIR="${BACKUP_DIR:-${REPO_ROOT}/backups}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_UPLOAD_TO_R2="${BACKUP_UPLOAD_TO_R2:-false}"
BACKUP_R2_BUCKET="${BACKUP_R2_BUCKET:-${S3_BUCKET_NAME:-}}"
BACKUP_R2_PREFIX="${BACKUP_R2_PREFIX:-db-backups/}"

mkdir -p "${BACKUP_DIR}"
chmod 700 "${BACKUP_DIR}" || true

TIMESTAMP="$(date -u +%Y%m%dT%H%M%SZ)"
BACKUP_FILENAME="sonus-${POSTGRES_DB}-${TIMESTAMP}.sql.gz"
BACKUP_PATH="${BACKUP_DIR}/${BACKUP_FILENAME}"
TMP_PATH="${BACKUP_PATH}.part"

cleanup_part() {
  rm -f "${TMP_PATH}"
}
trap cleanup_part EXIT

echo "[$(date -u +%FT%TZ)] Starting PostgreSQL backup for database '${POSTGRES_DB}'..."

docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T postgres \
  pg_dump \
    -U "${POSTGRES_USER}" \
    -d "${POSTGRES_DB}" \
    --format=plain \
    --no-owner \
    --no-acl \
    --clean \
    --if-exists \
  | gzip -9 > "${TMP_PATH}"

if [[ ! -s "${TMP_PATH}" ]]; then
  echo "[ERROR] Backup file is empty — aborting." >&2
  exit 1
fi

gzip -t "${TMP_PATH}"
mv "${TMP_PATH}" "${BACKUP_PATH}"
chmod 600 "${BACKUP_PATH}"

SIZE_BYTES="$(wc -c < "${BACKUP_PATH}")"
echo "[$(date -u +%FT%TZ)] Local backup created: ${BACKUP_PATH} (${SIZE_BYTES} bytes)"

# Prune local backups older than retention window
find "${BACKUP_DIR}" -maxdepth 1 -type f -name "sonus-${POSTGRES_DB}-*.sql.gz" \
  -mtime "+${BACKUP_RETENTION_DAYS}" -print -delete || true

# Optional Cloudflare R2 / S3 upload + remote retention pruning via boto3 inside media-ai-fastapi
if [[ "${BACKUP_UPLOAD_TO_R2,,}" == "true" ]]; then
  if [[ -z "${BACKUP_R2_BUCKET}" || -z "${S3_ENDPOINT_URL:-}" ]]; then
    echo "[ERROR] BACKUP_UPLOAD_TO_R2=true requires BACKUP_R2_BUCKET and S3_ENDPOINT_URL" >&2
    exit 1
  fi

  OBJECT_KEY="${BACKUP_R2_PREFIX%/}/${BACKUP_FILENAME}"
  echo "[$(date -u +%FT%TZ)] Uploading backup to R2: s3://${BACKUP_R2_BUCKET}/${OBJECT_KEY}"

  docker compose -f "${COMPOSE_FILE}" --env-file "${ENV_FILE}" exec -T \
    -e "BACKUP_R2_BUCKET=${BACKUP_R2_BUCKET}" \
    -e "BACKUP_OBJECT_KEY=${OBJECT_KEY}" \
    -e "BACKUP_R2_PREFIX=${BACKUP_R2_PREFIX%/}/" \
    -e "BACKUP_RETENTION_DAYS=${BACKUP_RETENTION_DAYS}" \
    media-ai-fastapi python - <<'PY' < "${BACKUP_PATH}"
import datetime
import os
import sys
import boto3
from botocore.config import Config

bucket = os.environ["BACKUP_R2_BUCKET"]
key = os.environ["BACKUP_OBJECT_KEY"]
prefix = os.environ["BACKUP_R2_PREFIX"]
retention_days = int(os.environ.get("BACKUP_RETENTION_DAYS", "14"))

client = boto3.client(
    "s3",
    endpoint_url=os.environ["S3_ENDPOINT_URL"],
    region_name=os.environ.get("S3_REGION", "auto"),
    aws_access_key_id=os.environ["S3_ACCESS_KEY_ID"],
    aws_secret_access_key=os.environ["S3_SECRET_ACCESS_KEY"],
    config=Config(
        signature_version="s3v4",
        s3={"addressing_style": "path"},
        request_checksum_calculation="when_required",
        response_checksum_validation="when_required",
    ),
)

payload = sys.stdin.buffer.read()
client.put_object(
    Bucket=bucket,
    Key=key,
    Body=payload,
    ContentType="application/gzip",
)
print(f"Uploaded {len(payload)} bytes to s3://{bucket}/{key}")

cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=retention_days)
paginator = client.get_paginator("list_objects_v2")
deleted = 0
for page in paginator.paginate(Bucket=bucket, Prefix=prefix):
    for obj in page.get("Contents", []):
        obj_key = obj["Key"]
        last_mod = obj["LastModified"]
        if obj_key.endswith(".sql.gz") and last_mod < cutoff:
            client.delete_object(Bucket=bucket, Key=obj_key)
            deleted += 1
            print(f"Pruned expired R2 backup: {obj_key}")
print(f"R2 retention cleanup done (deleted={deleted}, retention_days={retention_days})")
PY
fi

echo "[$(date -u +%FT%TZ)] Backup finished successfully."
