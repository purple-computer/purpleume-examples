#!/usr/bin/env bash
# The checks of this example in CI (Ubuntu): the app's tests and web build,
# the Android project's debug build, and the token server's tests and
# container. No emulator is started and no request goes to purpleUMe. The iOS
# project needs Xcode on a Mac and is not built here.
set -euo pipefail
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
npm test
npm run build

# Android: Capacitor 8 builds with Java 21 and the Android SDK.
if [ -z "${ANDROID_HOME:-}" ] && [ -n "${ANDROID_SDK_ROOT:-}" ]; then export ANDROID_HOME="$ANDROID_SDK_ROOT"; fi
if [ -z "${ANDROID_HOME:-}" ]; then
  echo "ANDROID_HOME is not set: install the Android SDK (or Android Studio) and set it to build android/" >&2
  exit 1
fi
if [ -n "${JAVA_HOME_21_X64:-}" ]; then export JAVA_HOME="$JAVA_HOME_21_X64"; fi
npx cap sync android
(cd android && ./gradlew --no-daemon assembleDebug)

cd server
npm ci --no-audit --no-fund
npm test

# The token server's container: build it, start it with dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-ionic-capacitor-token-server
  docker build -t "$name" .
  docker run -d --name "$name" -p 18084:8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18084/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the token server did not answer 200" >&2; exit 1; }
  echo
fi
