#!/usr/bin/env bash
# The checks of this example in CI: the app and its token server (server/) are
# two packages. Native builds (expo prebuild, Gradle, Xcode) are not run here.
set -euo pipefail
npm ci --no-audit --no-fund
npm run typecheck
npm test
cd server
npm ci --no-audit --no-fund
npm run typecheck
npm test
