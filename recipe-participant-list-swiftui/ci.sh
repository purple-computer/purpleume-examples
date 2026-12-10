#!/usr/bin/env bash
# The checks of this example in CI: the app's logic (Core/, a Swift package with
# Foundation only) with `swift test`, then the token server (server/): npm ci,
# its tests and, where Docker is installed, its image and GET /healthz.
# The Xcode build and a call need a Mac and a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v swift >/dev/null 2>&1; then
  echo "swift not found: install a Swift toolchain (https://www.swift.org/install/) to test Core/." >&2
  exit 1
fi
swift test --package-path Core

cd server
npm ci --no-audit --no-fund
npm test

if command -v docker >/dev/null 2>&1; then
  image="purpleume-example-$(basename "$(dirname "$PWD")")-server"
  docker build -t "$image" .
  # Dummy values of the right shape: /healthz needs no real key.
  id=$(docker run -d -p 18080:8080 \
    -e PURPLEUME_API_SECRET="pum_sk_01JZ0000000000000000000000_$(printf 'a%.0s' $(seq 43))" \
    -e CALL_PASSCODE=ci-passcode-0000 "$image")
  trap 'docker rm -f "$id" >/dev/null' EXIT
  for _ in $(seq 30); do
    if curl -fsS http://127.0.0.1:18080/healthz >/dev/null; then echo "healthz ok"; exit 0; fi
    sleep 1
  done
  docker logs "$id" >&2
  echo "GET /healthz did not answer 200" >&2
  exit 1
else
  echo "docker not found: the image check is skipped"
fi
