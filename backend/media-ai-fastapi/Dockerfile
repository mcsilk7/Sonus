FROM python:3.12-slim

# Default to lean CPU-only PyTorch wheels (~180 MB vs ~2.5 GB CUDA).
# Override with `--build-arg TORCH_INDEX_URL=https://download.pytorch.org/whl/cu124` for NVIDIA GPU hosts.
ARG TORCH_INDEX_URL=https://download.pytorch.org/whl/cpu
ARG TORCH_VERSION=2.6.0

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PYTHONPATH=/app \
    HF_HOME=/cache/huggingface \
    TORCH_HOME=/cache/torch

WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Dedicated layer for PyTorch so subsequent requirements/code changes stay fast
RUN pip install --upgrade pip \
    && pip install --index-url "${TORCH_INDEX_URL}" "torch==${TORCH_VERSION}"

COPY requirements.txt .
RUN pip install -r requirements.txt

COPY app ./app

RUN mkdir -p /tmp/sonus-cache /cache/huggingface /cache/torch \
    && groupadd --system sonus \
    && useradd --system --gid sonus sonus \
    && chown -R sonus:sonus /app /tmp/sonus-cache /cache

USER sonus
EXPOSE 8000

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]
