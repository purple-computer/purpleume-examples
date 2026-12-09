#!/usr/bin/env bash
# The checks of job-interview-laravel, which has two parts: the Laravel app in
# this folder and the Go recorder in recorder/. check-sample.sh runs this file
# instead of its own steps.
set -euo pipefail

composer install --no-interaction --no-progress
[ -f .env ] || cp .env.example .env
php artisan key:generate --force
php artisan test

npm ci --no-audit --no-fund
npm test
npm run build

(cd recorder && go vet ./... && go test ./...)

# Both containers: build, start with the values of .env.example, GET /healthz.
check_container() { # name, folder, env file, port
  local name=$1 dir=$2 env=$3 port=$4 ok=0
  docker build -t "$name" "$dir"
  docker run -d --name "$name" -p "$port:8080" -e PORT=8080 --env-file "$env" "$name"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/healthz"; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of $name did not answer 200" >&2; exit 1; }
  echo
}
if command -v docker >/dev/null 2>&1; then
  check_container sample-job-interview-laravel . .env.example 18080
  check_container sample-job-interview-laravel-recorder recorder recorder/.env.example 18081
fi
