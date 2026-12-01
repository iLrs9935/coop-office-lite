#!/bin/bash
# Assemble an ad hoc signed local app from a built binary and existing engine resources.
# Usage: install-local-macos.sh BUILT_BINARY RESOURCE_APP NODE_EXECUTABLE NODE_LICENSE [DEST_APP]
set -euo pipefail
if [ "$(uname -s)" != Darwin ] || [ "$#" -lt 4 ] || [ "$#" -gt 5 ]; then
  echo 'Usage (macOS): install-local-macos.sh BUILT_BINARY RESOURCE_APP NODE_EXECUTABLE NODE_LICENSE [DEST_APP]' >&2
  exit 2
fi
repo_dir=$(cd "$(dirname "$0")/.." && pwd -P)
built_binary=$1
resource_app=$2
runtime=$3
runtime_license=$4
destination=${5:-/Applications/COLite.app}
if [ ! -f "$built_binary" ] || [ ! -d "$resource_app/Contents/Resources" ] || [ ! -f "$repo_dir/src-tauri/icons/icon.icns" ]; then
  echo 'Built binary, app resources or macOS icon is missing' >&2
  exit 3
fi
stage_root=$(mktemp -d "$(dirname "$destination")/.colite-install.XXXXXX")
trap 'rm -rf "$stage_root"' EXIT
staged_app="$stage_root/COLite.app"
/usr/bin/ditto "$resource_app" "$staged_app"
old_executable=$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$staged_app/Contents/Info.plist")
if [ "$old_executable" != colite ]; then
  rm -f "$staged_app/Contents/MacOS/$old_executable"
fi
cp "$built_binary" "$staged_app/Contents/MacOS/colite"
chmod 755 "$staged_app/Contents/MacOS/colite"
/usr/libexec/PlistBuddy -c 'Set :CFBundleExecutable colite' "$staged_app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleName COLite' "$staged_app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c 'Set :CFBundleDisplayName COLite' "$staged_app/Contents/Info.plist"
cp "$repo_dir/src-tauri/icons/icon.icns" "$staged_app/Contents/Resources/icon.icns"
/usr/libexec/PlistBuddy -c 'Delete :CFBundleIconFile' "$staged_app/Contents/Info.plist" 2>/dev/null || true
/usr/libexec/PlistBuddy -c 'Add :CFBundleIconFile string icon.icns' "$staged_app/Contents/Info.plist"
app_version=$("$runtime" -e 'process.stdout.write(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version)' "$repo_dir/src-tauri/tauri.conf.json")
/usr/libexec/PlistBuddy -c "Set :CFBundleShortVersionString ${app_version%%-*}" "$staged_app/Contents/Info.plist"
/usr/libexec/PlistBuddy -c "Set :CFBundleVersion ${app_version%%-*}" "$staged_app/Contents/Info.plist"
"$runtime" "$repo_dir/scripts/stage-compiler.mjs" --resources "$staged_app/Contents/Resources" --runtime "$runtime" --license "$runtime_license"
# Resources/binaries/x2t is not a nested-code location that --deep signs.
# Re-sign it explicitly so its library validation agrees with the local frameworks.
codesign --force --options=0 --sign - "$staged_app/Contents/Resources/binaries/x2t"
codesign --force --options=0 --sign - "$staged_app/Contents/Resources/automation/node"
codesign --force --options=0 --sign - "$staged_app/Contents/Resources/compiler/colite-webkit"
codesign --force --options=0 --deep --sign - "$staged_app"
codesign --verify --deep --strict "$staged_app"
"$staged_app/Contents/MacOS/colite" doctor --json
backup=''
if [ -e "$destination" ]; then
  mkdir -p "$HOME/.Trash"
  backup="$HOME/.Trash/colite-backup-$(date +%Y%m%d-%H%M%S)-$$.app"
  mv "$destination" "$backup"
fi
if ! mv "$staged_app" "$destination"; then
  if [ -n "$backup" ]; then mv "$backup" "$destination"; fi
  exit 5
fi
printf 'Installed: %s\nPrevious app: %s\n' "$destination" "$backup"
