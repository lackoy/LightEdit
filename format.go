package main

import (
	"bytes"
	"encoding/json"
	"go/ast"
	"go/format"
	"go/parser"
	"go/scanner"
	"go/token"
	"slices"
	"strings"
)

// tidy puts Go and JSON in order (web/src/format.js does the other languages).
// When it cannot, the text is "" and why says the reason, or is "" for a syntax error.
func tidy(lang, src string) (text, why string) {
	switch lang {
	case "go":
		if knotted(src) {
			return "", "This code is nested too deeply to format"
		}
		out, err := format.Source([]byte(openFuncs(src)))
		if err != nil {
			return "", ""
		}
		return string(out), ""
	case "json", "notebook":
		step := "  "
		if lang == "notebook" {
			step = " " // as Jupyter writes it
		} else if strings.Contains(src, "\n\t") {
			step = "\t"
		} else if strings.Contains(src, "\n    ") && !strings.Contains(src, "\n  \"") {
			step = "    "
		}
		if indentation(src)*len(step) > maxIndent {
			return "", "This file is nested too deeply to format"
		}
		var b bytes.Buffer
		if json.Indent(&b, []byte(strings.TrimSpace(src)), "", step) != nil {
			return "", ""
		}
		if strings.HasSuffix(src, "\n") {
			b.WriteByte('\n')
		}
		return b.String(), ""
	}
	return "", ""
}

// indentation counts the steps that JSON gets when every value has its own line.
func indentation(src string) int {
	deep, sum, quoted := 0, 0, false
	for i := 0; i < len(src); i++ {
		switch c := src[i]; {
		case quoted && c == '\\':
			i++
		case c == '"':
			quoted = !quoted
		case quoted:
		case c == '{' || c == '[':
			deep++
			sum += deep
		case c == '}' || c == ']':
			deep--
			sum += max(deep, 0)
		case c == ',':
			sum += max(deep, 0)
		}
	}
	return sum
}

// knotted finds Go code that would keep gofmt busy for minutes: its time grows much
// faster than the depth of the brackets and the length of one expression.
func knotted(src string) bool {
	set := token.NewFileSet()
	var s scanner.Scanner
	s.Init(set.AddFile("", set.Base(), len(src)), []byte(src), nil, 0)
	deep, chain := 0, 0
	for {
		_, t, _ := s.Scan()
		switch t {
		case token.EOF:
			return false
		case token.LPAREN, token.LBRACK, token.LBRACE:
			deep++
		case token.RPAREN, token.RBRACK, token.RBRACE:
			deep--
		}
		switch {
		case t == token.COMMA || t == token.SEMICOLON || t == token.LBRACE:
			chain = 0
		case t.IsOperator() || t == token.ELSE || t == token.FUNC || t == token.MAP || t == token.CHAN:
			chain++
		}
		if deep > 200 || chain > 3000 {
			return true
		}
	}
}

// openFuncs starts a new line in every function that has more than one statement on the
// line of its "{". gofmt keeps such functions on one line.
func openFuncs(src string) string {
	set := token.NewFileSet()
	f, err := parser.ParseFile(set, "", src, parser.SkipObjectResolution)
	if err != nil {
		return src
	}
	var at []int
	ast.Inspect(f, func(n ast.Node) bool {
		var body *ast.BlockStmt
		switch n := n.(type) {
		case *ast.FuncDecl:
			body = n.Body
		case *ast.FuncLit:
			body = n.Body
		}
		if body != nil && len(body.List) > 1 && set.PositionFor(body.Lbrace, false).Line == set.PositionFor(body.List[1].Pos(), false).Line {
			at = append(at, set.PositionFor(body.Lbrace, false).Offset+1)
		}
		return true
	})
	slices.Sort(at)
	var b strings.Builder
	last := 0
	for _, i := range at {
		b.WriteString(src[last:i] + "\n")
		last = i
	}
	return b.String() + src[last:]
}
