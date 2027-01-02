# syntax=docker/dockerfile:1.7

# =============================================================================
# Stage 0: Official `uv` binary for fast, reproducible Python package installs
# =============================================================================
FROM ghcr.io/astral-sh/uv:0.6.14 AS uv-bin

# =============================================================================
# Stage 1: Shared base (Python 3.12 + ffmpeg + core API/DB/Redis/S3 deps)
# =============================================================================
FROM python:3.12-slim AS base

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    UV_SYSTEM_PYTHON=1 \
    UV_COMPILE_BYTECODE=1 \
    PYTHONPATH=/app \
    HF_HOME=/cache/huggingface \
    TORCH_HOME=/cache/torch

WORKDIR /app

COPY --from=uv-bin /uv /uvx /usr/local/bin/

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/* \
    && mkdir -p /tmp/sonus-cache /cache/huggingface /cache/torch \
    && groupadd --system sonus \
    && useradd --system --gid sonus sonus \
    && chown -R sonus:sonus /app /tmp/sonus-cache /cache

COPY requirements-base.txt ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --system -r requirements-base.txt

# =============================================================================
# Stage 2: Dedicated heavy ML layer (PyTorch + transformers + scipy)
# Kept BEFORE `yt-dlp` and `app/` so weekly yt-dlp upgrades or code changes
# NEVER re-download PyTorch. Model weights stay outside the image in `/cache`.
# =============================================================================
FROM base AS worker-ml

# Lean CPU-only PyTorch wheels by default (~180 MB vs ~2.5 GB CUDA).
# Override with `--build-arg TORCH_INDEX_URL=https://download.pytorch.org/whl/cu124` for NVIDIA GPU.
ARG TORCH_INDEX_URL=https://download.pytorch.org/whl/cpu
ARG TORCH_VERSION=2.6.0

COPY requirements-ml.txt ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --system \
        --index-url "${TORCH_INDEX_URL}" \
        --extra-index-url https://pypi.org/simple \
        "torch==${TORCH_VERSION}" \
    && uv pip install --system -r requirements-ml.txt

# =============================================================================
# Stage 3: Background Worker target (LAION-CLAP ML + Playlist Import + LRU)
# =============================================================================
FROM worker-ml AS worker

ARG YTDLP_UPGRADE=0
ARG YTDLP_CACHE_BUST=""

COPY requirements-media.txt ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --system -r requirements-media.txt

# Weekly cron passes `--build-arg YTDLP_UPGRADE=1 --build-arg YTDLP_CACHE_BUST=<date>`
RUN --mount=type=cache,target=/root/.cache/uv \
    if [ "${YTDLP_UPGRADE}" = "1" ]; then \
        echo "Upgrading yt-dlp (bust=${YTDLP_CACHE_BUST})"; \
        uv pip install --system --upgrade \
            --refresh-package yt-dlp \
            --refresh-package bgutil-ytdlp-pot-provider \
            yt-dlp bgutil-ytdlp-pot-provider; \
    fi

COPY --chown=sonus:sonus app ./app

VOLUME ["/cache"]
USER sonus

HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
    CMD python -c "import os, redis; assert redis.from_url(os.environ['REDIS_URL']).ping()"

CMD ["python", "-m", "app.worker"]

# =============================================================================
# Stage 4: Lean FastAPI HTTP API target (default — NO PyTorch / transformers)
# =============================================================================
FROM base AS api

ARG YTDLP_UPGRADE=0
ARG YTDLP_CACHE_BUST=""

COPY requirements-media.txt ./
RUN --mount=type=cache,target=/root/.cache/uv \
    uv pip install --system -r requirements-media.txt

RUN --mount=type=cache,target=/root/.cache/uv \
    if [ "${YTDLP_UPGRADE}" = "1" ]; then \
        echo "Upgrading yt-dlp (bust=${YTDLP_CACHE_BUST})"; \
        uv pip install --system --upgrade \
            --refresh-package yt-dlp \
            --refresh-package bgutil-ytdlp-pot-provider \
            yt-dlp bgutil-ytdlp-pot-provider; \
    fi

COPY --chown=sonus:sonus app ./app

USER sonus
EXPOSE 8000

HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health', timeout=3)"

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
