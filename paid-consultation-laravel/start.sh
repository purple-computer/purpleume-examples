#!/bin/sh
# The container's two processes: the scheduler, which closes the rooms of
# consultations that have ended (routes/console.php), and the web server.
set -e
php artisan schedule:work &
exec frankenphp run --config /etc/frankenphp/Caddyfile
