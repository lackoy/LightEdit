#!/bin/bash
# Builds the web version in site/: plain files, ready for any web server that sends
# the headers in web/vercel.json. Deploy with: vercel deploy --prod site
set -e
cd "$(dirname "$0")"
(cd web && npm ci --silent --ignore-scripts --prefer-offline) # exactly what package-lock.json says
(cd web && npm run --silent build && npm run --silent build:web)
mkdir -p site
GOEXPERIMENT=nojsonv2 GOOS=js GOARCH=wasm go build -trimpath -ldflags "-s -w" -o site/engine.wasm .
cat "$(go env GOROOT)/lib/wasm/wasm_exec.js" web/engine.js > site/engine.js
cp web/style.css web/site.css web/dist/math.css web/vercel.json site/
sed -e 's|<link rel="stylesheet" href="style.css">|&\
<link rel="stylesheet" href="site.css">\
<link rel="icon" href="icon.png">\
<meta name="description" content="A light editor for code and Markdown. Files stay on your computer.">|' \
  -e 's|width=device-width|&, initial-scale=1|' web/index.html > site/index.html
t=$(mktemp -d)
trap 'rm -rf "$t"' EXIT
iconutil -c iconset -o "$t/i.iconset" icon/icon.icns
cp "$t/i.iconset/icon_128x128.png" site/icon.png
du -sh site
