#!/bin/bash
# Runs the Go tests, then the page tests in a hidden WebKit window.
set -e
cd "$(dirname "$0")"
(cd web && { [ -d node_modules ] || npm ci --ignore-scripts; } && npm run -s build)
t=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$t"' EXIT
go vet -tags dev . & jobs="$!"
go test -race -count=1 -tags dev . & jobs="$jobs $!"
go build -tags dev -o "$t/dev" . & jobs="$jobs $!"
swiftc -o "$t/browser" web/test/browser.swift & jobs="$jobs $!"
for j in $jobs; do wait "$j"; done # one at a time, so that a failure stops the script
mkdir -p "$t/shown/aa" "$t/out"
for i in $(seq -w 1 120); do echo "$i" > "$t/shown/f$i.md"; done
echo 1 > "$t/shown/x.constructor"; echo 1 > "$t/shown/y.__proto__"; echo 1 > "$t/shown/aa/in.md"
echo 1 > "$t/shown/aa/nk.md"; echo outside > "$t/out/k.md"
ln -s aa/in.md "$t/shown/inlink.md"; ln -s ../out/k.md "$t/shown/link.md"; ln -s ../out "$t/shown/outfolder"
for p in 4173 4174; do if curl -s -o /dev/null http://127.0.0.1:$p/; then echo "port $p is in use"; exit 1; fi; done
mkdir "$t/tmp"; export TMPDIR="$t/tmp" # the servers keep their trash here
"$t/dev" "$t/shown" & server=$!
python3 - "$t" <<'E'
import sys
t = sys.argv[1]
open(t + "/keys.json", "w").write("{" + ",".join(f'"k{i}": {i}\n' for i in range(24000)) + "}")
open(t + "/long.go", "w").write("package main\n" + "".join(f"func f{i}(a int) int {{\n\tif a > {i} {{\n\t\treturn a\n\t}}\n\treturn {i}\n}}\n" for i in range(60000)))
E
VIEW=1 PORT=4174 "$t/dev" web/test/files/* "$t/none.md" "$t/keys.json" "$t/long.go" & viewer=$!
for p in 4173 4174; do until curl -s -o /dev/null http://127.0.0.1:$p/; do kill -0 "$server" && kill -0 "$viewer" || exit 1; sleep .1; done; done
"$t/browser" "http://127.0.0.1:4174/?view" web/test/view.js & view=$!
"$t/browser" http://127.0.0.1:4173/ web/test/page.js
wait "$view"
