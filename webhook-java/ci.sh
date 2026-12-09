#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer: the Maven
# tests (JDK 21; the wrapper downloads Maven itself), then, where Docker is
# available, the image: started with the values of .env.example, it must
# answer GET /healthz.
# Run it from anywhere: bash webhook-java/ci.sh   (SKIP_DOCKER=1 skips the image)
set -euo pipefail
cd "$(dirname "$0")"

# GitHub's Ubuntu runners have several JDKs; take 21 when it is there.
if [ -n "${JAVA_HOME_21_X64:-}" ]; then export JAVA_HOME="$JAVA_HOME_21_X64"; fi

echo "::group::mvnw test"
bash ./mvnw -B -ntp test
echo "::endgroup::"

if [ "${SKIP_DOCKER:-}" != 1 ] && command -v docker >/dev/null; then
  echo "::group::docker"
  docker build -t sample-webhook-java .
  docker run -d --name sample-webhook-java -p 18080:8080 --env-file .env.example -e PORT=8080 sample-webhook-java
  ok=0
  for _ in $(seq 1 60); do
    if curl -fsS http://127.0.0.1:18080/healthz; then ok=1; break; fi
    sleep 1
  done
  echo
  docker logs sample-webhook-java || true
  docker rm -f sample-webhook-java >/dev/null
  if [ "$ok" != 1 ]; then
    echo "GET /healthz did not answer 200" >&2
    exit 1
  fi
  echo "::endgroup::"
fi
