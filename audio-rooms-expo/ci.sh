#!/usr/bin/env bash
# The checks of this example in CI: the app installs, typechecks and passes
# its tests. The server is the audio-rooms-nextjs example, checked in its own folder.
# Native builds (expo prebuild, Gradle, Xcode) are not run here.
set -euo pipefail
cd "$(dirname "$0")"
npm ci --no-audit --no-fund
npm run typecheck
npm test
