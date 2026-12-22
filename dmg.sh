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
trap 'rm -rf "$t"' EXIT
ditto --norsrc --noextattr LightEdit.app "$t/LightEdit.app"
ln -s /Applications "$t/Applications"
hdiutil create -quiet -ov -volname LightEdit -srcfolder "$t" -fs HFS+ -format UDZO -imagekey zlib-level=9 "$out"
du -h "$out"
