package main

/*
#cgo CFLAGS: -fobjc-arc
#cgo LDFLAGS: -framework Foundation
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/param.h>
static char *diskPath(const char *dir) {
  char out[MAXPATHLEN];
  int fd = open(dir, O_RDONLY | O_DIRECTORY | O_CLOEXEC);
  if (fd < 0) return NULL;
  int r = fcntl(fd, F_GETPATH, out);
  close(fd);
  return r < 0 ? NULL : strdup(out);
}
char *moveToTrash(const char *path);
int sameName(const char *a, const char *b);
*/
import "C"

import (
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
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

// spelled returns the path the way the disk spells it. Upper and lower case and
// the two ways to store Korean letters all open the same file.
func spelled(path string) string {
	dir, name := filepath.Dir(path), filepath.Base(path)
	st, err := os.Lstat(path)
	if err != nil {
		return path
	}
	if st.IsDir() {
		return diskPath(path)
	}
	dir = diskPath(dir)
	d, err := os.Open(dir)
	if err != nil {
		return path
	}
	defer d.Close()
	names, _ := d.Readdirnames(-1)
	if slices.Contains(names, name) {
		return filepath.Join(dir, name)
	}
	found := name
	for _, n := range names {
		if s, err := os.Lstat(filepath.Join(dir, n)); err == nil && os.SameFile(s, st) && sameName(n, name) {
			found = n
		}
	}
	return filepath.Join(dir, found)
}

// sameName ignores case and how accents and Korean letters are stored. Hard links
// share a file but not a name.
func sameName(a, b string) bool {
	x, y := C.CString(a), C.CString(b)
	defer C.free(unsafe.Pointer(x))
	defer C.free(unsafe.Pointer(y))
	return C.sameName(x, y) == 1
}

// diskPath asks the system for the path of a folder.
func diskPath(dir string) string {
	p := C.CString(dir)
	defer C.free(unsafe.Pointer(p))
	if r := C.diskPath(p); r != nil {
		defer C.free(unsafe.Pointer(r))
		return C.GoString(r)
	}
	return dir
}

type moved struct {
	Fid  int    `json:"fid"`
	Name string `json:"name"`
	Dir  string `json:"dir"`
}

type changed struct {
	ID   int    `json:"id,omitempty"`
	Name string `json:"name,omitempty"`
	Err  string `json:"err,omitempty"`

	Moved []moved `json:"moved,omitempty"` // open files with a new path
	Fids  []int   `json:"fids,omitempty"`  // open files in it
}

func badName(name string) string {
	switch {
	case name == "" || name == "." || name == "..":
		return "Enter a name."
	case strings.ContainsAny(name, "/\x00"):
		return "A name cannot contain /."
	}
	return ""
}

func taken(name string, err error) string {
	if errors.Is(err, fs.ErrExist) {
		return name + ": this name is already taken."
	}
	if errors.Is(err, syscall.ENAMETOOLONG) {
		return "The name is too long."
	}
	return explain(name, err)
}

// add makes an empty file or a folder inside folder p.ID.
func (c *core) add(p params) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	parent, ok := c.paths[p.ID]
	if !ok || !within(parent, c.tops) {
		return changed{Err: "The folder was not found."}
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

// entry finds a side bar entry that may be renamed or removed. That leaves out the
// top folder itself. Real is where the entry is with links in its folders
// followed; a link itself stays a link.
func (c *core) entry(id int) (path, real string, ok bool) {
	path, ok = c.paths[id]
	if !ok || !within(filepath.Dir(path), c.tops) {
		return "", "", false
	}
	dir, err := filepath.EvalSymlinks(filepath.Dir(path))
	return path, filepath.Join(dir, filepath.Base(path)), err == nil
}

func (c *core) rename(p params) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	from, real, ok := c.entry(p.ID)
	if !ok {
		return changed{Err: "The file was not found."}
	}
	if msg := badName(p.Name); msg != "" {
		return changed{Err: msg}
	}
	to, realTo := filepath.Join(filepath.Dir(from), p.Name), filepath.Join(filepath.Dir(real), p.Name)
	if err := renameNew(from, to); err != nil {
		return changed{Err: taken(p.Name, err)}
	}
	swap := func(path, from, to string) string {
		if under(path, from) {
			return to + path[len(from):]
		}
		return path
	}
	out := changed{ID: p.ID, Name: p.Name}
	// Open files keep saving to the right place.
	for fid, f := range c.files {
		if now := swap(f.path, real, realTo); now != f.path {
			f.path = now
			out.Moved = append(out.Moved, moved{fid, filepath.Base(now), filepath.Dir(now)})
		}
	}
	c.top = swap(c.top, real, realTo)
	for i, t := range c.tops {
		c.tops[i] = swap(t, real, realTo)
	}
	c.ids = map[string]int{}
	for id, path := range c.paths {
		c.paths[id] = swap(swap(path, from, to), real, realTo)
		c.ids[c.paths[id]] = id
	}
	return out
}

// inside lists the open files that go along when an entry is removed.
func (c *core) inside(id int) changed {
	c.mu.Lock()
	defer c.mu.Unlock()
	_, real, ok := c.entry(id)
	if !ok {
		return changed{Err: "The file was not found."}
	}
	out := changed{ID: id}
	for fid, f := range c.files {
		if under(f.path, real) {
			out.Fids = append(out.Fids, fid)
		}
	}
	return out
}

// trashQuestion is what the window asks before remove. The page cannot skip it.
func (c *core) trashQuestion(id, unsaved int) (title, detail string, ok bool) {
	c.mu.Lock()
	path, _, ok := c.entry(id)
	c.mu.Unlock()
	if !ok {
		return "", "", false
	}
	if st, err := os.Lstat(path); err == nil && st.IsDir() {
		detail = "Everything in the folder moves with it. "
	}
	if unsaved == 1 {
		detail += "Unsaved changes in 1 file will be lost."
	} else if unsaved > 1 {
		detail += fmt.Sprintf("Unsaved changes in %d files will be lost.", unsaved)
	} else {
		detail += "You can restore it from the Trash."
	}
	return "Move “" + filepath.Base(path) + "” to the Trash?", detail, true
}

// remove is called by the window after the user agreed, never by the page.
func (c *core) remove(id int) changed {
	c.mu.Lock()
	path, _, ok := c.entry(id)
	c.mu.Unlock()
	if !ok {
		return changed{Err: "The file was not found."}
	}
	// This can take long, so other work must not wait for it.
	if err := trash(path); err != nil {
		return changed{Err: "Could not move it to the Trash. " + err.Error()}
	}
	return changed{ID: id}
}
