#!/usr/bin/env bash
# The checks of job-interview-django, which has two parts: the Django app in
# this folder and the Go recorder in recorder/. check-sample.sh runs this file
# instead of its own steps.
set -euo pipefail

python -m venv .venv-ci
. .venv-ci/bin/activate
pip install --quiet -r requirements-dev.txt
python -m pytest -q
deactivate

(cd recorder && go vet ./... && go test ./...)

# Both containers: build, start with the dummy values of .env.example, GET /healthz.
healthz() { # name dir port env-file
  local name=$1 dir=$2 port=$3 env=$4 ok=0
  docker build -t "$name" "$dir"
  docker run -d --name "$name" -p "$port":8080 -e PORT=8080 --env-file "$env" "$name"
  for _ in $(seq 1 30); do
    if curl -fsS "http://127.0.0.1:$port/healthz"; then ok=1; break; fi
    sleep 2
  done
  [ "$ok" = 1 ] || docker logs "$name" || true
  docker rm -f "$name" >/dev/null
  [ "$ok" = 1 ] || { echo "GET /healthz of $name did not answer 200" >&2; exit 1; }
  echo
}
if command -v docker >/dev/null 2>&1; then
  healthz sample-job-interview-django . 18080 .env.example
  healthz sample-job-interview-django-recorder recorder 18081 recorder/.env.example
fi
