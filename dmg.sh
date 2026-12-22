#!/bin/bash
# Puts the LightEdit.app that build.sh made in a disk image, next to a link to /Applications.
set -e
cd "$(dirname "$0")"
[ -d LightEdit.app ] || ./build.sh
plist=LightEdit.app/Contents/Info.plist
version=$(/usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$plist")
arch=$(lipo -archs LightEdit.app/Contents/MacOS/LightEdit | tr ' ' '-')
out="LightEdit-$version-macos-$arch.dmg"
t=$(mktemp -d)
trap 'hdiutil detach -quiet -force "$t/disk" 2>/dev/null || true; rm -rf "$t"' EXIT
# Filled by ditto, because hdiutil -srcfolder would store the app in full.
hdiutil create -quiet -size 20m -volname LightEdit -fs HFS+ "$t/rw.dmg"
hdiutil attach -quiet -nobrowse -mountpoint "$t/disk" "$t/rw.dmg"
ditto LightEdit.app "$t/disk/LightEdit.app"
ln -s /Applications "$t/disk/Applications"
rm -rf "$t/disk/.fseventsd"
hdiutil detach -quiet "$t/disk"
hdiutil convert -quiet "$t/rw.dmg" -ov -format ULMO -o "$out"
du -h "$out"
