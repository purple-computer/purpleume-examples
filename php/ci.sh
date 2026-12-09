#!/usr/bin/env bash
# The checks of this example in CI and on your own computer: install, every PHP
# file parses, then the built-in web server answers as the README says (the
# page, a token for the quickstart room, 403 through a proxy, 400 for a webhook
# without a valid signature). Tokens are signed locally, so a made-up secret of
# the right shape is enough. Needs PHP 8.3 with sodium and curl, Composer, curl.
set -euo pipefail
cd "$(dirname "$0")"

composer install --no-interaction --no-progress
php -l router.php >/dev/null

port=$((38000 + RANDOM % 1000))
PURPLEUME_API_SECRET="pum_sk_01JZ0000000000000000000000_$(printf 'a%.0s' $(seq 1 43))" \
PURPLEUME_WEBHOOK_SECRET="whsec_$(printf 'b%.0s' $(seq 1 43))" \
  php -S "127.0.0.1:$port" router.php >/dev/null 2>&1 &
server=$!
trap 'kill $server 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -fs "http://127.0.0.1:$port/" >/dev/null && break; sleep 0.5; done

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
fail() { echo "$1" >&2; exit 1; }

[ "$(code "http://127.0.0.1:$port/")" = 200 ] || fail "GET / did not answer 200"
[ "$(code "http://127.0.0.1:$port/app.js")" = 200 ] || fail "GET /app.js did not answer 200"
[ "$(code "http://127.0.0.1:$port/nope")" = 404 ] || fail "GET /nope did not answer 404"

body=$(curl -fs "http://127.0.0.1:$port/token?identity=ana")
php -r '
  $t = json_decode($argv[1], true)["token"] ?? "";
  $p = explode(".", $t);
  if (count($p) !== 3) { fwrite(STDERR, "/token gave no JWT\n"); exit(1); }
  $c = json_decode(base64_decode(strtr($p[1], "-_", "+/")), true);
  if (($c["room"] ?? "") !== "quickstart" || ($c["sub"] ?? "") !== "ana" || ($c["grants"]["sources"] ?? []) !== ["camera", "microphone"]) {
    fwrite(STDERR, "unexpected claims: " . $p[1] . "\n"); exit(1);
  }' "$body"

[ "$(code -H 'X-Forwarded-For: 203.0.113.9' "http://127.0.0.1:$port/token?identity=ana")" = 403 ] || fail "/token through a proxy did not answer 403"
[ "$(code -X POST -H 'Purpleume-Signature: t=1,v1=00' --data '{}' "http://127.0.0.1:$port/webhooks/purpleume")" = 400 ] || fail "a webhook with a bad signature did not answer 400"
echo "php: all checks passed"
