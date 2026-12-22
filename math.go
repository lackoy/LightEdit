package main

import (
	"bytes"
	"regexp"

	"github.com/yuin/goldmark"
	"github.com/yuin/goldmark/ast"
	mdparser "github.com/yuin/goldmark/parser"
	"github.com/yuin/goldmark/renderer"
	"github.com/yuin/goldmark/text"
	"github.com/yuin/goldmark/util"
)

// mathExt finds $inline$ and $$display$$ LaTeX. It only marks the source text,
// escaped, and the page turns it into MathML.
type mathExt struct{}

func (mathExt) Extend(m goldmark.Markdown) {
	m.Parser().AddOptions(
		mdparser.WithInlineParsers(util.Prioritized(inlineMath{}, 150)),
		mdparser.WithBlockParsers(util.Prioritized(blockMath{}, 690)),
	)
	m.Renderer().AddOptions(renderer.WithNodeRenderers(util.Prioritized(mathHTML{}, 500)))
}

var (
	kindInlineMath = ast.NewNodeKind("InlineMath")
	kindBlockMath  = ast.NewNodeKind("BlockMath")
	mathDollars    = []byte("$$")
	// "$5 and $6" is money, not math: no space inside the marks and no digit after them.
	inlineRe  = regexp.MustCompile(`^\$((?:\\.|[^\\$\s])|(?:\\.|[^\\$\s])(?:\\.|[^\\$])*?(?:\\.|[^\\$\s]))\$(?:[^\d]|$)`)
	displayRe = regexp.MustCompile(`^\$\$((?:\\.|[^\\$])+)\$\$`)
)

type inlineMathNode struct {
	ast.BaseInline
	tex     []byte
	display bool
}

func (*inlineMathNode) Kind() ast.NodeKind           { return kindInlineMath }
func (n *inlineMathNode) Dump(src []byte, level int) { ast.DumpHelper(n, src, level, nil, nil) }

type inlineMath struct{}

func (inlineMath) Trigger() []byte { return []byte{'$'} }

func (inlineMath) Parse(_ ast.Node, r text.Reader, _ mdparser.Context) ast.Node {
	line, _ := r.PeekLine()
	if m := displayRe.FindSubmatch(line); m != nil {
		r.Advance(len(m[0]))
		return &inlineMathNode{tex: m[1], display: true}
	}
	if m := inlineRe.FindSubmatch(line); m != nil {
		r.Advance(len(m[1]) + 2)
		return &inlineMathNode{tex: m[1]}
	}
	if bytes.HasPrefix(line, mathDollars) { // keep "$$" from being read as two openings
		_, seg := r.PeekLine()
		r.Advance(2)
		return ast.NewTextSegment(seg.WithStop(seg.Start + 2))
	}
	return nil
}

type blockMathNode struct{ ast.BaseBlock }

func (*blockMathNode) Kind() ast.NodeKind           { return kindBlockMath }
func (*blockMathNode) IsRaw() bool                  { return true }
func (n *blockMathNode) Dump(src []byte, level int) { ast.DumpHelper(n, src, level, nil, nil) }

type blockMath struct{}

func (blockMath) Trigger() []byte { return []byte{'$'} }

func (blockMath) Open(_ ast.Node, r text.Reader, _ mdparser.Context) (ast.Node, mdparser.State) {
	line, _ := r.PeekLine()
	if !bytes.Equal(bytes.TrimSpace(line), mathDollars) {
		return nil, mdparser.NoChildren
	}
	r.AdvanceToEOL()
	return &blockMathNode{}, mdparser.NoChildren
}

func (blockMath) Continue(n ast.Node, r text.Reader, _ mdparser.Context) mdparser.State {
	line, seg := r.PeekLine()
	if bytes.Equal(bytes.TrimSpace(line), mathDollars) {
		r.AdvanceToEOL()
		return mdparser.Close
	}
	n.Lines().Append(seg)
	r.AdvanceToEOL()
	return mdparser.Continue | mdparser.NoChildren
}

func (blockMath) Close(ast.Node, text.Reader, mdparser.Context) {}
func (blockMath) CanInterruptParagraph() bool                   { return true }
func (blockMath) CanAcceptIndentedLine() bool                   { return false }

type mathHTML struct{}

func (mathHTML) RegisterFuncs(reg renderer.NodeRendererFuncRegisterer) {
	reg.Register(kindInlineMath, func(w util.BufWriter, _ []byte, n ast.Node, enter bool) (ast.WalkStatus, error) {
		if m := n.(*inlineMathNode); enter {
			class := "math"
			if m.display {
				class = "math display"
			}
			w.WriteString(`<span class="` + class + `">`)
			w.Write(util.EscapeHTML(m.tex))
			w.WriteString("</span>")
		}
		return ast.WalkSkipChildren, nil
	})
	reg.Register(kindBlockMath, func(w util.BufWriter, src []byte, n ast.Node, enter bool) (ast.WalkStatus, error) {
		if enter {
			w.WriteString(`<div class="math display">`)
			for i := range n.Lines().Len() {
				seg := n.Lines().At(i)
				w.Write(util.EscapeHTML(seg.Value(src)))
			}
			w.WriteString("</div>\n")
		}
		return ast.WalkSkipChildren, nil
	})
}
