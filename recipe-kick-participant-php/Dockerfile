# syntax=docker/dockerfile:1

# The PHP packages, installed with the same PHP as the final image.
FROM dunglas/frankenphp:1.14.1-php8.3-bookworm AS vendor
RUN apt-get update && apt-get install -y --no-install-recommends unzip && rm -rf /var/lib/apt/lists/*
COPY --from=composer:2.11.3 /usr/bin/composer /usr/bin/composer
WORKDIR /app
COPY composer.json composer.lock ./
RUN composer install --no-dev --no-scripts --no-autoloader --no-interaction --prefer-dist
COPY src ./src
COPY public ./public
RUN composer dump-autoload --no-dev --optimize --no-interaction

# FrankenPHP: Caddy with PHP built in, one process that serves public/index.php.
FROM dunglas/frankenphp:1.14.1-php8.3-bookworm
RUN useradd --uid 10001 --create-home app \
    && chown -R app:app /config/caddy /data/caddy
WORKDIR /app
COPY --from=vendor --chown=app:app /app /app
COPY Caddyfile /etc/frankenphp/Caddyfile
# Secrets are not in the image: set PURPLEUME_API_SECRET, HOST_PASSCODE and ROOM_PASSCODE in
# the environment of the container.
ENV PORT=8080
USER app
EXPOSE 8080
CMD ["frankenphp", "run", "--config", "/etc/frankenphp/Caddyfile"]
