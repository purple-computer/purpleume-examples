#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer. Needs Deno 2.9
# or later and curl. Run it from anywhere: bash deno-fresh/ci.sh
set -euo pipefail
cd "$(dirname "$0")"

deno install --frozen
deno fmt --check
deno lint
deno check
deno task test

# The production build, started with a made-up API key secret: the routes
# must answer as the README says.
deno task build
# The island's bundle must not carry the server SDK or a secret.
if grep -rqE 'pum_sk_|deriveSigningSeed|PURPLEUME_API_SECRET' _fresh/client; then
  echo 'the browser bundle contains server code' >&2
  exit 1
fi
port=${CHECK_PORT:-18082}
export PURPLEUME_API_SECRET="pum_sk_01ARZ3NDEKTSV4RRFFQ69G5FAV_$(printf 'A%.0s' $(seq 1 43))"
export ROOM_PASSCODE='a passcode for the check'
PORT="$port" deno run --allow-net --allow-read --allow-env start.ts > server.log 2>&1 &
pid=$!
jar=$(mktemp)
trap 'kill $pid 2>/dev/null || true; rm -f "$jar" server.log' EXIT
base="http://127.0.0.1:$port"
for _ in $(seq 1 40); do
  if curl -fsS "$base/healthz" > /dev/null 2>&1; then break; fi
  sleep 0.5
done
fail() { cat server.log >&2; echo "check failed: $1" >&2; exit 1; }
curl -fsS "$base/healthz" | grep -qx ok || fail "/healthz"
curl -fsS "$base/" | grep -q 'action="/session"' || fail "the sign-in form"
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
[ "$(code -X POST -H 'content-type: application/json' -d '{}' "$base/api/token")" = 401 ] || fail "a token without a session"
[ "$(code "$base/room/standup")" = 303 ] || fail "the room page without a session"
loc=$(curl -s -o /dev/null -w '%{redirect_url}' -d 'name=Aiko&room=standup&passcode=wrong' "$base/session")
case "$loc" in *error=Wrong*) ;; *) fail "a wrong passcode ($loc)" ;; esac
loc=$(curl -s -c "$jar" -o /dev/null -w '%{redirect_url}' -d "name=Aiko&room=standup&passcode=$ROOM_PASSCODE" "$base/session")
case "$loc" in */room/standup) ;; *) fail "the sign-in ($loc)" ;; esac
curl -fsS -b "$jar" "$base/room/standup" | grep -q 'Room standup' || fail "the room page"
[ "$(code -b "$jar" -X POST -d 'x=1' "$base/api/token")" = 415 ] || fail "a form post to /api/token"
token=$(curl -fsS -b "$jar" -X POST -H 'content-type: application/json' -d '{"room":"other"}' "$base/api/token")
echo "$token" | grep -q '"room":"standup"' || fail "the token's room ($token)"
echo "production build: the routes answered as expected"
