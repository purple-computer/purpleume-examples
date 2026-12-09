# The Django app under Gunicorn, for Render, Railway or any container host.
# Secrets come from the environment at run time, never from the image.
FROM python:3.12.16-slim-bookworm AS deps
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
RUN python -m venv /venv
COPY requirements.txt .
RUN /venv/bin/pip install -r requirements.txt

FROM python:3.12.16-slim-bookworm
ENV PATH=/venv/bin:$PATH PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 PORT=8080
RUN useradd --system --uid 10001 --no-create-home app
COPY --from=deps /venv /venv
WORKDIR /app
COPY manage.py start.sh ./
COPY config ./config
COPY support ./support
# widget.js, the console's script and the admin's files, served by WhiteNoise. data/ holds SQLite.
RUN python manage.py collectstatic --noinput >/dev/null \
 && mkdir -p data && chown 10001 data && chmod +x start.sh
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ['PORT'], timeout=2)"]
CMD ["./start.sh"]
