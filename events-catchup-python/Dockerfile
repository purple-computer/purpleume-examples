# For Railway or any container host. On Vercel, app.py runs as a Python
# function and this file is not used. Secrets come from the environment at
# run time, never from the image.
FROM python:3.12.16-slim-bookworm AS deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY requirements.txt .
RUN /venv/bin/pip install -r requirements.txt

FROM python:3.12.16-slim-bookworm
ENV PATH=/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080 \
    DATABASE_PATH=/data/events.db POLL_INTERVAL=60
RUN useradd --system --uid 10001 --no-create-home app \
 && mkdir /data && chown 10001:10001 /data
COPY --from=deps /venv /venv
WORKDIR /app
COPY app.py catchup.py handlers.py store.py ./
USER 10001
# The position and the ids handled are in /data/events.db: mount a volume
# there to keep them across deploys.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ['PORT'], timeout=2)"]
CMD ["sh", "-c", "exec uvicorn app:app --host 0.0.0.0 --port \"$PORT\""]
