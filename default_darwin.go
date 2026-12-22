//go:build darwin && !dev

package main

/*
#include <stdlib.h>
char *typeFor(const char *ext);
char *appFor(const char *type);
int setApp(const char *type, const char *app);
*/
import "C"

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"unsafe"
)

// Web pages, spreadsheets (csv), pictures (svg) and property lists keep their own apps.
const textExts = "txt text log md markdown go js jsx mjs cjs ts tsx cts vue py pyw pyi css json jsonc json5 yml yaml toml xml java c h cpp cc cxx hpp hh cs rs php sql sh bash zsh rb swift kt kts lua ini conf cfg env properties diff patch"

func withC(s string, f func(*C.char)) {
	c := C.CString(s)
	defer C.free(unsafe.Pointer(c))
	f(c)
}

func goString(c *C.char) string {
	defer C.free(unsafe.Pointer(c))
	return C.GoString(c)
}

// Only types that opened in one of these general editors move to LightEdit. A type
// that opened in anything else, such as a terminal or an IDE, stays there.
var replaces = map[string]bool{"Xcode.app": true, "Visual Studio Code.app": true, "TextEdit.app": true}

// defaultApp makes LightEdit open text files on a double click. The apps used
// before are written down, so undo can bring them back.
func defaultApp(undo bool) int {
	home, err := os.UserHomeDir()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	note := filepath.Join(home, ".local/share/lightedit/previous-apps.json")
	before := map[string]string{} // file type to app path
	if data, err := os.ReadFile(note); err == nil {
		if err := json.Unmarshal(data, &before); err != nil {
			fmt.Fprintln(os.Stderr, note+":", err)
			return 1
		}
	}
	exe, _ := os.Executable()
	self := filepath.Dir(filepath.Dir(filepath.Dir(exe)))
	todo, names := map[string]string{}, map[string][]string{}
	for _, ext := range strings.Fields(textExts) {
		var kind, app string
		withC(ext, func(c *C.char) { kind = goString(C.typeFor(c)) })
		withC(kind, func(c *C.char) { app = goString(C.appFor(c)) })
		names[kind] = append(names[kind], "."+ext)
		if undo {
			if before[kind] != "" && app == self {
				todo[kind] = before[kind]
			}
			continue
		}
		old, known := before[kind]
		if !known && app != self {
			old = app
		}
		if replaces[filepath.Base(old)] {
			before[kind] = old
			if app != self {
				todo[kind] = self
			}
		} else if app == self && old != "" {
			todo[kind] = old
		}
	}
	if !undo {
		data, _ := json.MarshalIndent(before, "", "  ")
		if err := os.MkdirAll(filepath.Dir(note), 0o755); err == nil {
			err = os.WriteFile(note, data, 0o644)
		}
		if err != nil {
			fmt.Fprintln(os.Stderr, err) // without the note there is no way back
			return 1
		}
	}
	if len(todo) > 0 {
		fmt.Printf("macOS asks about each kind of file (up to %d times). Choose the button that changes the app.\n", len(todo))
	}
	done, failed := 0, []string{}
	for kind, app := range todo {
		withC(kind, func(k *C.char) {
			withC(app, func(a *C.char) {
				if C.setApp(k, a) == 1 {
					done++
				} else {
					failed = append(failed, names[kind]...)
				}
			})
		})
	}
	fmt.Printf("%d kinds of text file changed\n", done)
	if len(failed) > 0 {
		fmt.Println("not changed:", strings.Join(failed, " "))
		return 1
	}
	if undo {
		os.Remove(note)
	}
	return 0
}
