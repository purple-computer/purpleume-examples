#!/bin/sh
# Starts the container: migrate the SQLite file, run the queue worker in the
# background (restarted if it stops), and serve HTTP with FrankenPHP.
set -e
touch "$DB_DATABASE"
php artisan migrate --force --no-interaction
(
  while true; do
    php artisan queue:work --sleep=1 --max-time=3600 || true
    sleep 1
  done
) &
exec frankenphp run --config /etc/frankenphp/Caddyfile
