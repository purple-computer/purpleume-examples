#!/usr/bin/env bash
# The checks of this example: install the gems from Gemfile.lock, then the
# Rails tests (the token test vectors, sign-in, the room check, the grants in
# the token, and POST /v1/tokens against a stand-in). No purpleUMe account.
set -euo pipefail
cd "$(dirname "$0")"
bundle install
bin/rails test
