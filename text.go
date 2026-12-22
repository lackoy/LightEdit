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

var fidKey = mdparser.NewContextKey()

func render(fid int, src string) string {
	ctx := mdparser.NewContext(mdparser.WithIDs(&headingIDs{next: map[string]int{}}))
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
		dest := ""
		switch {
		case err != nil:
		case u.Scheme == "data":
			return ast.WalkContinue, nil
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
			out = append(out, at(src, e.Pos.Offset, korean(e.Msg)))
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
		return []problem{at(src, int(syn.Offset)-1, korean(syn.Error()))}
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

// Common messages of the Go and JSON parsers. Anything else stays in English.
var messages = []struct {
	re *regexp.Regexp
	to string
}{
	{regexp.MustCompile(`^missing ',' before newline in .*$`), "줄을 바꾸기 전에 ','나 닫는 괄호가 필요합니다"},
	{regexp.MustCompile(`^missing ',' in .*$`), "항목 사이에 ','가 필요합니다"},
	{regexp.MustCompile(`^expected (.+), found newline$`), "줄 끝에 $1 필요"},
	{regexp.MustCompile(`^expected (.+), found 'EOF'$`), "파일이 끝나기 전에 $1 필요"},
	{regexp.MustCompile(`^expected (.+), found (.+)$`), "$2 자리에 $1 필요"},
	{regexp.MustCompile(`^string literal not terminated$`), "문자열을 닫는 따옴표가 없습니다"},
	{regexp.MustCompile(`^raw string literal not terminated$`), "문자열을 닫는 `가 없습니다"},
	{regexp.MustCompile(`^comment not terminated$`), "주석을 닫는 */가 없습니다"},
	{regexp.MustCompile(`^invalid character (.+) looking for beginning of object key string$`), "$1 자리에 큰따옴표로 감싼 이름 필요"},
	{regexp.MustCompile(`^invalid character (.+) looking for beginning of value$`), "$1 자리에 값 필요"},
	{regexp.MustCompile(`^invalid character (.+) after object key:value pair$`), "$1 앞에 ','나 '}' 필요"},
	{regexp.MustCompile(`^invalid character (.+) after object key$`), "$1 앞에 ':' 필요"},
	{regexp.MustCompile(`^invalid character (.+) after array element$`), "$1 앞에 ','나 ']' 필요"},
	{regexp.MustCompile(`^unexpected end of JSON input$`), "파일이 중간에 끝났습니다. 닫는 괄호나 따옴표를 확인하세요"},
}

func korean(msg string) string {
	for _, m := range messages {
		if m.re.MatchString(msg) {
			msg = m.re.ReplaceAllString(msg, m.to)
			for en, ko := range map[string]string{"operand": "값", "expression": "식", "statement": "문장", "declaration": "선언", "type": "타입"} {
				msg = strings.ReplaceAll(msg, " "+en+" ", " "+ko+" ")
			}
			return msg
		}
	}
	return msg
}
