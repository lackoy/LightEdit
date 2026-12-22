package main

import (
	"cmp"
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const maxEntries = 2000

// node is a file or folder in the side bar. As with open files, the page knows
// only the number, so it can reach nothing outside the folders shown to it.
type node struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
	Path string `json:"path,omitempty"` // only for the top folder
	Dir  bool   `json:"dir,omitempty"`
}

type listing struct {
	Entries []node `json:"entries"`
	More    int    `json:"more,omitempty"` // left out because the folder is huge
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
		return listing{Err: "폴더를 찾을 수 없습니다."}
	}
	if !within(dir, tops) {
		return listing{Err: "폴더 밖을 가리키는 링크입니다."}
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

func (c *core) openNode(id int) opened {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, ok := c.paths[id]
	if !ok {
		return opened{Err: "파일을 찾을 수 없습니다."}
	}
	if st, err := os.Stat(path); err == nil && st.IsDir() {
		return opened{Err: filepath.Base(path) + ": 이제 폴더입니다. 목록을 새로 고치세요."}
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
