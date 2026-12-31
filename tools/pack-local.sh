#!/usr/bin/env bash
# Test the component checkouts together without editing the registry pins or publishing.
set -euo pipefail
root=$(cd "$(dirname "$0")"/.. && pwd)
out=${1:?Supply a new .tgz file path}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
export npm_config_cache="$work/cache"
extract_package() {
  local archive
  archive=$(cd "$1" && npm pack --ignore-scripts --silent --pack-destination "$work")
  mkdir -p "$2"
  tar -xzf "$work/$archive" --exclude=package/node_modules --strip-components=1 -C "$2"
}
extract_package "$root" "$work/bridge"
for name in dsh-cua-android dsh-deck-touch dsh-deck-workflow; do
  extract_package "$root/../$name" "$work/bridge/node_modules/$name"
done
# Keep test output separate from the release pipeline.
file=$(cd "$work/bridge" && npm pack --ignore-scripts --silent --pack-destination "$work")
for name in dsh-cua-android dsh-deck-touch dsh-deck-workflow; do
  tar -tzf "$work/$file" "package/node_modules/$name/lib/index.js" >/dev/null
done
tar -tzf "$work/$file" package/node_modules/dsh-cua-android/lib/deck-compat.json >/dev/null
(set -o noclobber; cat "$work/$file" > "$out")
