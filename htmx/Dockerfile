# The Flask app under Gunicorn, for Render, Railway or any container host.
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
COPY app.py ./
COPY templates ./templates
COPY static ./static
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ['PORT'], timeout=2)"]
# --forwarded-allow-ips: Render's and Railway's proxies sit in front of the app.
CMD ["sh", "-c", "exec gunicorn --bind 0.0.0.0:\"$PORT\" --workers 2 --threads 4 --access-logfile - --forwarded-allow-ips '*' 'app:create_app()'"]
