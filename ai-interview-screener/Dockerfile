# For Railway, Render or any container host. Secrets come from the
# environment at run time, never from the image.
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
COPY agent.py screener.py speech.py server.py questions.json ./
COPY public ./public
# The summaries are files: give the app user a folder of its own. Mount a
# volume here (or set SUMMARY_DIR to one) to keep them across deploys.
RUN mkdir summaries && chown 10001 summaries
USER 10001
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD ["python", "-c", "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:%s/healthz' % os.environ['PORT'], timeout=2)"]
CMD ["python", "server.py"]
