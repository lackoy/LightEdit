package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"go/parser"
	"go/scanner"
	"go/token"
	"io"
	"net/url"
	"path"
	"path/filepath"
	"regexp"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	"github.com/yuin/goldmark/extension"
	mdparser "github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// ---------- Markdown ----------

// Raw HTML stays off (goldmark's default), so a document cannot run anything in the page.
var md = goldmark.New(
	goldmark.WithExtensions(
		mathExt{}, extension.Linkify, extension.Strikethrough, extension.TaskList,
		extension.NewTable(extension.WithTableCellAlignMethod(extension.TableCellAlignAttribute)),
	),
	goldmark.WithParserOptions(mdparser.WithAutoHeadingID(), mdparser.WithASTTransformers(util.Prioritized(localImages{}, 100))),
)

var fidKey, filesKey, leftKey = mdparser.NewContextKey(), mdparser.NewContextKey(), mdparser.NewContextKey()

// render makes the page of a Markdown file or a notebook.
func render(fid int, src, lang string) string {
	if lang == "notebook" {
		return renderNotebook(fid, src)
	}
	return convert(fid, src, &headingIDs{next: map[string]int{}}, nil, newBudget())
}

// convert turns Markdown into HTML. files holds pictures inside a notebook cell.
func convert(fid int, src string, ids *headingIDs, files map[string]string, left *budget) string {
	if why := tooMuch(src, left); why != "" {
		return none(why)
	}
	ctx := mdparser.NewContext(mdparser.WithIDs(ids))
	ctx.Set(fidKey, fid)
	ctx.Set(filesKey, files)
	ctx.Set(leftKey, left)
	out := page{left: left}
	doc := md.Parser().Parse(text.NewReader([]byte(src)), mdparser.WithContext(ctx))
	if left.bytes == 0 || md.Renderer().Render(&out, []byte(src), doc) != nil {
		return none("This text is too large for the preview.")
	}
	return out.String()
}

// localImages points relative image paths at the folder of the open file, and keeps the
// language name of a code block from adding classes of the app.
type localImages struct{}

func (localImages) Transform(doc *ast.Document, r text.Reader, ctx mdparser.Context) {
	fid, _ := ctx.Get(fidKey).(int)
	files, _ := ctx.Get(filesKey).(map[string]string)
	left, _ := ctx.Get(leftKey).(*budget)
	ast.Walk(doc, func(n ast.Node, enter bool) (ast.WalkStatus, error) {
		if code, ok := n.(*ast.FencedCodeBlock); ok && enter && code.Info != nil {
			// Not code.Language, which remembers its answer.
			if lang := bytes.Fields(code.Info.Segment.Value(r.Source())); len(lang) > 0 && !fenceName.Match(lang[0]) {
				code.Info = nil
			}
		}
		// A long address defined once can be used thousands of times.
		if link, ok := n.(*ast.Link); ok && enter && !left.take(len(link.Destination)+len(link.Title)) {
			return ast.WalkStop, nil
		}
		if img, ok := n.(*ast.Image); ok && enter && !left.take(len(img.Destination)+len(img.Title)) {
			return ast.WalkStop, nil
		}
		img, ok := n.(*ast.Image)
		if !ok || !enter {
			return ast.WalkContinue, nil
		}
		u, err := url.Parse(string(img.Destination))
		dest := ""
		switch {
		case err != nil:
		case u.Scheme == "data":
			return ast.WalkContinue, nil
		case u.Scheme == "attachment":
			if dest = attached(u, files); !left.take(len(dest)) {
				dest = ""
			}
		case u.Host != "" && (u.Scheme == "" || u.Scheme == "https"):
			// Loading it would tell that server who reads the file, so the page asks first.
			u.Scheme = "https"
			img.SetAttributeString("data-src", []byte(u.String()))
		case u.Scheme == "" && u.Path != "" && filepath.IsLocal(u.Path):
			dest = (&url.URL{Path: fmt.Sprintf("/local/%d/%s", fid, path.Clean(u.Path))}).EscapedPath()
		}
		img.Destination = []byte(dest)
		return ast.WalkContinue, nil
	})
}

var fenceName = regexp.MustCompile(`^[\pL\pN_+#.,:={}-]+$`)

// headingIDs keeps Korean headings linkable. The prefix keeps them apart from the app's own ids.
// next holds the number to try for a repeated heading, so many equal headings stay fast.
type headingIDs struct{ next map[string]int }

func (h *headingIDs) Generate(value []byte, _ ast.NodeKind) []byte {
	var b strings.Builder
	for _, r := range strings.ToLower(strings.TrimSpace(string(value))) {
		switch {
		case unicode.IsLetter(r), unicode.IsDigit(r), r == '-', r == '_':
			b.WriteRune(r)
		case r == ' ':
			b.WriteByte('-')
		}
	}
	base := "md-" + b.String()
	id := base
	for h.next[id] > 0 {
		id = fmt.Sprintf("%s-%d", base, h.next[base])
		h.next[base]++
	}
	h.next[id] = 1
	return []byte(id)
}

func (h *headingIDs) Put(value []byte) { h.next[string(value)] = 1 }

// ---------- syntax checks ----------

// problem positions: line starts at 1, col is a UTF-16 offset in the line, as the editor counts.
type problem struct {
	Line int    `json:"line"`
	Col  int    `json:"col"`
	Msg  string `json:"msg"`
}

func lint(lang, src string) []problem {
	switch lang {
	case "go":
		return lintGo(src)
	case "json", "notebook":
		return lintJSON(src)
	}
	return []problem{}
}

func lintGo(src string) []problem {
	out := []problem{}
	if strings.TrimSpace(src) == "" {
		return out
	}
	_, err := parser.ParseFile(token.NewFileSet(), "", src, parser.AllErrors|parser.SkipObjectResolution)
	var list scanner.ErrorList
	if errors.As(err, &list) {
		for _, e := range list {
			if len(out) == 100 {
				break
			}
			out = append(out, at(src, e.Pos.Offset, plain(e.Msg)))
		}
	}
	return out
}

func lintJSON(src string) []problem {
	if strings.TrimSpace(src) == "" {
		return []problem{}
	}
	dec := json.NewDecoder(strings.NewReader(src))
	var v json.RawMessage
	err := dec.Decode(&v)
	if err == nil {
		end := int(dec.InputOffset())
		rest := strings.TrimLeft(src[end:], " \t\r\n")
		if rest == "" {
			return []problem{}
		}
		return []problem{at(src, len(src)-len(rest), "JSON can hold only one value")}
	}
	var syn *json.SyntaxError
	if errors.As(err, &syn) {
		return []problem{at(src, int(syn.Offset)-1, plain(syn.Error()))}
	}
	if errors.Is(err, io.ErrUnexpectedEOF) {
		return []problem{at(src, len(strings.TrimRight(src, " \t\r\n")), "The file ends too early. Check for a missing bracket or quote")}
	}
	return []problem{at(src, 0, err.Error())}
}

func at(src string, off int, msg string) problem {
	off = min(max(off, 0), len(src))
	head := src[:off]
	start := strings.LastIndexByte(head, '\n') + 1
	col := 0
	for i := start; i < off; {
		r, n := utf8.DecodeRuneInString(src[i:])
		col++
		if r > 0xffff {
			col++
		}
		i += n
	}
	return problem{Line: strings.Count(head, "\n") + 1, Col: col, Msg: msg}
}

// Messages of the Go and JSON parsers that are hard to read. The others stay as they are.
var messages = []struct {
	re *regexp.Regexp
	to string
}{
	{regexp.MustCompile(`^missing ',' before newline in .*$`), "expected ',' or a closing bracket before the new line"},
	{regexp.MustCompile(`^missing ',' in .*$`), "expected ',' between items"},
	{regexp.MustCompile(`^expected (.+), found newline$`), "expected $1 at the end of the line"},
	{regexp.MustCompile(`^expected (.+), found 'EOF'$`), "expected $1 before the end of the file"},
	{regexp.MustCompile(`^string literal not terminated$`), "missing closing quote"},
	{regexp.MustCompile(`^raw string literal not terminated$`), "missing closing `"},
	{regexp.MustCompile(`^comment not terminated$`), "missing closing */"},
	{regexp.MustCompile(`^invalid character (.+) looking for beginning of object key string$`), "expected a name in double quotes, found $1"},
	{regexp.MustCompile(`^invalid character (.+) looking for beginning of value$`), "expected a value, found $1"},
	{regexp.MustCompile(`^invalid character (.+) after object key:value pair$`), "expected ',' or '}' before $1"},
	{regexp.MustCompile(`^invalid character (.+) after object key$`), "expected ':' before $1"},
	{regexp.MustCompile(`^invalid character (.+) after array element$`), "expected ',' or ']' before $1"},
	{regexp.MustCompile(`^unexpected end of JSON input$`), "The file ends too early. Check for a missing bracket or quote"},
}

func plain(msg string) string {
	for _, m := range messages {
		if m.re.MatchString(msg) {
			return m.re.ReplaceAllString(msg, m.to)
		}
	}
	return msg
}
