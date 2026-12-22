//go:build dev

// Development build: serves the same page to a browser for design review and
// tests. Dialogs are not available here. The released app opens no port.
package main

import (
	"cmp"
	"encoding/json"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"
)

func main() {
	addr := "127.0.0.1:" + cmp.Or(os.Getenv("PORT"), "4173")
	// Never the real Trash, and slow enough to see what happens meanwhile.
	bin, err := os.MkdirTemp("", "lightedit-trash-")
	if err != nil {
		log.Fatal(err)
	}
	trash = func(path string) error {
		time.Sleep(400 * time.Millisecond)
		err := os.Rename(path, filepath.Join(bin, filepath.Base(path)))
		time.Sleep(200 * time.Millisecond) // the page can see it gone before the answer comes
		return err
	}
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		data, kind, err := app.serve(r.URL.Path)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", kind)
		w.Header().Set("Content-Security-Policy", csp)
		w.Write(data)
	})
	http.HandleFunc("POST /call/{m}", func(w http.ResponseWriter, r *http.Request) {
		if r.Host != addr || r.Header.Get("Sec-Fetch-Site") != "same-origin" {
			http.Error(w, "forbidden", http.StatusForbidden)
			return
		}
		body, _ := io.ReadAll(r.Body)
		if os.Getenv("VIEW") != "" && !viewerMay(r.PathValue("m")) {
			http.Error(w, "this window only shows files", http.StatusForbidden)
			return
		}
		switch m := r.PathValue("m"); m {
		case "ready":
			list := app.restore()
			for _, a := range os.Args[1:] {
				list = append(list, app.openNamed(a))
			}
			w.Write(toJSON(list))
		case "grab", "theme", "edit", "quit", "browse":
			w.Write([]byte("{}"))
		case "confirm":
			w.Write([]byte("1"))
		case "openDialog":
			w.Write([]byte("[]"))
		case "trash": // the real window asks first
			var p params
			json.Unmarshal(body, &p)
			w.Write(toJSON(app.remove(p.ID)))
		case "saveDialog":
			w.Write(toJSON(result{Cancel: true}))
		default:
			w.Write(toJSON(app.call(m, body)))
		}
	})
	log.Fatal(http.ListenAndServe(addr, nil))
}
