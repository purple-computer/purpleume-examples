#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the Rails
# tests (tokens against the SDK test vectors, meeting ids, the routes with the
# CSRF check) and the tests of the grid and the active speaker (Node.js 20+).
# No request goes to purpleUMe.
set -euo pipefail
cd "$(dirname "$0")"
bundle install
bin/rails test
if command -v node >/dev/null; then
  node --test test/javascript/*.test.mjs
else
  echo "node not found: install Node.js 20+ to run test/javascript" >&2
  exit 1
fi
