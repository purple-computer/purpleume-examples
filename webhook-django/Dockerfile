# The packages are installed in a virtual environment in a first stage, then
# copied into a slim image that runs gunicorn as a user other than root.
FROM python:3.12.16-slim-bookworm AS build
WORKDIR /app
RUN python -m venv /venv
COPY requirements.txt ./
RUN /venv/bin/pip install --no-cache-dir -r requirements.txt
COPY . .
# The admin's CSS and JavaScript, served by WhiteNoise.
RUN /venv/bin/python manage.py collectstatic --noinput

FROM python:3.12.16-slim-bookworm
RUN useradd --uid 10001 --create-home app && mkdir /data && chown app /data
WORKDIR /app
COPY --from=build /venv /venv
COPY --from=build /app /app
# The SQLite file goes to /data: mount a disk there to keep it across deploys.
# Secrets are not in the image: set PURPLEUME_WEBHOOK_SECRET (and the others
# in .env.example) in the environment of the container.
ENV PATH=/venv/bin:$PATH \
    PYTHONUNBUFFERED=1 \
    DATABASE_PATH=/data/db.sqlite3 \
    PORT=8080
USER app
EXPOSE 8080
CMD ["sh", "-c", "python manage.py migrate --noinput && exec gunicorn config.wsgi --bind 0.0.0.0:${PORT} --workers 2 --access-logfile -"]
