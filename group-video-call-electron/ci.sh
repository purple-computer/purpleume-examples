#!/usr/bin/env bash
# The checks of this example in CI: the Electron app and its meeting server
# (server/) are two packages. npm ci does not download the Electron binary
# (it is fetched on the first `npm start`), and the tests do not start Electron.
set -euo pipefail

npm ci --no-audit --no-fund
npm test

cd server
npm ci --no-audit --no-fund
npm test

# The meeting server's container: build it, start it with dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-group-video-call-electron-server
  docker build -t "$name" .
  docker run -d --name "$name" -p 18083:8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18083/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the meeting server did not answer 200" >&2; exit 1; }
  echo
fi
