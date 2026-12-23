package main

import (
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func put(t *testing.T, path, s string) string {
	t.Helper()
	if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestOpenSaveKeepsFormat(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	p := put(t, filepath.Join(t.TempDir(), "a.txt"), "\xef\xbb\xbf가\r\n나\r\n")
	link := filepath.Join(t.TempDir(), "link.txt")
	os.Symlink(p, link)
	o := c.open(link)
	if o.Err != "" || o.Text != "가\r\n나\r\n" {
		t.Fatalf("%+v", o)
	}
	if again := c.open(p); again.Text != o.Text || again.Fid == o.Fid {
		t.Fatal("reopened without its text")
	}
	if r := c.save(params{Fid: o.Fid, Text: "다\n라\n"}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
	got, _ := os.ReadFile(p)
	if string(got) != "\xef\xbb\xbf다\r\n라\r\n" {
		t.Fatalf("%q", got)
	}
	if st, _ := os.Stat(p); st.Mode().Perm() != 0o600 {
		t.Fatal("mode changed", st.Mode())
	}
	if st, _ := os.Lstat(link); st.Mode()&os.ModeSymlink == 0 {
		t.Fatal("symlink replaced")
	}
}

func TestSaveRefuses(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	p := put(t, filepath.Join(t.TempDir(), "a.txt"), "one")
	o := c.open(p)
	put(t, p, "changed elsewhere")
	if r := c.save(params{Fid: o.Fid, Text: "mine"}); !r.Conflict {
		t.Fatal("outside change overwritten")
	}
	if r := c.save(params{Fid: o.Fid, Text: "mine", Force: true}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
	os.Chmod(p, 0o400)
	if r := c.save(params{Fid: o.Fid, Text: "x", Force: true}); r.Err == "" {
		t.Fatal("read-only file overwritten")
	}
	if r := c.save(params{Fid: 99, Text: "x"}); r.Err == "" {
		t.Fatal("unknown file saved")
	}
	if o := c.open(put(t, filepath.Join(t.TempDir(), "b"), "\xff\xfe")); o.Err == "" {
		t.Fatal("binary opened")
	}
}

func TestLocalImagesStayInFolder(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	top := t.TempDir()
	dir := filepath.Join(top, "docs")
	os.Mkdir(dir, 0o700)
	put(t, filepath.Join(top, "secret.png"), "no")
	put(t, filepath.Join(dir, "ok.png"), "yes")
	put(t, filepath.Join(dir, "key.txt"), "no")
	os.Symlink(filepath.Join(top, "secret.png"), filepath.Join(dir, "link.png"))
	c.open(put(t, filepath.Join(dir, "a.md"), "x"))
	if b, _, err := c.serve("/local/1/ok.png"); err != nil || string(b) != "yes" {
		t.Fatal(err)
	}
	for _, bad := range []string{"../secret.png", "link.png", "key.txt"} {
		if _, _, err := c.serve("/local/1/" + bad); err == nil {
			t.Fatal("served", bad)
		}
	}
}

func TestRenderIsSafe(t *testing.T) {
	h := render(3, "# 한글 제목\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[a](javascript:alert(1)) ![i](img/한.png)\n\n- [x] 끝\n\n|a|\n|:-:|\n|b|", "markdown")
	for _, bad := range []string{"<script", "onerror", "javascript:"} {
		if strings.Contains(h, bad) {
			t.Fatalf("%s in %s", bad, h)
		}
	}
	for _, want := range []string{`id="md-한글-제목"`, `src="/local/3/img/`, `type="checkbox"`, `<table>`} {
		if !strings.Contains(h, want) {
			t.Fatalf("no %s in %s", want, h)
		}
	}
}

func TestLint(t *testing.T) {
	for _, c := range []struct {
		lang, src string
		line, col int
	}{
		{"go", "package a\nfunc f() { x := }\n", 2, 16},
		{"go", "package a\nvar s = \"😀\" )\n", 2, 13},
		{"json", "{\n  \"a\": 1,\n}", 3, 0},
		{"json", "{\"a\": 1", 1, 7},
		{"json", "{} {}", 1, 3},
	} {
		p := lint(c.lang, c.src)
		if len(p) == 0 || p[0].Line != c.line || p[0].Col != c.col {
			t.Errorf("%q: %+v", c.src, p)
		}
	}
	for lang, src := range map[string]string{"go": "package a\n", "json": "[1, {}]\n", "text": "((("} {
		if p := lint(lang, src); len(p) != 0 {
			t.Errorf("%q: %+v", src, p)
		}
	}
}

func TestWebLink(t *testing.T) {
	for _, bad := range []string{"file:///etc/passwd", "javascript:alert(1)", "ssh://x", "/bin/ls"} {
		if _, err := webLink(bad); err == nil {
			t.Error("allowed", bad)
		}
	}
	if _, err := webLink("https://example.com/a?b=c"); err != nil {
		t.Error(err)
	}
}

func TestRestoreAfterPageCrash(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	p := put(t, filepath.Join(t.TempDir(), "a.txt"), "disk")
	o := c.open(p)
	c.call("draft", []byte(`{"key":1,"fid":1,"text":"typed"}`))
	c.call("draft", []byte(`{"key":2,"name":"제목 없음","text":"new"}`))
	put(t, p, "changed")
	l := c.restore()
	if len(l) != 2 || *l[0].Draft != "new" || *l[1].Draft != "typed" || l[1].Text != "changed" || l[1].Fid == o.Fid {
		t.Fatalf("%+v", l)
	}
	if r := c.save(params{Fid: l[1].Fid, Text: "typed"}); !r.Conflict {
		t.Fatal("conflict lost")
	}
}

func TestLineEndings(t *testing.T) {
	for in, want := range map[string]string{"a\rb\r": "x\ry", "a\r\nb\r\nc\n": "x\r\ny", "a\nb\n": "x\ny"} {
		c := &core{files: map[int]*file{}, drafts: map[int]params{}}
		p := put(t, filepath.Join(t.TempDir(), "a"), in)
		o := c.open(p)
		c.save(params{Fid: o.Fid, Text: "x\ny"})
		if got, _ := os.ReadFile(p); string(got) != want || o.Mixed != strings.HasSuffix(in, "c\n") {
			t.Errorf("%q: %q %v", in, got, o.Mixed)
		}
	}
}

func TestSaveKeepsMetadata(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	p := put(t, filepath.Join(t.TempDir(), "a"), "one")
	if err := exec.Command("xattr", "-w", "com.apple.quarantine", "0081;0;x;", p).Run(); err != nil {
		t.Fatal(err)
	}
	c.save(params{Fid: c.open(p).Fid, Text: "two"})
	if err := exec.Command("xattr", "-p", "com.apple.quarantine", p).Run(); err != nil {
		t.Fatal("quarantine lost")
	}
	os.Link(p, p+"2")
	c.save(params{Fid: c.open(p).Fid, Text: "3"})
	if got, _ := os.ReadFile(p + "2"); string(got) != "3" {
		t.Fatalf("hard link cut: %q", got)
	}
}

func TestImagesAskAndStay(t *testing.T) {
	h := render(1, "![](https://x.test/p.png) ![](//y.test/q.png) ![](/local/2/x.png) ![](../2/x.png) ![](lightedit://app/local/2/x.png)", "markdown")
	if strings.Contains(h, ` src="http`) || strings.Contains(h, "local") || strings.Count(h, `data-src="https://`) != 2 {
		t.Fatal(h)
	}
}

func TestManyEqualHeadings(t *testing.T) {
	start := time.Now()
	h := render(0, strings.Repeat("# a\n", 20000), "markdown")
	if d := time.Since(start); d > 2*time.Second || !strings.Contains(h, `id="md-a-19999"`) {
		t.Fatal(d)
	}
}

func TestMath(t *testing.T) {
	for src, want := range map[string]string{
		"값은 $a_1 < b$ 이다":                   `<p>값은 <span class="math">a_1 &lt; b</span> 이다</p>`,
		"$x$와 $y$":                          `<p><span class="math">x</span>와 <span class="math">y</span></p>`,
		"$5 and $6, $ a $":                  `<p>$5 and $6, $ a $</p>`,
		"`$x$` \\$y$":                       `<p><code>$x$</code> $y$</p>`,
		"$$a$$":                             `<p><span class="math display">a</span></p>`,
		"글\n$$\n\\frac{a}{b}\n\n*c*\n$$\n뒤": "<p>글</p>\n<div class=\"math display\">\\frac{a}{b}\n\n*c*\n</div>\n<p>뒤</p>",
		"$$\n</div><script>\n$$":            "<div class=\"math display\">&lt;/div&gt;&lt;script&gt;\n</div>",
		"$$ $$ $$":                          `<p><span class="math display"> </span> $$</p>`,
	} {
		if got := strings.TrimSpace(render(0, src, "markdown")); got != want {
			t.Errorf("%q:\n got %s\nwant %s", src, got, want)
		}
	}
}

func TestOpenNamedCreatesOnSave(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir := t.TempDir()
	p := filepath.Join(dir, "new.md")
	o := c.openNamed(p)
	if _, err := os.Stat(p); !o.New || err == nil {
		t.Fatalf("%+v %v", o, err)
	}
	if r := c.save(params{Fid: o.Fid, Text: "hi"}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
	if got, _ := os.ReadFile(p); string(got) != "hi" {
		t.Fatalf("%q", got)
	}
	o = c.openNamed(filepath.Join(dir, "b"))
	put(t, filepath.Join(dir, "b"), "someone else")
	if r := c.save(params{Fid: o.Fid, Text: "x"}); !r.Conflict {
		t.Fatal("overwrote a file made meanwhile")
	}
	if o := c.openNamed(filepath.Join(dir, "none", "b")); o.Err == "" {
		t.Fatal("missing folder accepted")
	}
}

func TestDanglingLinkCreatesTarget(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir := t.TempDir()
	os.Symlink("target.md", filepath.Join(dir, "link.md"))
	o := c.openNamed(filepath.Join(dir, "link.md"))
	if r := c.save(params{Fid: o.Fid, Text: "hi"}); o.Err != "" || r != (result{}) {
		t.Fatalf("%+v %+v", o, r)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "target.md")); string(got) != "hi" {
		t.Fatalf("%q", got)
	}
	if _, err := os.Readlink(filepath.Join(dir, "link.md")); err != nil {
		t.Fatal("link replaced")
	}
}

func TestSaveInLockedFolder(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir := t.TempDir()
	p := put(t, filepath.Join(dir, "a"), "a longer text")
	o := c.open(p)
	os.Chmod(dir, 0o500)
	defer os.Chmod(dir, 0o700)
	if r := c.save(params{Fid: o.Fid, Text: "short"}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
	if got, _ := os.ReadFile(p); string(got) != "short" {
		t.Fatalf("%q", got)
	}
}

func TestRestoreTwiceAndNewFiles(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir := t.TempDir()
	c.openNamed(filepath.Join(dir, "new.md"))
	c.open(put(t, filepath.Join(dir, "a"), "disk"))
	c.call("draft", []byte(`{"key":1,"fid":2,"text":"typed"}`))
	for range 2 { // the second crash comes before the page has sent its drafts again
		l := c.restore()
		if len(l) != 2 || !l[0].New || l[0].Err != "" || l[1].Draft == nil || *l[1].Draft != "typed" {
			t.Fatalf("%+v", l)
		}
	}
	c.call("restored", []byte(`{}`))
	if l := c.restore(); l[1].Draft != nil {
		t.Fatal("old draft came back")
	}
}

func TestFolderList(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	os.MkdirAll(filepath.Join(dir, "src", "deep"), 0o755)
	os.Mkdir(filepath.Join(dir, ".git"), 0o755)
	put(t, filepath.Join(dir, "b.md"), "b")
	put(t, filepath.Join(dir, "A.md"), "a")
	os.Symlink("nowhere", filepath.Join(dir, "broken"))
	o := c.open(dir)
	if o.Top == nil || o.Top.Path != dir {
		t.Fatalf("%+v", o)
	}
	l := c.list(o.Top.ID)
	names := ""
	for _, e := range l.Entries {
		names += e.Name + " "
	}
	if names != "src A.md b.md " || !l.Entries[0].Dir {
		t.Fatal(names)
	}
	if f := c.openNode(l.Entries[1].ID); f.Text != "a" {
		t.Fatalf("%+v", f)
	}
	if c.list(999).Err == "" || c.openNode(999).Err == "" {
		t.Fatal("unknown number accepted")
	}
	if r := c.restore(); r[len(r)-1].Top == nil {
		t.Fatal("folder lost after a page crash")
	}
}

func TestManageFiles(t *testing.T) {
	c := &core{files: map[int]*file{}, drafts: map[int]params{}}
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	top := c.open(dir).Top.ID
	sub := c.add(params{ID: top, Name: "sub", Dir: true})
	f := c.add(params{ID: sub.ID, Name: "a.md"})
	if sub.Err != "" || f.Err != "" {
		t.Fatal(sub, f)
	}
	for _, name := range []string{"", "..", "x/y", "../x", "sub"} {
		if c.add(params{ID: top, Name: name}).Err == "" {
			t.Fatalf("%q accepted", name)
		}
	}
	// A renamed folder takes its open files along.
	o := c.openNode(f.ID)
	put(t, filepath.Join(dir, "other"), "keep")
	if c.rename(params{ID: sub.ID, Name: "other"}).Err == "" {
		t.Fatal("replaced another file")
	}
	if r := c.rename(params{ID: sub.ID, Name: "Sub"}); r.Err != "" {
		t.Fatal(r.Err)
	}
	if r := c.rename(params{ID: sub.ID, Name: "new"}); r.Err != "" {
		t.Fatal(r.Err)
	}
	if r := c.save(params{Fid: o.Fid, Text: "hi"}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "new", "a.md")); string(got) != "hi" {
		t.Fatalf("%q", got)
	}
	if got, _ := os.ReadFile(filepath.Join(dir, "other")); string(got) != "keep" {
		t.Fatalf("%q", got)
	}
	old, gone := trash, ""
	defer func() { trash = old }()
	trash = func(p string) error { gone = p; return nil }
	if q, _, ok := c.trashQuestion(f.ID, 1); !ok || q != "Move “a.md” to the Trash?" {
		t.Fatal(q)
	}
	if c.remove(f.ID); gone != filepath.Join(dir, "new", "a.md") {
		t.Fatal(gone)
	}
	if c.remove(999).Err == "" {
		t.Fatal("unknown number accepted")
	}
}

func newCore() *core { return &core{files: map[int]*file{}, drafts: map[int]params{}} }

func find(t *testing.T, c *core, folder int, name string) int {
	t.Helper()
	for _, e := range c.list(folder).Entries {
		if e.Name == name {
			return e.ID
		}
	}
	t.Fatal(name + " not listed")
	return 0
}

func TestRenameFollowsOtherSpellings(t *testing.T) {
	c := newCore()
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	os.Mkdir(filepath.Join(dir, "real"), 0o755)
	os.Symlink("real", filepath.Join(dir, "lnk"))
	put(t, filepath.Join(dir, "real", "in.md"), "1")
	put(t, filepath.Join(dir, "Notes.md"), "1")
	nfd := "\u1112\u1161\u11ab.md" // the letter 한 in three parts
	put(t, filepath.Join(dir, nfd), "1")
	top := c.open(dir).Top.ID
	link := c.openNode(find(t, c, find(t, c, top, "lnk"), "in.md"))
	lower := c.open(filepath.Join(dir, "notes.md"))
	korean := c.open(filepath.Join(dir, "한.md"))
	for old, f := range map[string]struct {
		folder int
		o      opened
	}{"in.md": {find(t, c, top, "lnk"), link}, "Notes.md": {top, lower}, nfd: {top, korean}} {
		id := find(t, c, f.folder, old)
		if in := c.inside(id); len(in.Fids) != 1 || in.Fids[0] != f.o.Fid {
			t.Fatalf("%s: %+v", old, in)
		}
		r := c.rename(params{ID: id, Name: "new-" + old})
		if len(r.Moved) != 1 || r.Moved[0].Fid != f.o.Fid || r.Moved[0].Name != "new-"+old {
			t.Fatalf("%s: %+v", old, r)
		}
		if s := c.save(params{Fid: f.o.Fid, Text: "2"}); s != (result{}) {
			t.Fatalf("%s: %+v", old, s)
		}
	}
	if _, err := os.Stat(filepath.Join(dir, "real", "in.md")); err == nil {
		t.Fatal("old name came back")
	}
}

func TestSaveAfterFileIsGone(t *testing.T) {
	c := newCore()
	p := put(t, filepath.Join(t.TempDir(), "a"), "1")
	o := c.open(p)
	os.Remove(p)
	if r := c.save(params{Fid: o.Fid, Text: "2"}); !r.Gone || !r.Conflict {
		t.Fatalf("%+v", r)
	}
	if r := c.save(params{Fid: o.Fid, Text: "2", Force: true}); r != (result{}) {
		t.Fatalf("%+v", r)
	}
}

func TestLinksOutOfTheFolder(t *testing.T) {
	c := newCore()
	base, _ := filepath.EvalSymlinks(t.TempDir())
	os.MkdirAll(filepath.Join(base, "secret"), 0o755)
	os.MkdirAll(filepath.Join(base, "shown"), 0o755)
	put(t, filepath.Join(base, "secret", "key"), "x")
	os.Symlink("../secret/key", filepath.Join(base, "shown", "file"))
	os.Symlink("../secret", filepath.Join(base, "shown", "folder"))
	top := c.open(filepath.Join(base, "shown")).Top.ID
	if l := c.list(find(t, c, top, "folder")); l.Err == "" || len(l.Entries) > 0 {
		t.Fatalf("%+v", l)
	}
	if c.add(params{ID: find(t, c, top, "folder"), Name: "new"}).Err == "" {
		t.Fatal("made a file outside")
	}
	o := c.openNode(find(t, c, top, "file"))
	if o.Text != "x" {
		t.Fatalf("%+v", o)
	}
	ask := func(fid int) node {
		switch n := c.call("folder", []byte(fmt.Sprintf(`{"fid":%d}`, fid))).(type) {
		case *node:
			return *n
		case node:
			return n
		}
		return node{}
	}
	if n := ask(o.Fid); n.ID != 0 {
		t.Fatalf("%+v", n)
	}
	c.restore()
	for fid := range c.files {
		if n := ask(fid); n.ID != 0 {
			t.Fatalf("after a restart: %+v", n)
		}
	}
	old := trash
	defer func() { trash = old }()
	trash = func(string) error { t.Fatal("trashed the top folder"); return nil }
	if c.rename(params{ID: top, Name: "x"}).Err == "" || c.remove(top).Err == "" {
		t.Fatal("top folder changed")
	}
	if r, ok := c.call("trash", []byte(fmt.Sprintf(`{"id":%d}`, top))).(result); !ok || r.Err == "" {
		t.Fatal("the page can skip the question")
	}
}

func TestDraftWhenFileBecameFolder(t *testing.T) {
	c := newCore()
	p := put(t, filepath.Join(t.TempDir(), "a"), "1")
	o := c.open(p)
	c.call("draft", []byte(fmt.Sprintf(`{"key":1,"fid":%d,"text":"typed"}`, o.Fid)))
	os.Remove(p)
	os.Mkdir(p, 0o755)
	for range 2 {
		if l := c.restore(); len(l) != 1 || l[0].Top != nil || l[0].Draft == nil || *l[0].Draft != "typed" {
			t.Fatalf("%+v", l)
		}
	}
}

func TestLongKoreanName(t *testing.T) {
	c := newCore()
	top := c.open(t.TempDir()).Top.ID
	if r := c.add(params{ID: top, Name: strings.Repeat("가", 100)}); r.Err != "" {
		t.Fatal(r.Err)
	}
	if r := c.add(params{ID: top, Name: strings.Repeat("a", 300)}); r.Err != "The name is too long." {
		t.Fatal(r.Err)
	}
}

func TestHardLinksKeepTheirName(t *testing.T) {
	c := newCore()
	dir, _ := filepath.EvalSymlinks(t.TempDir())
	nfd := "\u1112\u1161\u11ab.md"
	p := put(t, filepath.Join(dir, nfd), "1")
	for i := range 6 {
		os.Link(p, filepath.Join(dir, fmt.Sprintf("copy%d.md", i)))
	}
	if o := c.open(filepath.Join(dir, "한.md")); o.Name != nfd {
		t.Fatalf("%q %s", o.Name, o.Err)
	}
}

func TestLinkedFileShowsNoPictures(t *testing.T) {
	c := newCore()
	base, _ := filepath.EvalSymlinks(t.TempDir())
	os.MkdirAll(filepath.Join(base, "shown"), 0o755)
	os.MkdirAll(filepath.Join(base, "out"), 0o755)
	target := put(t, filepath.Join(base, "out", "k.md"), "x")
	put(t, filepath.Join(base, "out", "p.png"), "picture")
	os.Symlink("../out/k.md", filepath.Join(base, "shown", "l.md"))
	o := c.openNode(find(t, c, c.open(filepath.Join(base, "shown")).Top.ID, "l.md"))
	picture := fmt.Sprintf("/local/%d/p.png", o.Fid)
	if _, _, err := c.serve(picture); err == nil {
		t.Fatal("picture outside the folder served")
	}
	c.open(target) // now the user opens it directly
	if _, _, err := c.serve(picture); err != nil {
		t.Fatal(err)
	}
}

func TestTrashDoesNotHoldTheLock(t *testing.T) {
	c := newCore()
	top := c.open(t.TempDir()).Top.ID
	f := c.add(params{ID: top, Name: "a"})
	old := trash
	defer func() { trash = old }()
	trash = func(string) error {
		if !c.mu.TryLock() {
			t.Error("saving would have to wait")
		} else {
			c.mu.Unlock()
		}
		return nil
	}
	c.remove(f.ID)
}

func TestAllFiles(t *testing.T) {
	c := newCore()
	base, _ := filepath.EvalSymlinks(t.TempDir())
	dir := filepath.Join(base, "shown")
	for _, d := range []string{"a/b", ".git", "node_modules/x"} {
		os.MkdirAll(filepath.Join(dir, d), 0o755)
	}
	for _, f := range []string{"top.md", ".env", "a/b/deep.go", ".git/config", "node_modules/x/i.js", "../secret.md"} {
		put(t, filepath.Join(dir, f), "x")
	}
	os.Symlink("../secret.md", filepath.Join(dir, "link.md"))
	os.Symlink("..", filepath.Join(dir, "up"))
	l := c.allFiles(c.open(dir).Top.ID, false)
	got := []string{}
	for _, e := range l.Entries {
		got = append(got, e.Rel)
	}
	if strings.Join(got, " ") != ".env top.md a/b/deep.go" || l.More != 0 {
		t.Fatal(got, l)
	}
	if o := c.openNode(l.Entries[2].ID); o.Name != "deep.go" {
		t.Fatal(o)
	}
	c.mu.Lock()
	out := c.node(base, true).ID
	c.mu.Unlock()
	if l := c.allFiles(out, false); l.Err == "" {
		t.Fatal("listed a folder that is not shown")
	}
}

func TestAllFilesAtHome(t *testing.T) {
	c := newCore()
	home, _ := filepath.EvalSymlinks(t.TempDir())
	t.Setenv("HOME", home)
	for _, f := range []string{"notes.md", "Documents/a.md", "Library/b.plist", "work/c.go"} {
		os.MkdirAll(filepath.Dir(filepath.Join(home, f)), 0o755)
		put(t, filepath.Join(home, f), "x")
	}
	names := func(id int, picked bool) string {
		out := []string{}
		for _, e := range c.allFiles(id, picked).Entries {
			out = append(out, e.Rel)
		}
		return strings.Join(out, " ")
	}
	top := c.open(home).Top.ID
	if got := names(top, false); got != "notes.md" {
		t.Fatal(got)
	}
	if got := names(top, true); got != "notes.md Documents/a.md work/c.go" {
		t.Fatal(got)
	}
	if got := names(c.open(filepath.Join(home, "work")).Top.ID, false); got != "c.go" {
		t.Fatal(got)
	}
}

// Another process keeps swapping a folder for a link that leads out.
func TestAllFilesWhileFoldersChange(t *testing.T) {
	c := newCore()
	base, _ := filepath.EvalSymlinks(t.TempDir())
	dir, out := filepath.Join(base, "shown"), filepath.Join(base, "out")
	os.MkdirAll(out, 0o755)
	put(t, filepath.Join(out, "secret.md"), "x")
	for i := range 100 {
		os.MkdirAll(filepath.Join(dir, fmt.Sprintf("d%03d", i)), 0o755)
	}
	last, link, real := filepath.Join(dir, "z"), filepath.Join(base, "link"), filepath.Join(base, "real")
	os.Mkdir(last, 0o755)
	os.Symlink(out, link)
	stop, done := make(chan bool), make(chan bool)
	go func() {
		defer close(done)
		for {
			select {
			case <-stop:
				return
			default:
			}
			os.Rename(last, real)
			os.Rename(link, last)
			time.Sleep(50 * time.Microsecond)
			os.Rename(last, link)
			os.Rename(real, last)
		}
	}()
	top := c.open(dir).Top.ID
	for range 300 {
		for _, e := range c.allFiles(top, false).Entries {
			if e.Name == "secret.md" {
				t.Error("listed a file outside the folder")
			}
		}
	}
	close(stop)
	<-done
}

func TestMayEdit(t *testing.T) {
	for _, c := range []struct {
		since     float64
		voiceOver bool
		want      bool
	}{{0, false, true}, {1.9, false, true}, {2, false, false}, {90000, false, false}, {-1, false, false}, {90000, true, true}} {
		if got := mayEdit(c.since, c.voiceOver); got != c.want {
			t.Errorf("mayEdit(%v, %v) = %v", c.since, c.voiceOver, got)
		}
	}
}

func TestViewerMay(t *testing.T) {
	for _, m := range []string{"save", "saveDialog", "openDialog", "trash", "create", "rename", "files", "", "edit\x00", "EDIT"} {
		if viewerMay(m) {
			t.Errorf("the viewer may ask for %q", m)
		}
	}
	if !viewerMay("render") || !viewerMay("edit") {
		t.Error("the viewer cannot do its work")
	}
}

func TestNotebook(t *testing.T) {
	const png = "iVBORw0KGgo="
	src := `{"cells":[
	{"cell_type":"markdown","source":["###1. Title\n","\n","$x$ <script>alert(1)</script> ![p](attachment:a%20b.png)\n","` + "```\\n##keep\\n```" + `"],"attachments":{"a b.png":{"image/png":"` + png + `"}}},
	{"cell_type":"markdown","source":"### 1. Title"},
	{"cell_type":"code","execution_count":3,"source":["if a < b:\n","  pass"],"outputs":[
		{"output_type":"stream","text":["10%\r","100%\n","\u001b[31mred\u001b[0m <b>\n"]},
		{"output_type":"display_data","data":{"image/png":["` + png + `\n"],"text/plain":["<Figure>"]}},
		{"output_type":"display_data","data":{"image/png":"\" onerror=\"alert(1)","text/plain":"fallback"}},
		{"output_type":"execute_result","data":{"text/html":"<img src=x onerror=alert(1)>","text/plain":["table"]}},
		{"output_type":"display_data","data":{"application/x":{"a":1},"text/html":"<i>"}},
		{"output_type":"error","ename":"E","evalue":"v","traceback":["\u001b[0;31mE\u001b[0m: v"]}]},
	{"cell_type":"code","source":[],"outputs":[]}],
	"metadata":{"language_info":{"name":"x\" onclick=\"y"}}}`
	got := render(1, src, "notebook")
	for _, want := range []string{
		`<h3 id="md-1-title">1. Title</h3>`, `<h3 id="md-1-title-1">`, `<span class="math">x</span>`, `src="data:image/png;base64,` + png + `" alt="p"`, "##keep",
		`<span class="ran">3</span><pre><code class="language-python">if a &lt; b:`, "<pre class=\"out\">100%\nred &lt;b&gt;</pre>",
		`<img alt="Output of the code above" src="data:image/png;base64,` + png + `">`, `>fallback</pre>`, `>table</pre>`, "not shown here", `<pre class="out failed">E: v</pre>`,
	} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in\n%s", want, got)
		}
	}
	for _, bad := range []string{"<script", "onerror", "onclick", "10%\r", "<Figure"} {
		if strings.Contains(got, bad) {
			t.Errorf("%s in\n%s", bad, got)
		}
	}
	if n := strings.Count(got, "<section"); n != 3 {
		t.Errorf("%d cells, want 3", n)
	}
	for _, s := range []string{"", "{", "[]", `{"a":1}`} {
		if !strings.Contains(render(1, s, "notebook"), "cannot be shown") {
			t.Errorf("no message for %q", s)
		}
	}
	if len(lint("notebook", "{")) != 1 {
		t.Error("an error in the JSON of a notebook is not found")
	}
}

func TestTidy(t *testing.T) {
	for _, c := range [][3]string{
		{"go", "package main;func main(){a:=1;b:=2;if a>b{c()}}\n", "package main\n\nfunc main() {\n\ta := 1\n\tb := 2\n\tif a > b {\n\t\tc()\n\t}\n}\n"},
		{"go", "package main\n\nfunc f() int { return 1 }\n", "package main\n\nfunc f() int { return 1 }\n"},
		{"go", "package main;var f=func(){x();go func(){y();z()}()}", "package main\n\nvar f = func() {\n\tx()\n\tgo func() {\n\t\ty()\n\t\tz()\n\t}()\n}\n"},
		{"go", "package main;func", ""},
		{"json", `{"a":[1,2.50,"<é>"],"b":{}}`, "{\n  \"a\": [\n    1,\n    2.50,\n    \"<é>\"\n  ],\n  \"b\": {}\n}"},
		{"json", "{\n\t\"a\":1}\n", "{\n\t\"a\": 1\n}\n"},
		{"json", `{"a":}`, ""},
		{"notebook", `{"cells":[]}`, "{\n \"cells\": []\n}"},
		{"text", "a", ""},
	} {
		if got, _ := tidy(c[0], c[1]); got != c[2] {
			t.Errorf("tidy(%s, %q) = %q, want %q", c[0], c[1], got, c[2])
		}
	}
}

// Small files that would take gigabytes, minutes or the whole app without a limit.
func TestLimits(t *testing.T) {
	table := func(n int) string {
		return "|" + strings.Repeat("a|", n) + "\n|" + strings.Repeat("-|", n) + "\n" + strings.Repeat("|\n", n)
	}
	png := "iVBORw0KGgo" + strings.Repeat("A", 100_001)
	att := `{"cells":[{"cell_type":"markdown","source":"` + strings.Repeat("![](attachment:a) ", 5000) + `","attachments":{"a":{"image/png":"` + png + `"}}},{"cell_type":"raw","source":"end"}]}`
	began := time.Now()
	for name, c := range map[string][2]string{
		"quotes":           {strings.Repeat(">", 5_000_000), "nested too deeply"},
		"lists":            {strings.Repeat("- ", 5000) + "a", "nested too deeply"},
		"numbers":          {strings.Repeat("1. ", 5000) + "a", "nested too deeply"},
		"size":             {strings.Repeat("a\n", 4_000_000), "too large"},
		"table":            {table(3000), "tables are too large"},
		"table in a quote": {"> " + strings.ReplaceAll(strings.TrimSpace(table(3000)), "\n", "\n> "), "tables are too large"},
		"references":       {"[a]: /" + strings.Repeat("x", 100_000) + "\n\n" + strings.Repeat("[a] ", 5000), "too large"},
	} {
		if got := render(1, c[0], "markdown"); len(got) > 1000 || !strings.Contains(got, c[1]) {
			t.Errorf("%s: %d bytes, %.200s", name, len(got), got)
		}
	}
	if got := render(1, att, "notebook"); len(got) > 2*maxPage {
		t.Errorf("attachments: %d bytes", len(got))
	}
	for name, c := range map[string][2]string{
		"json": {"json", strings.Repeat("[", 9000) + strings.Repeat("1,", 20000) + "1" + strings.Repeat("]", 9000)},
		"func": {"go", "package a\nvar x = " + strings.Repeat("func(){", 5000) + strings.Repeat("}", 5000)},
		"plus": {"go", "package a\nvar x = 1" + strings.Repeat("+1", 20000)},
		"else": {"go", "package a\nfunc f() {" + strings.Repeat("if a {} else ", 5000) + "{}}"},
	} {
		if _, why := tidy(c[0], c[1]); !strings.Contains(why, "nested") && name != "else" {
			t.Errorf("%s is not refused", name)
		}
	}
	if d := time.Since(began); d > 20*time.Second {
		t.Errorf("took %s", d)
	}
	for _, s := range []string{table(100), "- - - -" + strings.Repeat(" -", 200), "> > > - 1. a", strings.Repeat("| a | b |\n|--|--|\n| 1 | 2 |\n\n", 5000)} {
		if got := render(1, s, "markdown"); strings.Contains(got, `class="none"`) {
			t.Errorf("refused: %.60s", s)
		}
	}
	if got := render(1, "```a&#32;menu\nx\n```\n\n```c++\ny\n```", "markdown"); strings.Contains(got, "menu") || !strings.Contains(got, `class="language-c++"`) {
		t.Error(got)
	}
}

func TestOldNotebook(t *testing.T) {
	got := render(1, `{"nbformat":3,"metadata":{"name":""},"worksheets":[{"cells":[
	{"cell_type":"heading","level":2,"source":["Title"]},
	{"cell_type":"code","input":["a = 1"],"prompt_number":7,"language":"python","outputs":[
		{"output_type":"pyout","prompt_number":7,"text":["42"]},
		{"output_type":"display_data","png":"iVBORw0KGgo=","text":["<fig>"]},
		{"output_type":"pyerr","ename":"E","evalue":"v","traceback":[]}]}]}]}`, "notebook")
	for _, want := range []string{`<h2 id="md-title">Title</h2>`, `<span class="ran">7</span>`, "a = 1", ">42</pre>", `src="data:image/png;base64,iVBORw0KGgo="`, "E: v"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in\n%s", want, got)
		}
	}
	got = render(1, `{"metadata":{"language_info":"python","kernelspec":null},"cells":[5,{"cell_type":"code","source":"b","execution_count":"x<","outputs":[{"output_type":"error","ename":"E","evalue":5,"traceback":"x"}]},{"cell_type":"code","source":"c","execution_count":"2","outputs":null}]}`, "notebook")
	for _, want := range []string{">b</code>", "E: 5", ">c</code>"} {
		if !strings.Contains(got, want) {
			t.Errorf("missing %s in\n%s", want, got)
		}
	}
	if strings.Contains(got, "x<") {
		t.Error("count is not escaped")
	}
}

// The page has to show what Jupyter would run.
func TestExactKeys(t *testing.T) {
	got := render(1, `{"nbformat":4,"cells":[{"cell_type":"code","source":["real()"],"Source":["shown()"],"input":["shown()"],"outputs":[{"output_type":"stream","text":"out","Text":"shown()"}]}],"Cells":[{"cell_type":"code","source":"shown()"}],"worksheets":[{"cells":[{"cell_type":"code","input":"shown()"}]}]}`, "notebook")
	if strings.Contains(got, "shown()") || !strings.Contains(got, "real()") || !strings.Contains(got, ">out</pre>") {
		t.Error(got)
	}
}

func TestSaveAsForms(t *testing.T) {
	c, dir := newCore(), t.TempDir()
	for name, want := range map[string]string{"a.IPYNB": "json", "b.md": "text", "c": "text"} {
		if r := c.saveAs(filepath.Join(dir, name), params{Text: "text", Forms: map[string]string{"ipynb": "json"}}); r.Err != "" {
			t.Fatal(r.Err)
		}
		if b, _ := os.ReadFile(filepath.Join(dir, name)); string(b) != want {
			t.Errorf("%s: %q", name, b)
		}
	}
}
