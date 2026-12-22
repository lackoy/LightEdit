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
		extension.Linkify, extension.Strikethrough, extension.TaskList,
		extension.NewTable(extension.WithTableCellAlignMethod(extension.TableCellAlignAttribute)),
	),
	goldmark.WithParserOptions(mdparser.WithAutoHeadingID(), mdparser.WithASTTransformers(util.Prioritized(localImages{}, 100))),
)

var fidKey = mdparser.NewContextKey()

func render(fid int, src string) string {
	ctx := mdparser.NewContext(mdparser.WithIDs(&headingIDs{seen: map[string]bool{}}))
	ctx.Set(fidKey, fid)
	var out bytes.Buffer
	if err := md.Convert([]byte(src), &out, mdparser.WithContext(ctx)); err != nil {
		return ""
	}
	return out.String()
}

// localImages points relative image paths at the folder of the open file.
type localImages struct{}

func (localImages) Transform(doc *ast.Document, _ text.Reader, ctx mdparser.Context) {
	fid, _ := ctx.Get(fidKey).(int)
	ast.Walk(doc, func(n ast.Node, enter bool) (ast.WalkStatus, error) {
		img, ok := n.(*ast.Image)
		if !ok || !enter {
			return ast.WalkContinue, nil
		}
		u, err := url.Parse(string(img.Destination))
		if err == nil && u.Scheme == "" && u.Host == "" && u.Path != "" && !strings.HasPrefix(u.Path, "/") {
			img.Destination = []byte((&url.URL{Path: fmt.Sprintf("/local/%d/%s", fid, path.Clean(u.Path))}).EscapedPath())
		}
		return ast.WalkContinue, nil
	})
}

// headingIDs keeps Korean headings linkable. The prefix keeps them apart from the app's own ids.
type headingIDs struct{ seen map[string]bool }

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
	for i := 1; h.seen[id]; i++ {
		id = fmt.Sprintf("%s-%d", base, i)
	}
	h.seen[id] = true
	return []byte(id)
}

func (h *headingIDs) Put(value []byte) { h.seen[string(value)] = true }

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
	case "json":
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
			out = append(out, at(src, e.Pos.Offset, e.Msg))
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
		return []problem{at(src, len(src)-len(rest), "JSON 값은 하나만 있어야 합니다")}
	}
	var syn *json.SyntaxError
	if errors.As(err, &syn) {
		return []problem{at(src, int(syn.Offset)-1, syn.Error())}
	}
	if errors.Is(err, io.ErrUnexpectedEOF) {
		return []problem{at(src, len(strings.TrimRight(src, " \t\r\n")), "파일이 중간에 끝났습니다. 닫는 괄호나 따옴표를 확인하세요")}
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
