#!/usr/bin/env bash
# The checks of this example in CI: the app resolves its packages, passes
# flutter analyze and its unit tests, and the token server (server/) installs
# and passes its tests. Native builds (Gradle, Xcode) and a call need a device
# and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

flutter --version
flutter pub get
flutter analyze --no-fatal-infos
flutter test

cd server
npm ci --no-audit --no-fund
npm test
