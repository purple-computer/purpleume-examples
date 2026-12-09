# For Railway, Render or any container host. Secrets come from the
# environment at run time, never from the image. This image runs Whisper on
# the CPU; for a GPU, start from an image with CUDA 12 and cuDNN 9 instead
# and set WHISPER_DEVICE=cuda.
FROM python:3.12.16-slim-bookworm AS deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY requirements.txt .
RUN /venv/bin/pip install -r requirements.txt

FROM python:3.12.16-slim-bookworm
ENV PATH=/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080 \
    WHISPER_MODELS_DIR=/models HF_HOME=/models/hf
RUN useradd --system --uid 10001 --no-create-home app && mkdir /models && chown 10001 /models
COPY --from=deps /venv /venv
WORKDIR /app
COPY captioner.py whisper.py server.py ./
COPY public ./public
USER 10001
# The model is downloaded into /models on the first caption. Attach a volume
# there (Railway and Render both offer one) to keep it across deploys.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ['PORT'], timeout=2)"]
CMD ["python", "server.py"]
