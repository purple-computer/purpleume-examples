#!/usr/bin/env bash
# The checks of this example in CI: the app typechecks and passes its unit
# tests. Its server is the web example's and is checked there. Native builds
# (Gradle, Xcode) and a call need a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
npm run typecheck
npm test
