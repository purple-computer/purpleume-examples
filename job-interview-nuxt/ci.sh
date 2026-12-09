#!/usr/bin/env bash
# The checks of job-interview-nuxt, which has two parts: the Nuxt app in this
# folder and the Go recorder in recorder/. check-sample.sh runs this file
# instead of its own steps.
set -euo pipefail

npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build

(cd recorder && go vet ./... && go test ./...)

# Both containers: build each, start it with the dummy values of its
# .env.example, GET /healthz.
check_container() {
  local name=$1 dir=$2 env=$3 port=$4
  docker build -t "$name" "$dir"
  docker run -d --name "$name" -p "$port:8080" --env-file "$env" "$name"
  local ok=0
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
  check_container sample-job-interview-nuxt . .env.example 18080
  check_container sample-job-interview-nuxt-recorder recorder recorder/.env.example 18081
fi
