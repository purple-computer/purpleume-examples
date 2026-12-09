#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer. Needs Deno 2.9
# or later. Run it from anywhere: bash webhook-deno/ci.sh
set -euo pipefail
cd "$(dirname "$0")"

deno install --frozen
deno fmt --check
deno lint
deno check main.ts
deno task test
