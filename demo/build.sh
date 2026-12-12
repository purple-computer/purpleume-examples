#!/bin/bash
# Builds the images of the demos from this checkout: demo/build.sh [name ...]
# Without names, every app of apps.json. Prints one line per app.
set -u
cd "$(dirname "$0")/.."
commit=$(git rev-parse HEAD)
names=("$@")
[ ${#names[@]} -gt 0 ] || mapfile -t names < <(node -p 'Object.keys(require("./demo/apps.json")).join("\n")')
failed=0
for n in "${names[@]}"; do
  read -r kind dir < <(APP="$n" node -p 'const a=require("./demo/apps.json")[process.env.APP]; `${a.kind||"docker"} ${a.dir||process.env.APP}`')
  log=$(mktemp)
  if [ "$kind" != docker ]; then
    docker build -q -f "demo/Dockerfile.$kind" --build-arg APP="$dir" --label "commit=$commit" -t "demo/$n:next" . >"$log" 2>&1
  else
    docker build -q --label "commit=$commit" -t "demo/$n:next" "$dir" >"$log" 2>&1
  fi
  if [ $? -eq 0 ]; then
    docker tag "demo/$n:next" "demo/$n:current" && docker rmi "demo/$n:next" >/dev/null
    echo "ok     $n $(docker image inspect -f '{{.Size}}' "demo/$n:current" | numfmt --to=iec)"
  else
    failed=1
    echo "FAILED $n"
    tail -15 "$log"
  fi
  rm -f "$log"
done
docker image prune -f >/dev/null
exit $failed
