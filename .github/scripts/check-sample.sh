#!/usr/bin/env bash
# check-sample.sh <folder>: the checks of one example that need no purpleUMe
# account. A folder with its own ci.sh runs that instead. Otherwise, by the
# files in the folder:
#   package.json   npm ci, then the scripts typecheck, lint, test and build when present
#   go.mod         go vet and go test
#   composer.json  composer install, then php artisan test (Laravel) or composer test
#   requirements.txt  pip install (with requirements-dev.txt when present), then pytest (or unittest)
#   *.csproj / *.sln  dotnet test
#   (Ruby, Java/Kotlin, Elixir, Rust, Deno and Bun examples bring a ci.sh;
#   the workflow installs the toolchain when it sees Gemfile, pom.xml or
#   build.gradle(.kts), mix.exs, deno.json(c), bun.lock or bunfig.toml.
#   Rust is on the runner already.)
#   Dockerfile     docker build, start it with the values of .env.example, GET /healthz
#
# With RESULT_DIR set, it writes $RESULT_DIR/<folder>.json: what ran and
# whether it passed. The site lists an example only when something ran and
# passed: "npm ci" alone (a package.json without scripts) does not count.
set -euo pipefail

dir=${1:?folder}
here=$(cd "$(dirname "$0")" && pwd)
checks=()
write_result() {
  local code=$?
  if [ -n "${RESULT_DIR:-}" ]; then
    node "$here/write-result.mjs" "$RESULT_DIR/$dir.json" "$dir" "$code" "${checks[@]+"${checks[@]}"}"
  fi
}
# RESULT_DIR is used after cd: make it absolute first.
if [ -n "${RESULT_DIR:-}" ]; then
  RESULT_DIR=$(mkdir -p "$RESULT_DIR" && cd "$RESULT_DIR" && pwd)
fi
trap write_result EXIT

cd "$dir"
echo "::group::$dir"

# Many jobs fetch from Maven Central at once, and it answers 429 Too Many
# Requests now and then: run ci.sh again after a pause when that was why it
# failed (up to three times). Gradle reports a refused plugin download only as
# "could not resolve plugin artifact", without the status code.
run_ci() {
  local log attempt
  log=$(mktemp)
  for attempt in 1 2 3; do
    if bash ci.sh 2>&1 | tee "$log"; then rm -f "$log"; return 0; fi
    if [ "$attempt" = 3 ] || ! grep -qiE 'status code 429|could not resolve plugin artifact' "$log"; then rm -f "$log"; return 1; fi
    echo "::warning::$dir: a package repository refused a download, trying again (attempt $((attempt + 1)))"
    sleep $((attempt * 60 + RANDOM % 30))
  done
}

if [ -x ci.sh ] || [ -f ci.sh ]; then
  run_ci
  checks+=(ci.sh)
  echo "::endgroup::"
  exit 0
fi

ran=0

if [ -f package.json ]; then
  ran=1
  npm ci --no-audit --no-fund
  for s in typecheck lint test build; do
    if node -e "process.exit(require('./package.json').scripts?.['$s'] ? 0 : 1)"; then
      npm run "$s"
      checks+=("npm $s")
    fi
  done
fi

if [ -f go.mod ]; then
  ran=1
  go vet ./...
  go test ./...
  checks+=("go test")
fi

if [ -f composer.json ]; then
  ran=1
  composer install --no-interaction --no-progress
  if [ -f artisan ]; then
    [ -f .env ] || cp .env.example .env
    php artisan key:generate --force
    php artisan test
    checks+=("artisan test")
  elif composer run-script --list 2>/dev/null | grep -qE '^\s*test\b'; then
    composer test
    checks+=("composer test")
  fi
fi

if [ -f requirements.txt ]; then
  ran=1
  python -m venv .venv-ci
  . .venv-ci/bin/activate
  pip install --quiet -r requirements.txt
  [ -f requirements-dev.txt ] && pip install --quiet -r requirements-dev.txt
  # pytest when the example installs it, otherwise unittest (python-voice-agent).
  if python -c 'import pytest' 2>/dev/null; then
    python -m pytest -q
    checks+=(pytest)
  else
    python -m unittest
    checks+=(unittest)
  fi
  deactivate
fi

if compgen -G '*.sln' >/dev/null || compgen -G '*.csproj' >/dev/null || compgen -G '*/*.csproj' >/dev/null; then
  ran=1
  dotnet test
  checks+=("dotnet test")
fi

if [ -f Dockerfile ]; then
  ran=1
  docker build -t "sample-$dir" .
  args=(-d --name "sample-$dir" -p 18080:8080 -e PORT=8080)
  [ -f .env.example ] && args+=(--env-file .env.example)
  docker run "${args[@]}" "sample-$dir"
  ok=0
  for _ in $(seq 1 30); do
    if curl -fsS http://127.0.0.1:18080/healthz; then ok=1; break; fi
    sleep 2
  done
  if [ "$ok" != 1 ]; then
    docker logs "sample-$dir" || true
    echo "GET /healthz did not answer 200" >&2
    exit 1
  fi
  echo
  docker rm -f "sample-$dir" >/dev/null
  checks+=("docker healthz")
fi

if [ "$ran" = 0 ]; then
  echo "nothing to check in $dir (no package.json, go.mod, composer.json, requirements.txt, .NET project or Dockerfile)"
fi
echo "::endgroup::"
