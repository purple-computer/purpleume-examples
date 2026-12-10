#!/usr/bin/env bash
# The checks of this example in CI: the app and its token server (server/) are
# two packages. Native builds (Gradle, Xcode) and a call need a device and are
# not run here.
set -euo pipefail
cd "$(dirname "$0")"

npm ci --no-audit --no-fund
npm run typecheck
npm test

cd server
npm ci --no-audit --no-fund
npm test
