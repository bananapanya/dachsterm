#!/bin/bash
# Packs the built DachsTerm.app into the installer DMG with its window layout. Run after
# `npm run tauri -- build --bundles app`. The DMG is not signed here; release.yml signs and
# notarizes it.
#   bash scripts/build-dmg.sh [path/to/DachsTerm.app]
set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
app=${1:-$root/target/release/bundle/macos/DachsTerm.app}
[ -d "$app" ] || { echo "앱이 없습니다: $app (먼저 npm run tauri -- build --bundles app)" >&2; exit 1; }

venv=$root/.tools/dmgbuild
requirements=$root/scripts/dmgbuild-requirements.txt
if ! cmp -s "$requirements" "$venv/requirements.txt"; then
  rm -rf "$venv"
  python3 -m venv "$venv"
  "$venv/bin/pip" install --quiet --disable-pip-version-check -r "$requirements"
  cp "$requirements" "$venv/requirements.txt"
fi

version=$(node -p "require(process.argv[1]).version" "$root/src-tauri/tauri.conf.json")
out=$root/target/release/bundle/dmg/DachsTerm_${version}_aarch64.dmg
mkdir -p "$(dirname "$out")"
rm -f "$out"
settings=$root/src-tauri/dmg/settings.py
"$venv/bin/dmgbuild" -s "$settings" -D "app=$app" -D "settings=$settings" DachsTerm "$out"
echo "$out"
