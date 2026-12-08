#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: every
# language's tests against testdata/, then the Docker image of the Go server.
# Each step needs its own toolchain (Node 20+, Go, Python 3, PHP 8.1+ with
# sodium, Ruby 3.1+ with OpenSSL 3, .NET 8 SDK, Docker).
# Run it from anywhere: bash token-without-sdk/ci.sh
set -euo pipefail
cd "$(dirname "$0")"

step() { echo "::group::$1"; }
done_() { echo "::endgroup::"; }

step "curl"
bash -n curl/mint-token.sh curl/two-tokens.sh
# Without a secret the script stops before calling the API.
if PURPLEUME_API_SECRET= bash curl/mint-token.sh room identity 2>/dev/null; then
  echo "mint-token.sh ran without a secret" >&2
  exit 1
fi
done_

step "node"
(cd node && npm test)
done_

step "go"
(cd go && go vet ./... && go test ./...)
done_

step "python"
python3 -m venv .venv-ci
.venv-ci/bin/pip install --quiet -r python/requirements.txt
(cd python && ../.venv-ci/bin/python -m unittest -v)
rm -rf .venv-ci
done_

step "php"
php -r 'exit(extension_loaded("sodium") ? 0 : 1);' || { echo "PHP needs the sodium extension" >&2; exit 1; }
php php/tests/run.php
done_

step "ruby"
ruby ruby/test/token_test.rb
done_

step "csharp"
dotnet restore csharp/TokenServer.Tests --locked-mode
dotnet test csharp/TokenServer.Tests --no-restore
done_

# SKIP_DOCKER=1 skips the image on a computer without Docker.
if [ "${SKIP_DOCKER:-}" != 1 ]; then
  step "docker"
  docker build -t sample-token-without-sdk .
  docker run -d --name sample-token-without-sdk -p 18080:8080 --env-file .env.example -e PORT=8080 sample-token-without-sdk
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then ok=1; break; fi
    sleep 1
  done
  echo
  # With the empty values of .env.example, /token says what is missing.
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST http://127.0.0.1:18080/token -d '{}')
  docker logs sample-token-without-sdk || true
  docker rm -f sample-token-without-sdk >/dev/null
  if [ "$ok" != 1 ] || [ "$code" != 500 ]; then
    echo "the image did not answer as expected (healthz ok=$ok, /token $code)" >&2
    exit 1
  fi
  done_
fi
