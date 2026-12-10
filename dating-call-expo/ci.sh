#!/usr/bin/env bash
# The checks of this example in CI: the app installs, typechecks and passes
# its tests. The server is ../dating-call-flutter/server, checked with that example.
# Native builds (expo prebuild, Gradle, Xcode) are not run here.
set -euo pipefail
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
npm run typecheck
npm test
