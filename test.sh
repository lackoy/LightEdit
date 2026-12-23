#!/bin/bash
# Runs the Go tests, then the page tests in a hidden WebKit window.
set -e
export GOEXPERIMENT=nojsonv2 # as in build.sh
cd "$(dirname "$0")"
(cd web && { [ -d node_modules ] || npm ci --ignore-scripts; } && npm run -s build)
./build-web.sh
t=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null; rm -rf "$t"' EXIT
go vet -tags dev . & jobs="$!"
go test -race -count=1 -tags dev . & jobs="$jobs $!"
go build -tags dev -o "$t/dev" . & jobs="$jobs $!"
(cd web && npx esbuild test/notebook.js --bundle --format=esm --platform=node --inject:test/shim.js --outfile="$t/notebook.mjs" --log-level=warning && node "$t/notebook.mjs" test/files/t.ipynb) & jobs="$jobs $!"
swiftc -o "$t/browser" web/test/browser.swift & jobs="$jobs $!"
for j in $jobs; do wait "$j"; done # one at a time, so that a failure stops the script
mkdir -p "$t/shown/aa" "$t/out"
for i in $(seq -w 1 120); do echo "$i" > "$t/shown/f$i.md"; done
echo 1 > "$t/shown/x.constructor"; echo 1 > "$t/shown/y.__proto__"; echo 1 > "$t/shown/aa/in.md"
echo 1 > "$t/shown/aa/nk.md"; echo outside > "$t/out/k.md"
ln -s aa/in.md "$t/shown/inlink.md"; ln -s ../out/k.md "$t/shown/link.md"; ln -s ../out "$t/shown/outfolder"
mkdir "$t/auto"; echo one > "$t/auto/a.md"; echo two > "$t/auto/b.md"
echo '{"cells":[{"cell_type":"code","metadata":{"k":1.0},"execution_count":3,"source":["a=1;b=2"],"outputs":[{"output_type":"stream","text":["kept"]}]}],"metadata":{},"nbformat":4,"nbformat_minor":4}' > "$t/auto/n.ipynb"; : > "$t/auto/o.ipynb"
for p in 4173 4174 4175 4176; do if curl -s -o /dev/null http://127.0.0.1:$p/; then echo "port $p is in use"; exit 1; fi; done
mkdir "$t/tmp"; export TMPDIR="$t/tmp" # the servers keep their trash here
"$t/dev" "$t/shown" & server=$!
python3 - "$t" <<'E'
import sys
t = sys.argv[1]
open(t + "/keys.json", "w").write("{" + ",".join(f'"k{i}": {i}\n' for i in range(24000)) + "}")
open(t + "/long.go", "w").write("package main\n" + "".join(f"func f{i}(a int) int {{\n\tif a > {i} {{\n\t\treturn a\n\t}}\n\treturn {i}\n}}\n" for i in range(60000)))
E
VIEW=1 PORT=4174 "$t/dev" web/test/files/* "$t/none.md" "$t/keys.json" "$t/long.go" & viewer=$!
python3 web/test/site.py 4175 & site=$!
PORT=4176 "$t/dev" "$t/auto" "$t/auto/new.md" & auto=$!
for p in 4173 4174 4175 4176; do until curl -s -o /dev/null http://127.0.0.1:$p/; do kill -0 "$server" && kill -0 "$viewer" && kill -0 "$site" && kill -0 "$auto" || exit 1; sleep .1; done; done
"$t/browser" "http://127.0.0.1:4174/?view" web/test/view.js & view=$!
"$t/browser" http://127.0.0.1:4175/ web/test/site.js & plain=$!
STORE=1 "$t/browser" http://127.0.0.1:4175/pick web/test/site.js & pick=$!
"$t/browser" http://127.0.0.1:4176/ web/test/auto.js & saves=$!
"$t/browser" "http://127.0.0.1:4173/?manual" web/test/page.js
wait "$view"
wait "$plain"
wait "$saves"
[ "$(cat "$t/auto/a.md")" = "A1Cone" ] && [ "$(cat "$t/auto/new.md")" = "made" ] && [ "$(cat "$t/auto/b.md")" = "B2two" ] || { echo "FAIL  autosave: wrong text on disk"; exit 1; }
echo "ok    autosave: the text is on the disk"
python3 - "$t/auto" <<'E'
import json, sys
n, o = (open(f"{sys.argv[1]}/{f}.ipynb").read() for f in "no")
want = '{"cells":[{"cell_type":"code","metadata":{"k":1.0},"execution_count":3,"source":["a = 1\\n", "b = 2"],"outputs":[{"output_type":"stream","text":["kept"]}]}, {"cell_type":"markdown","metadata":{},"source":["done"]}],"metadata":{},"nbformat":4,"nbformat_minor":4}\n'
assert n == want, n
assert [(c["cell_type"], c["source"]) for c in json.loads(o)["cells"]] == [("markdown", ["# new"]), ("code", ["x = 1"])], o
print("ok    autosave: notebooks are notebooks on the disk")
E
wait "$pick"
