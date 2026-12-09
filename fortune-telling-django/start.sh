#!/bin/sh
# The container's command: create or update the database, add the first
# staff user when DJANGO_SUPERUSER_USERNAME and DJANGO_SUPERUSER_PASSWORD are
# set, start the sweep that ends and charges readings, then serve the app.
set -e
python manage.py migrate --noinput
if [ -n "$DJANGO_SUPERUSER_USERNAME" ] && [ -n "$DJANGO_SUPERUSER_PASSWORD" ]; then
  # Fails harmlessly when the user exists already.
  python manage.py createsuperuser --noinput --email "${DJANGO_SUPERUSER_EMAIL:-admin@example.com}" >/dev/null 2>&1 || true
fi
# Every 30 seconds, also when no page is open. The status polls do the same
# while someone is watching a reading.
python manage.py sweep --every 30 &
# Threads, because every open reading page asks about the reading every two seconds.
exec gunicorn --bind 0.0.0.0:"$PORT" --workers 2 --threads 4 --access-logfile - config.wsgi
