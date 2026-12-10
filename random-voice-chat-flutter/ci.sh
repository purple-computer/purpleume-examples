#!/usr/bin/env bash
# The checks of this example in CI: the Flutter app resolves its packages,
# passes flutter analyze and its tests, and the server (server/) passes its
# tests and its container answers GET /healthz. Native builds (Gradle, Xcode)
# and a call need a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

flutter --version
flutter pub get
flutter analyze --no-fatal-infos
flutter test

cd server
npm ci --no-audit --no-fund
npm test

# The server's container: build it, start it with the dummy values, GET /healthz.
if command -v docker >/dev/null 2>&1; then
  name=sample-random-voice-chat-flutter-server
  docker build -t "$name" .
  docker run -d --name "$name" -p 18085:8080 --env-file .env.example "$name"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18085/healthz; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of the server did not answer 200" >&2; exit 1; }
  echo
fi
