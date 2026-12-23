//go:build !js

// LightEdit: a small editor for code and Markdown.
//
// core.go holds everything that does not depend on the window: files, Markdown
// rendering and syntax checks. The page never names a path. It only knows numbers
// handed out here: for files the user opened, and for what is in the folders of
// the side bar. That is the folder the user opened, or the one an opened file is
// in. A link that leads out of those folders opens a single file, never a folder
// or the pictures next to the file. Pictures next to other open files are served.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"
)

const (
	maxFile  = 20 << 20
	maxImage = 30 << 20
	csp      = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
)

type file struct {
	path string
	mod  time.Time
	size int64
	eol  string
	bom  bool

	linked bool // reached through a link that leaves the side bar folders
}

type core struct {
	mu     sync.Mutex
	files  map[int]*file
	drafts map[int]params // unsaved text by page key, for when the page process dies
	last   int

	restored []params // see restore

	ids   map[string]int // side bar entries, see node
	paths map[int]string
	top   string   // the folder the user opened
	tops  []string // every folder shown at the top of the side bar
}

var app = &core{files: map[int]*file{}, drafts: map[int]params{}}

type opened struct {
	Fid  int    `json:"fid,omitempty"`
	Name string `json:"name,omitempty"`
	Dir  string `json:"dir,omitempty"`
	Text string `json:"text"`
	Err  string `json:"err,omitempty"`

	New   bool    `json:"new,omitempty"`   // not on disk yet, saving creates it
	Mixed bool    `json:"mixed,omitempty"` // several kinds of line ending
	Draft *string `json:"draft,omitempty"`
	Lang  string  `json:"lang,omitempty"`
	Top   *node   `json:"top,omitempty"` // a folder was opened, not a file
}

type result struct {
	Fid      int    `json:"fid,omitempty"`
	Name     string `json:"name,omitempty"`
	Dir      string `json:"dir,omitempty"`
	Err      string `json:"err,omitempty"`
	Conflict bool   `json:"conflict,omitempty"`
	Gone     bool   `json:"gone,omitempty"` // the file was removed or renamed elsewhere
	Cancel   bool   `json:"cancel,omitempty"`
}

type params struct {
	Fid   int    `json:"fid"`
	ID    int    `json:"id"`
	Dir   bool   `json:"dir"`
	Text  string `json:"text"`
	Lang  string `json:"lang"`
	Force bool   `json:"force"`
	Key   int    `json:"key"`
	Name  string `json:"name"`
	Clean bool   `json:"clean"`
	// Forms holds what to write instead of Text for a name with this ending.
	Forms map[string]string `json:"forms"`
}

var bom = []byte("\xef\xbb\xbf")

// realPath follows symlinks so that saving keeps the link and changes its
// target, also when the target does not exist yet.
func realPath(p string) (string, error) {
	p, err := filepath.Abs(p)
	if err != nil {
		return "", err
	}
	for range 40 {
		if r, err := filepath.EvalSymlinks(p); err == nil {
			return spelled(r), nil
		}
		if dir, err := filepath.EvalSymlinks(filepath.Dir(p)); err == nil {
			p = filepath.Join(spelled(dir), filepath.Base(p))
		}
		target, err := os.Readlink(p)
		if err != nil {
			return p, nil // a plain name that does not exist yet
		}
		if !filepath.IsAbs(target) {
			target = filepath.Join(filepath.Dir(p), target)
		}
		p = target
	}
	return "", syscall.ELOOP
}

func explain(path string, err error) string {
	name := filepath.Base(path)
	switch {
	case errors.Is(err, fs.ErrNotExist):
		return name + ": no such file or folder."
	case errors.Is(err, fs.ErrPermission):
		return name + ": you do not have permission to use this file."
	}
	return name + ": " + err.Error()
}

func (c *core) byPath(path string) int {
	for id, f := range c.files {
		if f.path == path {
			return id
		}
	}
	return 0
}

// restore starts a fresh page. After a page crash it hands back what was open.
// The drafts stay in c.restored until the new page has sent its own copies, so a
// second crash in between loses nothing.
func (c *core) restore() []opened {
	c.mu.Lock()
	defer c.mu.Unlock()
	files, drafts := c.files, slices.Collect(maps.Values(c.drafts))
	if c.restored != nil {
		drafts = c.restored
	}
	c.files, c.drafts, c.restored = map[int]*file{}, map[int]params{}, nil
	byFile, out := map[int]params{}, []opened{}
	for _, d := range drafts {
		if files[d.Fid] != nil {
			byFile[d.Fid] = d
		} else {
			d.Fid = 0
			c.restored = append(c.restored, d)
			out = append(out, opened{Name: d.Name, Draft: &d.Text, Lang: d.Lang})
		}
	}
	for _, id := range slices.Sorted(maps.Keys(files)) {
		f := files[id]
		top, tops := c.top, c.tops
		o := c.load(f.path)
		d, hasDraft := byFile[id]
		if o.Top != nil { // a folder has taken the place of the file
			c.top, c.tops = top, tops
			if hasDraft {
				d.Fid = 0
				c.restored = append(c.restored, d)
				out = append(out, opened{Name: filepath.Base(f.path), Draft: &d.Text, Lang: d.Lang})
			}
			continue
		}
		if n := c.files[o.Fid]; n != nil {
			n.linked = f.linked
		}
		if o.Err != "" && (hasDraft || f.mod.IsZero()) {
			o = c.create(f.path)
		}
		if hasDraft {
			c.files[o.Fid] = f // the old time stamp keeps conflict detection working
			o.Draft, o.Lang = &d.Text, d.Lang
			d.Fid = o.Fid
			c.restored = append(c.restored, d)
		}
		out = append(out, o)
	}
	if c.top != "" {
		out = append(out, c.load(c.top))
	}
	return out
}

// create hands out a number for a file that the first save will make.
func (c *core) create(path string) opened {
	c.last++
	c.files[c.last] = &file{path: path}
	return opened{Fid: c.last, Name: filepath.Base(path), Dir: filepath.Dir(path), New: true}
}

func (c *core) open(path string) opened {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.trust(c.load(path))
}

// trust is for files the user opened directly. That also counts for the same file
// opened earlier through a link.
func (c *core) trust(o opened) opened {
	if n := c.files[o.Fid]; n != nil {
		for _, f := range c.files {
			if f.path == n.path {
				f.linked = false
			}
		}
	}
	return o
}

// openNamed is for names typed in a terminal: like vi, a name that does not
// exist yet opens empty and is created on the first save.
func (c *core) openNamed(path string) opened {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, err := realPath(path)
	if err != nil {
		return opened{Err: explain(path, err)}
	}
	if _, err := os.Lstat(path); !errors.Is(err, fs.ErrNotExist) {
		return c.trust(c.load(path))
	}
	dir := filepath.Dir(path)
	if st, err := os.Stat(dir); err != nil || !st.IsDir() {
		return opened{Err: dir + ": no such folder."}
	}
	return c.create(path)
}

// load always reads the file again under a new number. The page closes that
// number when it already shows the file.
func (c *core) load(path string) opened {
	path, err := realPath(path)
	if err != nil {
		return opened{Err: explain(path, err)}
	}
	name, dir := filepath.Base(path), filepath.Dir(path)
	st, err := os.Stat(path)
	if err != nil {
		return opened{Err: explain(path, err)}
	}
	if st.IsDir() {
		c.top = path
		return opened{Top: c.topFolder(path)}
	}
	if !st.Mode().IsRegular() {
		return opened{Err: name + ": only regular files can be opened."}
	}
	if st.Size() > maxFile {
		return opened{Err: name + ": files over 20 MB cannot be opened."}
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return opened{Err: explain(path, err)}
	}
	if !utf8.Valid(data) || bytes.IndexByte(data, 0) >= 0 {
		return opened{Err: name + ": not a UTF-8 text file."}
	}
	f := &file{path: path, mod: st.ModTime(), size: st.Size()}
	if bytes.HasPrefix(data, bom) {
		f.bom, data = true, data[len(bom):]
	}
	crlf := bytes.Count(data, []byte("\r\n"))
	lf, cr := bytes.Count(data, []byte("\n"))-crlf, bytes.Count(data, []byte("\r"))-crlf
	f.eol = "\n"
	if crlf > 0 && crlf >= lf+cr {
		f.eol = "\r\n"
	} else if cr > lf {
		f.eol = "\r"
	}
	mixed := max(crlf, lf, cr) != crlf+lf+cr
	c.last++
	c.files[c.last] = f
	return opened{Fid: c.last, Name: name, Dir: dir, Text: string(data), Mixed: mixed}
}

func (c *core) save(p params) result {
	c.mu.Lock()
	defer c.mu.Unlock()
	f := c.files[p.Fid]
	if f == nil {
		return result{Err: "This file is not open."}
	}
	st, err := os.Stat(f.path)
	if errors.Is(err, fs.ErrNotExist) && !p.Force && !f.mod.IsZero() {
		return result{Conflict: true, Gone: true}
	}
	if err == nil && !p.Force && (!st.ModTime().Equal(f.mod) || st.Size() != f.size) {
		return result{Conflict: true}
	}
	if err := f.write(p.Text); err != nil {
		return result{Err: explain(f.path, err)}
	}
	return result{}
}

// saveAs is only called with a path the user picked in the save dialog.
func (c *core) saveAs(path string, p params) result {
	c.mu.Lock()
	defer c.mu.Unlock()
	path, err := realPath(path)
	if err != nil {
		return result{Err: explain(path, err)}
	}
	if id := c.byPath(path); id != 0 && id != p.Fid {
		return result{Err: filepath.Base(path) + ": this file is open in another tab. Use another name or close that tab first."}
	}
	f := &file{path: path}
	if old := c.files[p.Fid]; old != nil {
		f.eol, f.bom = old.eol, old.bom
	}
	text := p.Text
	if t, ok := p.Forms[strings.ToLower(strings.TrimPrefix(filepath.Ext(path), "."))]; ok {
		text = t
	}
	if err := f.write(text); err != nil {
		return result{Err: explain(path, err)}
	}
	id := p.Fid
	if c.files[id] == nil {
		c.last++
		id = c.last
	}
	c.files[id] = f
	return result{Fid: id, Name: filepath.Base(path), Dir: filepath.Dir(path)}
}

// write replaces the file in one step, so a crash or a full disk never leaves
// half a file. Files with hard links, or in folders that cannot be changed, are
// written in place.
func (f *file) write(text string) error {
	if f.eol != "" && f.eol != "\n" {
		text = strings.ReplaceAll(text, "\n", f.eol)
	}
	if f.bom {
		text = string(bom) + text
	}
	mode, exists, linked := fs.FileMode(0o644), false, false
	if st, err := os.Stat(f.path); err == nil {
		mode, exists = st.Mode().Perm(), true
		if s, ok := st.Sys().(*syscall.Stat_t); ok {
			linked = s.Nlink > 1
		}
		// Renaming over a read-only file would succeed, so ask for write access first.
		h, err := os.OpenFile(f.path, os.O_WRONLY, 0)
		if err != nil {
			return err
		}
		h.Close()
	}
	tmp, err := os.CreateTemp(filepath.Dir(f.path), ".lightedit-*")
	if exists && errors.Is(err, fs.ErrPermission) {
		return f.writeInPlace(text)
	}
	if err != nil {
		return err
	}
	keep := false
	defer func() {
		if !keep {
			os.Remove(tmp.Name())
		}
	}()
	_, err = tmp.WriteString(text)
	if exists {
		// Some volumes have no extended attributes. That must not block saving.
		_ = copyMeta(f.path, tmp.Name())
	}
	err = errors.Join(err, tmp.Chmod(mode), tmp.Sync(), tmp.Close())
	if err != nil {
		return err
	}
	if linked {
		if err := f.writeInPlace(text); err != nil {
			keep = true // the only complete copy on disk
			return fmt.Errorf("Saving stopped partway. The full text is in %s. (%v)", tmp.Name(), err)
		}
		return nil
	}
	if err := os.Rename(tmp.Name(), f.path); err != nil {
		return err
	}
	return f.stamp()
}

func (f *file) writeInPlace(text string) error {
	h, err := os.OpenFile(f.path, os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	_, err = h.WriteString(text)
	if err == nil {
		err = h.Truncate(int64(len(text)))
	}
	if err = errors.Join(err, h.Sync(), h.Close()); err != nil {
		return err
	}
	return f.stamp()
}

func (f *file) stamp() error {
	st, err := os.Stat(f.path)
	if err != nil {
		return err
	}
	f.mod, f.size = st.ModTime(), st.Size()
	return nil
}

func (c *core) dir(fid int) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if f := c.files[fid]; f != nil {
		return filepath.Dir(f.path)
	}
	return ""
}

func (c *core) path(fid int) string {
	c.mu.Lock()
	defer c.mu.Unlock()
	if f := c.files[fid]; f != nil {
		return f.path
	}
	return ""
}

// viewerMay lists all that the window of lcat may ask for. None of it changes a file.
func viewerMay(method string) bool {
	return slices.Contains([]string{"ready", "grab", "theme", "browse", "quit", "edit", "render", "format"}, method)
}

// mayEdit tells whether the viewer may start the editor now: only within two
// seconds after a key, a click or a menu command. Page code could still wait for
// one; it can only open a file that was given to lcat. VoiceOver presses buttons
// without a key or a click, so there the time says nothing.
func mayEdit(sinceInput float64, voiceOver bool) bool {
	return voiceOver || sinceInput >= 0 && sinceInput < 2
}

// call answers one request from the page.
func (c *core) call(method string, body []byte) any {
	var p params
	if err := json.Unmarshal(body, &p); err != nil {
		return result{Err: "Invalid request."}
	}
	switch method {
	case "save":
		return c.save(p)
	case "close":
		c.mu.Lock()
		delete(c.files, p.Fid)
		c.mu.Unlock()
		return result{}
	case "draft":
		c.mu.Lock()
		if p.Clean {
			delete(c.drafts, p.Key)
		} else {
			c.drafts[p.Key] = p
		}
		c.mu.Unlock()
		return result{}
	case "folder": // the one an open file is in
		c.mu.Lock()
		defer c.mu.Unlock()
		if f := c.files[p.Fid]; f != nil && !f.linked {
			return c.topFolder(filepath.Dir(f.path))
		}
		return node{}
	case "list":
		return c.list(p.ID)
	case "files":
		return c.allFiles(p.ID, p.Force)
	case "create":
		return c.add(p)
	case "rename":
		return c.rename(p)
	case "inside":
		return c.inside(p.ID)
	case "openNode":
		return []opened{c.openNode(p.ID)}
	case "restored":
		c.mu.Lock()
		c.restored = nil
		c.mu.Unlock()
		return result{}
	case "render":
		return map[string]string{"html": render(p.Fid, p.Text, p.Lang)}
	case "format":
		text, why := tidy(p.Lang, p.Text)
		return map[string]string{"text": text, "why": why}
	case "lint":
		return lint(p.Lang, p.Text)
	}
	return result{Err: "Unknown request: " + method}
}

func toJSON(v any) []byte {
	b, err := json.Marshal(v)
	if err != nil {
		b, _ = json.Marshal(result{Err: err.Error()})
	}
	return b
}

var imageExt = map[string]string{
	".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp",
	".svg": "image/svg+xml", ".avif": "image/avif", ".bmp": "image/bmp",
}

// assets are the files of the page. The app holds them compressed, see assets_darwin.go.
var assets = map[string]struct{ file, kind string }{
	"":           {"web/index.html", "text/html; charset=utf-8"},
	"index.html": {"web/index.html", "text/html; charset=utf-8"},
	"style.css":  {"web/style.css", "text/css; charset=utf-8"},
	"math.css":   {"web/dist/math.css", "text/css; charset=utf-8"},
	"app.js":     {"web/dist/app.js", "text/javascript; charset=utf-8"},
}

// serve returns the bytes for a page address: a built-in asset, or an image
// next to an open Markdown file as /local/<file number>/<relative path>.
func (c *core) serve(path string) ([]byte, string, error) {
	path = strings.TrimPrefix(path, "/")
	if rest, ok := strings.CutPrefix(path, "local/"); ok {
		num, rel, _ := strings.Cut(rest, "/")
		fid, _ := strconv.Atoi(num)
		dir := c.dir(fid)
		c.mu.Lock()
		if f := c.files[fid]; f != nil && f.linked {
			dir = "" // the link shows this one file, not what lies next to it
		}
		c.mu.Unlock()
		ext := strings.ToLower(filepath.Ext(rel))
		if dir == "" || imageExt[ext] == "" {
			return nil, "", fs.ErrNotExist
		}
		root, err := os.OpenRoot(dir) // refuses .. and symlinks that leave the folder
		if err != nil {
			return nil, "", err
		}
		defer root.Close()
		st, err := root.Stat(rel)
		if err != nil {
			return nil, "", err
		}
		if !st.Mode().IsRegular() || st.Size() > maxImage {
			return nil, "", fs.ErrInvalid
		}
		f, err := root.Open(rel)
		if err != nil {
			return nil, "", err
		}
		defer f.Close()
		data, err := io.ReadAll(io.LimitReader(f, maxImage))
		return data, imageExt[ext], err
	}
	a, ok := assets[path]
	if !ok {
		return nil, "", fs.ErrNotExist
	}
	data, err := asset(a.file)
	return data, a.kind, err
}

func webLink(raw string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil {
		return "", err
	}
	if s := strings.ToLower(u.Scheme); s != "http" && s != "https" && s != "mailto" {
		return "", fmt.Errorf("scheme %q", u.Scheme)
	}
	return u.String(), nil
}
