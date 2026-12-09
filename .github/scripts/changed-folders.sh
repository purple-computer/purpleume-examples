#!/usr/bin/env bash
# Prints folders=<JSON list> to $GITHUB_OUTPUT: the example folders to check,
# and folders1/folders2: the same list cut in two (at most 200 in the first).
# workflow_dispatch: every example folder. Otherwise: the folders with changes
# between BASE and HEAD (a new branch or a forced push: every folder).
set -euo pipefail

all() {
  for d in */; do
    d=${d%/}
    case "$d" in catalog|node_modules) continue ;; esac
    [ -f "$d/README.md" ] && echo "$d"
  done
}

if [ "${EVENT:-}" = workflow_dispatch ] || [ "${EVENT:-}" = schedule ] || [ -z "${BASE:-}" ] || ! git cat-file -e "${BASE}^{commit}" 2>/dev/null; then
  list=$(all)
else
  list=$(git diff --name-only "$BASE" HEAD | awk -F/ 'NF > 1 { print $1 }' | sort -u |
    while read -r d; do
      case "$d" in .github|catalog) continue ;; esac
      [ -f "$d/README.md" ] && echo "$d"
    done)
fi

json=$(printf '%s\n' $list | jq -R . | jq -cs 'map(select(length > 0))')
echo "folders: $json"
echo "folders=$json" >> "$GITHUB_OUTPUT"
# A matrix holds at most 256 jobs: samples.yml checks the list in two parts.
echo "folders1=$(jq -c '.[:200]' <<<"$json")" >> "$GITHUB_OUTPUT"
echo "folders2=$(jq -c '.[200:]' <<<"$json")" >> "$GITHUB_OUTPUT"
