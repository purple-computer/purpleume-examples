#!/usr/bin/env bash
# Mints a host token and a viewer token for the same room, for trying a call
# in two browser tabs with page/index.html.
#
#   bash two-tokens.sh [room]
set -euo pipefail

here=$(dirname "$0")
room=${1:-try-$(date +%s)}

echo "room:   $room"
echo "host:   $(bash "$here/mint-token.sh" "$room" "host-1" host)"
echo "viewer: $(bash "$here/mint-token.sh" "$room" "viewer-1" viewer)"
