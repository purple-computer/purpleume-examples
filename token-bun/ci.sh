#!/usr/bin/env bash
# The checks of this example, for CI and for your own computer. Needs Bun 1.4
# or later. Run it from anywhere: bash token-bun/ci.sh
set -euo pipefail
cd "$(dirname "$0")"

bun install --frozen-lockfile
bun run typecheck
bun test

# The single executable that the Dockerfile builds: started once with empty
# settings, /healthz must answer and the page must be bundled in it.
bun run build
port=${CHECK_PORT:-18081}
env -i PORT="$port" ./token-server > token-server.log 2>&1 &
pid=$!
trap 'kill $pid 2>/dev/null || true; rm -f token-server token-server.log' EXIT
ok=0
for _ in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$port/healthz" > /dev/null 2>&1; then ok=1; break; fi
  sleep 0.5
done
if [ "$ok" != 1 ] || ! curl -fsS "http://127.0.0.1:$port/" | grep -q 'id="sign-in"'; then
  cat token-server.log >&2
  echo "the compiled server did not answer /healthz and / as expected" >&2
  exit 1
fi
echo "compiled server: /healthz and / answered"
