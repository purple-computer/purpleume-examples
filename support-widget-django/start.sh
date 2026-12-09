#!/bin/sh
# The container's command: create or update the database, add the first
# staff user when DJANGO_SUPERUSER_USERNAME and DJANGO_SUPERUSER_PASSWORD are
# set, then serve the app with Gunicorn.
set -e
python manage.py migrate --noinput
if [ -n "$DJANGO_SUPERUSER_USERNAME" ] && [ -n "$DJANGO_SUPERUSER_PASSWORD" ]; then
  # Fails harmlessly when the user exists already.
  python manage.py createsuperuser --noinput --email "${DJANGO_SUPERUSER_EMAIL:-admin@example.com}" >/dev/null 2>&1 || true
fi
# Threads, so a slow request does not hold up the widgets and the console polling.
exec gunicorn --bind 0.0.0.0:"$PORT" --workers 2 --threads 4 --access-logfile - config.wsgi
