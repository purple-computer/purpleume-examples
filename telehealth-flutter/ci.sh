#!/usr/bin/env bash
# The checks of this example in CI: the app resolves its packages, passes
# flutter analyze and its unit tests, and the server (server/) passes its type
# check and tests. With Docker present, the server's image builds and answers
# GET /healthz. Native builds (Gradle, Xcode) and a call need a device and are
# not run here.
set -euo pipefail
cd "$(dirname "$0")"

flutter --version
flutter pub get
flutter analyze --no-fatal-infos
flutter test

cd server
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build

if command -v docker >/dev/null 2>&1; then
  name="sample-$(basename "$(cd .. && pwd)")-server"
  docker build -t "$name" .
  docker run -d --name "$name" -p 18080:8080 --env-file .env.example "$name"
  trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then echo; exit 0; fi
    sleep 2
  done
  docker logs "$name" || true
  echo "GET /healthz did not answer 200" >&2
  exit 1
fi
