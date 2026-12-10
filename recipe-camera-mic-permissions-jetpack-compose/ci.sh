#!/usr/bin/env bash
# The checks of this example in CI (Ubuntu): the app's JVM unit tests and its
# debug build, and the token server's tests and container. No emulator is
# started and no request goes to purpleUMe.
set -euo pipefail
cd "$(dirname "$0")"

# Android: the Gradle wrapper (Gradle 9.4), AGP 9 and Java 17 or later.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then export ANDROID_HOME="$ANDROID_SDK_ROOT"; fi
if [ -z "${ANDROID_HOME:-}" ] && [ ! -f local.properties ]; then
  echo "ANDROID_HOME is not set: install the Android SDK (or Android Studio) and set it, or write sdk.dir in local.properties" >&2
  exit 1
fi
if [ -n "${JAVA_HOME_21_X64:-}" ]; then export JAVA_HOME="$JAVA_HOME_21_X64"; fi
chmod +x gradlew
./gradlew --no-daemon testDebugUnitTest assembleDebug

cd server
npm ci --no-audit --no-fund
npm test

# The token server's container: build it, start it with dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-recipe-camera-mic-permissions-jetpack-compose-token-server
  docker build -t "$name" .
  docker run -d --name "$name" -p 18132:8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18132/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the token server did not answer 200" >&2; exit 1; }
  echo
fi
