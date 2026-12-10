#!/usr/bin/env bash
# The checks of job-interview, which has two parts: the Next.js app in this
# folder and the Go recorder in recorder/. check-sample.sh runs this file
# instead of its own steps.
set -euo pipefail

npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build

(cd recorder && go vet ./... && go test ./...)

# The recorder's container: build it, start it with dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-job-interview-recorder
  docker build -t "$name" recorder
  docker run -d --name "$name" -p 18081:8080 --env-file recorder/.env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18081/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the recorder did not answer 200" >&2; exit 1; }
  echo
fi
