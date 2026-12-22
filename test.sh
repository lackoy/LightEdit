#!/bin/bash
# Runs the Go tests, then the page tests in a hidden WebKit window.
set -e
cd "$(dirname "$0")"
(cd web && { [ -d node_modules ] || npm ci --ignore-scripts; } && npm run -s build)
go vet -tags dev .
go test -race -count=1 -tags dev .
t=$(mktemp -d)
trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$t"' EXIT
go build -tags dev -o "$t/dev" . &
swiftc -o "$t/browser" web/test/browser.swift &
wait
mkdir -p "$t/shown/aa" "$t/out"
for i in $(seq -w 1 120); do echo "$i" > "$t/shown/f$i.md"; done
echo 1 > "$t/shown/x.constructor"; echo 1 > "$t/shown/y.__proto__"; echo 1 > "$t/shown/aa/in.md"
echo 1 > "$t/shown/aa/nk.md"; echo outside > "$t/out/k.md"
ln -s aa/in.md "$t/shown/inlink.md"; ln -s ../out/k.md "$t/shown/link.md"; ln -s ../out "$t/shown/outfolder"
if curl -s -o /dev/null http://127.0.0.1:4173/; then echo "port 4173 is in use"; exit 1; fi
"$t/dev" "$t/shown" & server=$!
until curl -s -o /dev/null http://127.0.0.1:4173/; do kill -0 "$server"; sleep .1; done
"$t/browser" http://127.0.0.1:4173/ web/test/page.js
