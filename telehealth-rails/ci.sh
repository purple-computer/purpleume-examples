#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the Rails
# tests (tokens against the SDK test vectors, webhook signatures, the clinic,
# the patient's link and waiting room, End visit and the webhook). No request
# goes to purpleUMe.
set -euo pipefail
cd "$(dirname "$0")"
bundle install
bin/rails test
