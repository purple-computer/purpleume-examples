#!/usr/bin/env bash
# The checks of this example in CI: the app resolves its packages, passes
# flutter analyze and its unit tests, and the class server (server/) installs,
# typechecks, passes its tests and compiles. Native builds (Gradle, Xcode)
# and a call need a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

flutter --version
flutter pub get
flutter analyze --no-fatal-infos
flutter test

cd server
npm ci --no-audit --no-fund
npm run typecheck
npm test
npm run compile
