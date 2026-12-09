# syntax=docker/dockerfile:1

# The page's JavaScript and CSS, built by Vite.
FROM node:22.23.5-bookworm-slim AS assets
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.js ./
COPY resources ./resources
RUN npm run build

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

# FrankenPHP: Caddy with PHP built in, one process that serves the page and the API.
FROM dunglas/frankenphp:1.14.1-php8.3-bookworm
RUN useradd --uid 10001 --create-home app \
    && chown -R app:app /config/caddy /data/caddy
WORKDIR /app
COPY --from=vendor --chown=app:app /app /app
COPY --from=assets --chown=app:app /app/public/build /app/public/build
COPY Caddyfile /etc/frankenphp/Caddyfile
COPY --chmod=755 start.sh /usr/local/bin/start.sh
# Secrets are not in the image: set PURPLEUME_API_SECRET, STRIPE_SECRET_KEY,
# STRIPE_WEBHOOK_SECRET, CONSULTANT_PASSCODE and REDIS_URL (or REDIS_HOST) in
# the environment of the container.
ENV APP_ENV=production \
    APP_DEBUG=false \
    LOG_CHANNEL=stderr \
    PORT=8080
USER app
EXPOSE 8080
# The scheduler (closing ended rooms) and FrankenPHP, see start.sh.
CMD ["/usr/local/bin/start.sh"]
