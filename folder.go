//go:build !js

package main

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"
)

const (
	maxEntries = 2000
	maxFiles   = 10000
	maxSearch  = time.Second
)

// node is a file or folder in the side bar. As with open files, the page knows
// only the number. Links that lead out of the folder open one file at most.
type node struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	Path string `json:"path,omitempty"` // only for the top folder
	Dir  bool   `json:"dir,omitempty"`
	Rel  string `json:"rel,omitempty"` // only in allFiles
}

type listing struct {
	Entries []node `json:"entries"`
	More    int    `json:"more,omitempty"` // left out because the folder is huge
	Flat    bool   `json:"flat,omitempty"` // only the files right in the folder
	Err     string `json:"err,omitempty"`
}

// node gives a path its number. The caller holds the lock.
func (c *core) node(path string, dir bool) node {
	id := c.ids[path]
	if id == 0 {
		if c.ids == nil {
			c.ids, c.paths = map[string]int{}, map[int]string{}
		}
		c.last++
		id = c.last
		c.ids[path], c.paths[id] = id, path
	}
	return node{ID: id, Name: filepath.Base(path), Dir: dir}
}

func (c *core) topFolder(path string) *node {
	if !slices.Contains(c.tops, path) {
		c.tops = append(c.tops, path)
	}
	n := c.node(path, true)
	n.Path = path
	return &n
}

func (c *core) list(id int) listing {
	c.mu.Lock()
	dir, ok := c.paths[id]
	tops := slices.Clone(c.tops)
	c.mu.Unlock()
	if !ok {
		return listing{Err: "The folder was not found."}
	}
	if !within(dir, tops) {
		return listing{Err: "This link leads out of the folder."}
	}
	found, err := os.ReadDir(dir)
	if err != nil {
		return listing{Err: explain(dir, err)}
	}
	type entry struct {
		name string
		dir  bool
	}
	all := []entry{}
	for _, e := range found {
		if e.Name() == ".git" || e.Name() == ".DS_Store" {
			continue
		}
		mode := e.Type()
		if mode&os.ModeSymlink != 0 {
			st, err := os.Stat(filepath.Join(dir, e.Name()))
			if err != nil {
				continue
			}
			mode = st.Mode()
		}
		if mode.IsDir() || mode.IsRegular() {
			all = append(all, entry{e.Name(), mode.IsDir()})
		}
	}
	slices.SortFunc(all, func(a, b entry) int {
		if a.dir != b.dir {
			if a.dir {
				return -1
			}
			return 1
		}
		return cmp.Or(cmp.Compare(strings.ToLower(a.name), strings.ToLower(b.name)), cmp.Compare(a.name, b.name))
	})
	out := listing{Entries: []node{}, More: max(0, len(all)-maxEntries)}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, e := range all[:min(len(all), maxEntries)] {
		out.Entries = append(out.Entries, c.node(filepath.Join(dir, e.name), e.dir))
	}
	return out
}

// allFiles lists the files in a folder and the folders in it, nearest first, for the
// file finder. It skips links, hidden folders and node_modules, and gives up on huge folders.
// The home folder and those above it hold everything the user has, and macOS asks before
// an app reads some of it. So it goes into their folders only when the user picked them.
func (c *core) allFiles(id int, picked bool) listing {
	c.mu.Lock()
	top, ok := c.paths[id]
	tops := slices.Clone(c.tops)
	c.mu.Unlock()
	if !ok || !within(top, tops) {
		return listing{Err: "The folder was not found."}
	}
	root, err := os.OpenRoot(top) // a folder that becomes a link meanwhile cannot lead out of it
	if err != nil {
		return listing{Err: explain(top, err)}
	}
	defer root.Close()
	at, err := os.Lstat(top)
	if in, err2 := root.Stat("."); err != nil || err2 != nil || !os.SameFile(at, in) {
		return listing{Err: "The folder was not found."}
	}
	home, _ := os.UserHomeDir()
	if real, err := filepath.EvalSymlinks(home); err == nil {
		home = real
	}
	out := listing{Entries: []node{}, Flat: home != "" && under(home, top) && !picked}
	rels := []string{}
	end := time.Now().Add(maxSearch)
	for dirs := []string{"."}; len(dirs) > 0 && out.More == 0; dirs = dirs[1:] {
		for _, e := range entries(root, dirs[0]) {
			rel := filepath.Join(dirs[0], e.Name())
			if e.IsDir() {
				skip := strings.HasPrefix(e.Name(), ".") || e.Name() == "node_modules" || filepath.Join(top, rel) == filepath.Join(home, "Library")
				if !skip && !out.Flat {
					dirs = append(dirs, rel)
				}
			} else if e.Type().IsRegular() && e.Name() != ".DS_Store" {
				rels = append(rels, rel)
			}
		}
		if len(rels) > maxFiles || time.Now().After(end) {
			out.More = 1
		}
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	for _, rel := range rels[:min(len(rels), maxFiles)] {
		n := c.node(filepath.Join(top, rel), false)
		n.Rel = rel
		out.Entries = append(out.Entries, n)
	}
	return out
}

// entries is empty for a folder that cannot be read.
func entries(root *os.Root, dir string) []os.DirEntry {
	f, err := root.Open(dir)
	if err != nil {
		return nil
	}
	defer f.Close()
	list, _ := f.ReadDir(-1)
	slices.SortFunc(list, func(a, b os.DirEntry) int { return cmp.Compare(a.Name(), b.Name()) })
	return list
}

func (c *core) openNode(id int) opened {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, ok := c.paths[id]
	if !ok {
		return opened{Err: "The file was not found."}
	}
	if st, err := os.Stat(path); err == nil && st.IsDir() {
		return opened{Err: filepath.Base(path) + ": this is a folder now. Refresh the list."}
	}
	o := c.load(path)
	if f := c.files[o.Fid]; f != nil {
		f.linked = !within(f.path, c.tops)
	}
	return o
}

// within tells whether a path, with links followed, is in one of the folders.
func within(path string, tops []string) bool {
	real, err := filepath.EvalSymlinks(path)
	if err != nil {
		return false
	}
	return slices.ContainsFunc(tops, func(top string) bool { return under(real, top) })
}

func under(path, top string) bool {
	return path == top || strings.HasPrefix(path, strings.TrimSuffix(top, "/")+"/")
}
