package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework Foundation
#include <stdio.h>
#include <stdlib.h>
char *moveToTrash(const char *path);
*/
import "C"

import (
	"errors"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"syscall"
	"unsafe"
)

// trash is a variable so that tests leave the real Trash alone.
var trash = func(path string) error {
	p := C.CString(path)
	defer C.free(unsafe.Pointer(p))
	if msg := C.moveToTrash(p); msg != nil {
		defer C.free(unsafe.Pointer(msg))
		return errors.New(C.GoString(msg))
	}
	return nil
}

// renameNew never replaces a file that already has the new name.
func renameNew(from, to string) error {
	if a, err := os.Lstat(from); err != nil {
		return err
	} else if b, err := os.Lstat(to); err == nil && os.SameFile(a, b) && strings.EqualFold(from, to) {
		return os.Rename(from, to) // only upper and lower case change
	}
	a, b := C.CString(from), C.CString(to)
	defer C.free(unsafe.Pointer(a))
	defer C.free(unsafe.Pointer(b))
	r, err := C.renamex_np(a, b, C.RENAME_EXCL)
	if r == 0 {
		return nil
	}
	if errors.Is(err, syscall.ENOTSUP) { // some network and USB volumes
		if _, err := os.Lstat(to); err == nil {
			return fs.ErrExist
		}
		return os.Rename(from, to)
	}
	return err
}

type changed struct {
	ID   int    `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
	Err  string `json:"err,omitempty"`
}

func badName(name string) string {
	switch {
	case name == "" || name == "." || name == "..":
		return "이름을 입력하세요."
	case strings.ContainsAny(name, "/\x00"):
		return "이름에 /는 쓸 수 없습니다."
	case len(name) > 255:
		return "이름이 너무 깁니다."
	}
	return ""
}

func taken(name string, err error) string {
	if errors.Is(err, fs.ErrExist) {
		return name + ": 같은 이름이 이미 있습니다."
	}
	return explain(name, err)
}

// add makes an empty file or a folder inside folder p.ID.
func (c *core) add(p params) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	parent, ok := c.paths[p.ID]
	if !ok {
		return changed{Err: "폴더를 찾을 수 없습니다."}
	}
	if msg := badName(p.Name); msg != "" {
		return changed{Err: msg}
	}
	path := filepath.Join(parent, p.Name)
	var err error
	if p.Dir {
		err = os.Mkdir(path, 0o755)
	} else {
		var f *os.File
		if f, err = os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o644); err == nil {
			err = f.Close()
		}
	}
	if err != nil {
		return changed{Err: taken(p.Name, err)}
	}
	return changed{ID: c.node(path, p.Dir).ID, Name: p.Name}
}

func (c *core) rename(p params) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	from, ok := c.paths[p.ID]
	if !ok {
		return changed{Err: "파일을 찾을 수 없습니다."}
	}
	if msg := badName(p.Name); msg != "" {
		return changed{Err: msg}
	}
	to := filepath.Join(filepath.Dir(from), p.Name)
	if err := renameNew(from, to); err != nil {
		return changed{Err: taken(p.Name, err)}
	}
	// Open files keep saving to the right place.
	moved := func(path string) string {
		if rest, ok := strings.CutPrefix(path, from); ok && (rest == "" || rest[0] == '/') {
			return to + rest
		}
		return path
	}
	for _, f := range c.files {
		f.path = moved(f.path)
	}
	c.top = moved(c.top)
	c.ids = map[string]int{}
	for id, path := range c.paths {
		c.paths[id] = moved(path)
		c.ids[c.paths[id]] = id
	}
	return changed{ID: p.ID, Name: p.Name}
}

func (c *core) remove(id int) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, ok := c.paths[id]
	if !ok {
		return changed{Err: "파일을 찾을 수 없습니다."}
	}
	if err := trash(path); err != nil {
		return changed{Err: "휴지통으로 옮기지 못했습니다. " + err.Error()}
	}
	return changed{ID: id}
}
