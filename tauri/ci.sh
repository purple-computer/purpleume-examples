#!/usr/bin/env bash
# The checks of this example in CI (Ubuntu): the page's tests and build, the
# Rust side's tests (cargo test compiles the whole app against WebKitGTK), and
# the token server's tests and container. No window is opened and no request
# goes to purpleUMe.
set -euo pipefail
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
npm test
npm run build

# Tauri's Linux build needs the WebKitGTK and GTK headers.
if [ "$(uname -s)" = Linux ] && ! pkg-config --exists webkit2gtk-4.1 2>/dev/null; then
  sudo apt-get update -q
  sudo apt-get install -y -q --no-install-recommends \
    libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev \
    librsvg2-dev libayatana-appindicator3-dev build-essential pkg-config
fi
if ! command -v cargo >/dev/null 2>&1; then
  echo "cargo was not found: install Rust from https://rustup.rs to check src-tauri" >&2
  exit 1
fi
(cd src-tauri && cargo test --locked)

cd server
npm ci --no-audit --no-fund
npm test

# The token server's container: build it, start it with dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-tauri-token-server
  docker build -t "$name" .
  docker run -d --name "$name" -p 18083:8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18083/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the token server did not answer 200" >&2; exit 1; }
  echo
fi
