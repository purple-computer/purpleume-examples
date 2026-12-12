#!/bin/bash
# Builds the images of the demos from this checkout: demo/build.sh [name ...]
# Without names, every app of apps.json; with --rest, every app of
# apps-more.json that has no image yet. Prints one line per app.
# JOBS=3 builds three at a time.
set -u
cd "$(dirname "$0")/.."
commit=$(git rev-parse HEAD)
list() { node --input-type=module -e 'import { readFileSync } from "node:fs"; for (const [k, a] of Object.entries(JSON.parse(readFileSync(process.argv[1])))) if (!a.off) console.log(k)' "$1"; }
if [ "${1:-}" = --rest ]; then
  names=()
  for n in $(list demo/apps-more.json); do docker image inspect "demo/$n:current" >/dev/null 2>&1 || names+=("$n"); done
elif [ $# -gt 0 ]; then names=("$@")
else mapfile -t names < <(list demo/apps.json); fi
: "${APT_PROXY_LISTEN:=10.201.1.1}"; export APT_PROXY_LISTEN
failures=$(mktemp)
node demo/apt-proxy.mjs & proxy=$!
trap 'kill $proxy; rm -f "$failures"' EXIT

build() {
  local n=$1 kind dir log args=()
  read -r kind dir < <(node --input-type=module -e 'import { apps } from "./demo/run.mjs"; const n = process.argv[1]; const a = apps[n]; console.log(a.kind || "docker", a.dir || n)' "$n")
  log=$(mktemp)
  if [ "$kind" != docker ]; then args=(-f "demo/Dockerfile.$kind" --build-arg "APP=$dir" .)
  else
    # http_proxy is for http:// addresses only, which is what apt asks for.
    # Ruby and Elixir would use it for https:// too, so their hosts are excepted.
    grep -q apt-get "$dir/Dockerfile" && args=(--build-arg "http_proxy=http://$APT_PROXY_LISTEN:12112" --build-arg no_proxy=rubygems.org,index.rubygems.org,hex.pm,repo.hex.pm,builds.hex.pm)
    args+=("$dir")
  fi
  if timeout 1800 docker build -q --label "commit=$commit" -t "demo/$n:next" "${args[@]}" >"$log" 2>&1; then
    docker tag "demo/$n:next" "demo/$n:current" && docker rmi "demo/$n:next" >/dev/null
    echo "ok     $n $(docker image inspect -f '{{.Size}}' "demo/$n:current" | numfmt --to=iec)"
  else
    echo "$n" >>"$failures"
    echo "FAILED $n: $(tail -15 "$log" | tr '\n' ' ' | tail -c 700)"
  fi
  rm -f "$log"
}
running=0
for n in "${names[@]}"; do
  if [ "$running" -ge "${JOBS:-1}" ]; then wait -n; else running=$((running + 1)); fi
  build "$n" &
done
# Not a plain wait: the proxy never ends on its own.
for job in $(jobs -p); do [ "$job" = "$proxy" ] || wait "$job"; done
docker image prune -f >/dev/null
[ ! -s "$failures" ]
