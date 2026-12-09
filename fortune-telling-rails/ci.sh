#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the gems from
# Gemfile.lock, then the tests (Ruby 3.3 or later). They need neither Redis
# nor a purpleUMe or Stripe account.
set -euo pipefail
cd "$(dirname "$0")"
bundle install
bin/rails test
