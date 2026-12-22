#!/bin/bash
# Builds LightEdit.app. Needs Go, Node and the Xcode command line tools.
set -e
export MACOSX_DEPLOYMENT_TARGET=13.0
cd "$(dirname "$0")"
[ -d web/node_modules ] || (cd web && npm ci)
(cd web && npm run --silent build)
A=LightEdit.app/Contents
rm -rf LightEdit.app
mkdir -p $A/MacOS $A/Resources
go build -trimpath -ldflags "-s -w" -o $A/MacOS/LightEdit .
cp icon/icon.icns $A/Resources/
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
du -sh LightEdit.app
