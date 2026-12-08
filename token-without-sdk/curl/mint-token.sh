#!/usr/bin/env bash
# Mints a connection token with POST /v1/tokens and prints it.
#
#   bash mint-token.sh <room> <identity> [host|viewer]
#
# Reads the API key secret from PURPLEUME_API_SECRET, so it stays out of the
# command line and your shell history. Needs curl and jq.
set -euo pipefail

room=${1:?usage: mint-token.sh <room> <identity> [host|viewer]}
identity=${2:?usage: mint-token.sh <room> <identity> [host|viewer]}
role=${3:-host}
api=${PURPLEUME_API_URL:-https://api.purpleume.com}

if [[ ! ${PURPLEUME_API_SECRET:-} =~ ^pum_sk_ ]]; then
  echo "Set PURPLEUME_API_SECRET to an API key secret (pum_sk_...)" >&2
  exit 2
fi

case $role in
  host) grants='{}' ;;                    # everything allowed
  viewer) grants='{"publish":false}' ;;  # watches and listens, sends nothing
  *) echo "role must be host or viewer" >&2; exit 2 ;;
esac

# jq builds the body, so a room or identity cannot break the JSON.
body=$(jq -n --arg room "$room" --arg identity "$identity" --argjson grants "$grants" \
  '{room: $room, identity: $identity, ttl: 600, grants: $grants}')

# The header goes through a here-string (curl -H @-), not the command line,
# so other users of this computer cannot see the secret in the process list.
response=$(curl -sS -X POST "$api/v1/tokens" \
  -H @- -H 'Content-Type: application/json' \
  --data-binary "$body" \
  -w '\n%{http_code}' <<<"Authorization: Bearer $PURPLEUME_API_SECRET")

status=${response##*$'\n'}
json=${response%$'\n'*}
if [[ $status != 201 ]]; then
  echo "POST /v1/tokens answered $status: $(jq -r '.error.code + ": " + .error.message' <<<"$json" 2>/dev/null || echo "$json")" >&2
  exit 1
fi
jq -r .token <<<"$json"
