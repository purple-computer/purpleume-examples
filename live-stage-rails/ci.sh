#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the Rails
# tests (no purpleUMe account, no Redis), then the Docker image and GET /healthz.
# Needs Ruby 3.3 or later with Bundler; SKIP_DOCKER=1 skips the image.
set -euo pipefail
cd "$(dirname "$0")"

bundle install
ruby bin/rails test

if [ "${SKIP_DOCKER:-}" != 1 ] && command -v docker >/dev/null; then
  name=sample-$(basename "$PWD")
  docker build -t "$name" .
  docker run -d --name "$name" -p 18080:8080 --env-file .env.example -e PORT=8080 "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz >/dev/null; then ok=1; break; fi
    sleep 2
  done
  docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz did not answer 200" >&2; exit 1; }
fi
