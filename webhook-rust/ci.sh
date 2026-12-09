#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the Cargo
# tests with the locked dependencies, then, where Docker is available, the
# image: started with the values of .env.example, it must answer GET /healthz.
# Run it from anywhere: bash webhook-rust/ci.sh   (SKIP_DOCKER=1 skips the image)
set -euo pipefail
cd "$(dirname "$0")"

echo "::group::cargo test"
cargo test --locked
echo "::endgroup::"

if [ "${SKIP_DOCKER:-}" != 1 ] && command -v docker >/dev/null; then
  echo "::group::docker"
  docker build -t sample-webhook-rust .
  docker run -d --name sample-webhook-rust -p 18080:8080 --env-file .env.example -e PORT=8080 sample-webhook-rust
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then ok=1; break; fi
    sleep 1
  done
  echo
  docker logs sample-webhook-rust || true
  docker rm -f sample-webhook-rust >/dev/null
  if [ "$ok" != 1 ]; then
    echo "GET /healthz did not answer 200" >&2
    exit 1
  fi
  echo "::endgroup::"
fi
