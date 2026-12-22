#!/bin/bash
# Runs the Go tests, then the page tests in a hidden WebKit window.
set -e
cd "$(dirname "$0")"
(cd web && { [ -d node_modules ] || npm ci --ignore-scripts; } && npm run -s build)
go vet -tags dev .
go test -race -count=1 -tags dev .
t=$(mktemp -d)
trap '[ -n "$server" ] && kill "$server" "$viewer" 2>/dev/null; rm -rf "$t"' EXIT
go build -tags dev -o "$t/dev" . &
swiftc -o "$t/browser" web/test/browser.swift &
wait
mkdir -p "$t/shown/aa" "$t/out"
for i in $(seq -w 1 120); do echo "$i" > "$t/shown/f$i.md"; done
echo 1 > "$t/shown/x.constructor"; echo 1 > "$t/shown/y.__proto__"; echo 1 > "$t/shown/aa/in.md"
echo 1 > "$t/shown/aa/nk.md"; echo outside > "$t/out/k.md"
ln -s aa/in.md "$t/shown/inlink.md"; ln -s ../out/k.md "$t/shown/link.md"; ln -s ../out "$t/shown/outfolder"
for p in 4173 4174; do if curl -s -o /dev/null http://127.0.0.1:$p/; then echo "port $p is in use"; exit 1; fi; done
"$t/dev" "$t/shown" & server=$!
PORT=4174 "$t/dev" web/test/files/* "$t/none.md" & viewer=$!
for p in 4173 4174; do until curl -s -o /dev/null http://127.0.0.1:$p/; do kill -0 "$server" "$viewer"; sleep .1; done; done
"$t/browser" "http://127.0.0.1:4174/?view" web/test/view.js & view=$!
"$t/browser" http://127.0.0.1:4173/ web/test/page.js
wait "$view"
