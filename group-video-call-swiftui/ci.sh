#!/usr/bin/env bash
# The checks of this example in CI (run it as `bash ci.sh`): the app's logic
# (Core/, Foundation only) with `swift test`, which runs on macOS and Linux,
# and the token server (server/): type check, tests and build. With Docker
# present, the server's image builds and answers GET /healthz. The Xcode
# build and a call need a Mac and a device, and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v swift >/dev/null 2>&1; then
  echo "Install a Swift toolchain (https://www.swift.org/install/) to run the tests of Core/." >&2
  exit 1
fi
swift test --package-path Core

cd server
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run build

if command -v docker >/dev/null 2>&1; then
  name="sample-group-video-call-swiftui-server"
  docker build -t "$name" .
  # The values of .env.example are blanks: enough to start and answer /healthz.
  docker run -d --name "$name" -p 18080:8080 --env-file .env.example -e PORT=8080 "$name"
  trap 'docker rm -f "$name" >/dev/null 2>&1 || true' EXIT
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then echo; exit 0; fi
    sleep 2
  done
  docker logs "$name" || true
  echo "GET /healthz did not answer 200" >&2
  exit 1
fi
