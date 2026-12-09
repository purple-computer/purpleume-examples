#!/bin/sh
# The container's command: create or update the database, then serve the app
# with Gunicorn: one process (the rate limits count in its memory) with
# several threads.
set -e
python manage.py migrate --noinput
exec gunicorn --bind 0.0.0.0:"$PORT" --workers 1 --threads 8 --access-logfile - config.wsgi
