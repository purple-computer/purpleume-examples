#!/usr/bin/env bash
# The checks of this example in CI: the app's packages install, the app and
# its tests pass the type check, and the unit tests pass. The server is the
# random-voice-chat example, checked in its own folder. Native builds (Gradle,
# Xcode) and a call need a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
npm run typecheck
npm test
