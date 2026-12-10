#!/usr/bin/env bash
# The checks of this example in CI: the app's JVM unit tests and a debug
# build; the token server (server/) installs and passes its tests, and its
# container answers GET /healthz when Docker is there. A call needs a device
# and is not run here.
set -euo pipefail
cd "$(dirname "$0")"

if [ -z "${ANDROID_HOME:-}${ANDROID_SDK_ROOT:-}" ] && [ ! -f local.properties ]; then
  echo "Set ANDROID_HOME to your Android SDK (or write sdk.dir=... in local.properties)." >&2
  exit 1
fi

chmod +x gradlew
./gradlew --no-daemon testDebugUnitTest assembleDebug

cd server
npm ci --no-audit --no-fund
npm test

if command -v docker >/dev/null 2>&1; then
  name="sample-$(basename "$(dirname "$PWD")")-server"
  docker build -t "$name" .
  docker run -d --name "$name" -p 18081:8080 -e PORT=8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18081/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz did not answer 200" >&2; exit 1; }
  echo
fi
