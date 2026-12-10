#!/usr/bin/env bash
# The checks of this example in CI: the app's logic in Core/ passes swift test
# (it imports Foundation only, so it runs on Linux too), and the token server
# (server/) installs and passes its tests. The Xcode build and a call need a
# Mac and a device and are not run here.
set -euo pipefail
cd "$(dirname "$0")"

swift --version
swift test --package-path Core

cd server
npm ci --no-audit --no-fund
npm test
