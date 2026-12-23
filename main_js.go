// The web version runs this in a worker (web/engine.js): Markdown and the syntax
// checks, the same code as in the app. Files are handled by web/src/web.js.
package main

import (
	"encoding/json"
	"syscall/js"
)

func main() {
	js.Global().Set("engine", js.FuncOf(func(_ js.Value, a []js.Value) any {
		var v any
		switch a[0].String() {
		case "render":
			v = map[string]string{"html": render(a[1].Int(), a[2].String(), a[3].String())}
		case "format":
			text, why := tidy(a[1].String(), a[2].String())
			v = map[string]string{"text": text, "why": why}
		case "lint":
			v = lint(a[1].String(), a[2].String())
		}
		b, _ := json.Marshal(v)
		return string(b)
	}))
	select {}
}
