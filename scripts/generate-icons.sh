#!/usr/bin/env bash
# Package the approved full-resolution PNG; never upscale from a Windows ICO.
set -euo pipefail
repo_dir=$(cd "$(dirname "$0")/.." && pwd -P)
approved_png="$repo_dir/logo/approved/colite-logo.png"
source_png="$repo_dir/logo/approved/colite-app-icon.png"
if [ "$(uname -s)" = Darwin ]; then
    xcrun swift "$repo_dir/scripts/package-app-icon.swift" "$approved_png" "$source_png"
fi
icon_dir="$repo_dir/src-tauri/icons"
pack_dir="$repo_dir/logo/icon-pack/png"
work_dir=$(mktemp -d)
trap 'rm -rf "$work_dir"' EXIT
cli="$repo_dir/node_modules/.bin/tauri"
[ -f "$source_png" ] || { echo 'Approved logo PNG is missing' >&2; exit 1; }
[ -x "$cli" ] || { echo 'Install the repository Node dependencies first' >&2; exit 1; }
"$cli" icon "$source_png" --output "$work_dir/platform"
mkdir -p "$icon_dir" "$pack_dir" "$repo_dir/src/brand"
for asset in icon.png icon.ico icon.icns 32x32.png 128x128.png 128x128@2x.png; do
    cp "$work_dir/platform/$asset" "$icon_dir/$asset"
done
cp "$icon_dir/128x128@2x.png" "$icon_dir/256x256.png"
for size in 16 24 32 48 64 128 256 512 1024; do
    "$cli" icon "$source_png" --output "$work_dir/size-$size" --png "$size"
    cp "$work_dir/size-$size/${size}x${size}.png" "$pack_dir/icon-${size}x${size}.png"
done
cp "$pack_dir/icon-512x512.png" "$repo_dir/src/brand/colite-logo.png"
# Retain the existing SVG entry point as an explicitly raster-backed wrapper.
node - "$pack_dir/icon-1024x1024.png" "$repo_dir/logo/icon-pack/icon.svg" <<'JS'
const fs=require('fs');
fs.writeFileSync(process.argv[3], '<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024"><!-- Raster-backed approved COLite logo; editable master: logo/approved/colite-logo.png --><image width="1024" height="1024" href="data:image/png;base64,'+fs.readFileSync(process.argv[2]).toString('base64')+'"/></svg>\n');
JS
printf 'Updated approved logo, desktop icons and PNG sizes.\n'
