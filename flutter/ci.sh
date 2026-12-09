#!/usr/bin/env bash
# The checks of this example in CI: the app resolves its packages and passes
# flutter analyze, and the local token server (server/) installs and parses.
# Native builds (Gradle, Xcode) and a call need a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

flutter --version
flutter pub get
flutter analyze --no-fatal-infos

cd server
npm ci --no-audit --no-fund
node --check server.mjs
