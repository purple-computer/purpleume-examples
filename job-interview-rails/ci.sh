#!/usr/bin/env bash
# The checks of job-interview-rails, which has two parts: the Rails app in
# this folder and the Go recorder in recorder/. check-sample.sh runs this file
# instead of its own steps. Needs Ruby 3.3 or later with Bundler, and Go 1.26
# or later for the recorder; Node.js (optional) runs the panel's test;
# SKIP_DOCKER=1 skips the images.
set -euo pipefail
cd "$(dirname "$0")"

bundle install
ruby bin/rails test

if command -v node >/dev/null; then
  node --test test/js/panel.test.mjs
fi

(cd recorder && go vet ./... && go test ./...)

# Both containers: build, start with the values of .env.example, GET /healthz.
check_container() { # name, folder, env file, port
  local name=$1 dir=$2 env=$3 port=$4 ok=0
  docker build -t "$name" "$dir"
  docker run -d --name "$name" -p "$port:8080" -e PORT=8080 --env-file "$env" "$name"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/healthz" >/dev/null; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of $name did not answer 200" >&2; exit 1; }
}
if [ "${SKIP_DOCKER:-}" != 1 ] && command -v docker >/dev/null; then
  check_container sample-job-interview-rails . .env.example 18080
  check_container sample-job-interview-rails-recorder recorder recorder/.env.example 18081
fi
