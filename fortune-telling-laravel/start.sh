#!/bin/sh
# The container's two processes: Laravel's scheduler, which ends readings and
# charges them every 30 seconds (routes/console.php), and FrankenPHP, which
# serves the pages and the API on $PORT.
set -e
php artisan schedule:work --quiet &
exec frankenphp run --config /etc/frankenphp/Caddyfile
