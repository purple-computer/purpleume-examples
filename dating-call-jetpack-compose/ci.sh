#!/usr/bin/env bash
# The checks of this example in CI (run it as `bash ci.sh`): the app's JVM
# unit tests and a debug build with the Gradle wrapper, and the server
# (server/): type check, tests and build. With Docker present, the server's
# image builds and answers GET /healthz. A call needs a device and is not run
# here.
set -euo pipefail
cd "$(dirname "$0")"

if [ -z "${ANDROID_HOME:-}${ANDROID_SDK_ROOT:-}" ] && [ ! -f local.properties ]; then
  echo "Set ANDROID_HOME to your Android SDK (or write sdk.dir in local.properties)." >&2
  exit 1
fi

# The wrapper may have lost its executable bit: run it through bash.
bash ./gradlew --no-daemon testDebugUnitTest assembleDebug

cd server
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run compile

if command -v docker >/dev/null 2>&1; then
  name="sample-dating-call-jetpack-compose-server"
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
