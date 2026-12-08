# syntax=docker/dockerfile:1

# The PHP packages, installed with the same PHP as the final image.
FROM dunglas/frankenphp:1.14.1-php8.3-bookworm AS vendor
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
COPY --from=composer:2.11.3 /usr/bin/composer /usr/bin/composer
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --no-interaction --prefer-dist
COPY . .
RUN composer dump-autoload --no-dev --optimize --no-interaction \
    && mkdir -p storage/framework/views storage/framework/cache/data storage/logs bootstrap/cache

# FrankenPHP: Caddy with PHP built in. One container runs the web server and
# the queue worker; they share the SQLite file in /var/lib/webhooks.
FROM dunglas/frankenphp:1.14.1-php8.3-bookworm
RUN useradd --uid 10001 --create-home app \
    && mkdir -p /var/lib/webhooks \
    && chown -R app:app /config/caddy /data/caddy /var/lib/webhooks
WORKDIR /app
COPY --from=vendor --chown=app:app /app /app
COPY Caddyfile /etc/frankenphp/Caddyfile
# Secrets are not in the image: set PURPLEUME_WEBHOOK_SECRET (and
# PURPLEUME_API_SECRET for the catch-up) in the environment of the container.
ENV APP_ENV=production \
    APP_DEBUG=false \
    LOG_CHANNEL=stderr \
    DB_CONNECTION=sqlite \
    DB_DATABASE=/var/lib/webhooks/database.sqlite \
    QUEUE_CONNECTION=database \
    CACHE_STORE=file \
    SESSION_DRIVER=array \
    PORT=8080
USER app
EXPOSE 8080
CMD ["sh", "/app/docker-start.sh"]
