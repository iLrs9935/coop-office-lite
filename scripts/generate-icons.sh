#!/usr/bin/env bash
# Generate every icon from the animation's exact final vector frame.
set -euo pipefail
repo_dir=$(cd "$(dirname "$0")/.." && pwd -P)
approved_png="$repo_dir/logo/approved/colite-logo.png"
source_png="$repo_dir/logo/approved/colite-app-icon.png"
node "$repo_dir/scripts/build-launch-svg.mjs"
rsvg-convert --width 1024 --height 1024 "$repo_dir/logo/approved/colite-logo.svg" --output "$source_png"
cp "$source_png" "$approved_png"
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
for size in 32 128 256; do
    cp "$icon_dir/${size}x${size}.png" "$repo_dir/flatpak/icons/${size}x${size}.png"
done
printf 'Updated approved logo, desktop icons and PNG sizes.\n'
