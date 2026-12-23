#!/bin/bash
# Builds LightEdit.app. Needs Go, Node and the Xcode command line tools.
set -e
export MACOSX_DEPLOYMENT_TARGET=13.0
export GOEXPERIMENT=nojsonv2 # the older encoding/json is 0.4 MB smaller
cd "$(dirname "$0")"
[ -d web/node_modules ] || (cd web && npm ci --ignore-scripts)
(cd web && npm run --silent build)
rm -rf web/dist/packed
mkdir web/dist/packed
for f in web/index.html web/style.css web/dist/app.js web/dist/math.css; do
  compression_tool -encode -a lzma -i "$f" -o "web/dist/packed/${f##*/}"
done
A=LightEdit.app/Contents
rm -rf LightEdit.app
mkdir -p $A/MacOS $A/Resources
go build -trimpath -ldflags "-s -w" -o $A/MacOS/LightEdit .
cp icon/small.icns $A/Resources/icon.icns
cat > $A/Info.plist <<'P'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleName</key><string>LightEdit</string>
<key>CFBundleExecutable</key><string>LightEdit</string>
<key>CFBundleIconFile</key><string>icon</string>
<key>CFBundleIdentifier</key><string>local.lightedit</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleDevelopmentRegion</key><string>en</string>
<key>LSMinimumSystemVersion</key><string>13.0</string>
<key>NSHighResolutionCapable</key><true/>
<key>CFBundleDocumentTypes</key><array><dict>
<key>CFBundleTypeRole</key><string>Editor</string>
<key>LSHandlerRank</key><string>Alternate</string>
<key>LSItemContentTypes</key><array><string>public.text</string><string>public.source-code</string><string>public.json</string><string>net.daringfireball.markdown</string></array>
</dict></array>
</dict></plist>
P
codesign --force --sign - LightEdit.app
# Last, because signing writes the program out in full again. Copies made by Finder,
# ditto and dmg.sh stay small. "cp" writes them in full, which also works.
clang -O2 -o web/dist/shrink tools/shrink.c -lcompression
web/dist/shrink $A/MacOS/LightEdit
codesign --verify --strict LightEdit.app
du -sh LightEdit.app
