#!/usr/bin/env bash
# The checks of this example: build with the versions in Cargo.lock, then the
# tests (the token test vectors, sign-in, the room check, the grants in the
# token, and POST /v1/tokens against a stand-in). No purpleUMe account.
set -euo pipefail
cd "$(dirname "$0")"
cargo test --locked
