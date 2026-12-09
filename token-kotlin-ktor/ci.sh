#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the tests
# with the Gradle wrapper (JDK 21), then the Docker image.
# SKIP_DOCKER=1 skips the image on a computer without Docker.
set -euo pipefail
cd "$(dirname "$0")"

# GitHub's hosted runners have JDK 21 installed next to the default one.
if [ -n "${JAVA_HOME_21_X64:-}" ]; then export JAVA_HOME="$JAVA_HOME_21_X64"; fi

echo "::group::gradle test"
sh ./gradlew test --no-daemon --console=plain
echo "::endgroup::"

if [ "${SKIP_DOCKER:-}" != 1 ]; then
  echo "::group::docker"
  docker build -t sample-token-kotlin-ktor .
  docker run -d --name sample-token-kotlin-ktor -p 18080:8080 --env-file .env.example -e PORT=8080 sample-token-kotlin-ktor
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then ok=1; break; fi
    sleep 2
  done
  echo
  # With the empty values of .env.example, sign-in says what is missing.
  code=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{"name":"a","passcode":"b"}' http://127.0.0.1:18080/api/login)
  docker logs sample-token-kotlin-ktor || true
  docker rm -f sample-token-kotlin-ktor >/dev/null
  if [ "$ok" != 1 ] || [ "$code" != 500 ]; then
    echo "the image did not answer as expected (healthz ok=$ok, /api/login $code)" >&2
    exit 1
  fi
  echo "::endgroup::"
fi
