package main

import (
	"bytes"
	"encoding/json"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"slices"
	"strings"
)

// tidy puts Go and JSON in order (web/src/format.js does the other languages).
// It returns "" when the text has a syntax error.
func tidy(lang, src string) string {
	switch lang {
	case "go":
		out, err := format.Source([]byte(openFuncs(src)))
		if err != nil {
			return ""
		}
		return string(out)
	case "json", "notebook":
		step := "  "
		if lang == "notebook" {
			step = " " // as Jupyter writes it
		} else if strings.Contains(src, "\n\t") {
			step = "\t"
		} else if strings.Contains(src, "\n    ") && !strings.Contains(src, "\n  \"") {
			step = "    "
		}
		var b bytes.Buffer
		if json.Indent(&b, []byte(strings.TrimSpace(src)), "", step) != nil {
			return ""
		}
		if strings.HasSuffix(src, "\n") {
			b.WriteByte('\n')
		}
		return b.String()
	}
	return ""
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
