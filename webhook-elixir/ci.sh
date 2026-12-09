#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the signature
# against the SDKs' vectors, and deliveries through the whole endpoint. Needs
# Elixir 1.17 or later on Erlang/OTP 26 or later.
set -euo pipefail
cd "$(dirname "$0")"
export MIX_ENV=test
mix local.hex --force --if-missing
mix local.rebar --force --if-missing
mix deps.get --check-locked
mix format --check-formatted
mix compile --warnings-as-errors
mix test
