//go:build darwin && !dev

package main

/*
#cgo CFLAGS: -x objective-c -fobjc-arc -mmacosx-version-min=13.0
#cgo LDFLAGS: -framework Cocoa -framework QuartzCore -framework WebKit -framework UniformTypeIdentifiers -mmacosx-version-min=13.0
#include <stdlib.h>
void runApp(void);
void addPending(const char *path);
extern int here, view;
*/
import "C"

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"unsafe"
)

func init() { runtime.LockOSThread() } // Cocoa needs the main thread

func main() {
	files := false
	for _, a := range os.Args[1:] {
		if !files && strings.HasPrefix(a, "-") {
			switch a {
			case "--": // everything after this is a file
				files = true
			case "--here": // started by the ledit command
				C.here = 1
			case "--view": // started by the lcat command
				C.here, C.view = 1, 1
			case "--set-default", "--undo-default":
				os.Exit(defaultApp(a == "--undo-default"))
			}
			continue
		}
		if p, err := filepath.Abs(a); err == nil {
			s := C.CString(p)
			C.addPending(s)
			C.free(unsafe.Pointer(s))
		}
	}
	go script()
	C.runApp()
}

// Strings returned to Objective-C are freed there.

//export goCall
func goCall(method, body *C.char) *C.char {
	return C.CString(string(toJSON(app.call(C.GoString(method), []byte(C.GoString(body))))))
}

//export goOpen
func goOpen(paths *C.char) *C.char {
	var list []string
	json.Unmarshal([]byte(C.GoString(paths)), &list)
	out := []opened{}
	for _, p := range list {
		out = append(out, app.open(p))
	}
	return C.CString(string(toJSON(out)))
}

//export goRestore
func goRestore(paths *C.char) *C.char {
	var list []string
	json.Unmarshal([]byte(C.GoString(paths)), &list)
	out := app.restore()
	for _, p := range list {
		out = append(out, app.openNamed(p))
	}
	return C.CString(string(toJSON(out)))
}

//export goSaveAs
func goSaveAs(path, body *C.char) *C.char {
	var p params
	if err := json.Unmarshal([]byte(C.GoString(body)), &p); err != nil {
		return C.CString(string(toJSON(result{Err: "Invalid request."})))
	}
	return C.CString(string(toJSON(app.saveAs(C.GoString(path), p))))
}

//export goTrashQuestion
func goTrashQuestion(id, unsaved C.int) *C.char {
	title, detail, ok := app.trashQuestion(int(id), int(unsaved))
	if !ok {
		return nil
	}
	return C.CString(string(toJSON([]string{title, detail})))
}

//export goTrash
func goTrash(id C.int) *C.char { return C.CString(string(toJSON(app.remove(int(id))))) }

//export goViewerMay
func goViewerMay(method *C.char) C.int {
	if viewerMay(C.GoString(method)) {
		return 1
	}
	return 0
}

//export goMayEdit
func goMayEdit(sinceInput C.double, voiceOver C.int) C.int {
	if mayEdit(float64(sinceInput), voiceOver != 0) {
		return 1
	}
	return 0
}

//export goPath
func goPath(fid C.int) *C.char { return C.CString(app.path(int(fid))) }

//export goDir
func goDir(fid C.int) *C.char { return C.CString(app.dir(int(fid))) }

//export goWebLink
func goWebLink(raw *C.char) *C.char {
	u, err := webLink(C.GoString(raw))
	if err != nil {
		return nil
	}
	return C.CString(u)
}

//export goServe
func goServe(path *C.char, size *C.int, kind **C.char) unsafe.Pointer {
	data, k, err := app.serve(C.GoString(path))
	if err != nil {
		return nil
	}
	*size = C.int(len(data))
	*kind = C.CString(k)
	return C.CBytes(data)
}

//export goCSP
func goCSP() *C.char { return C.CString(csp) }
