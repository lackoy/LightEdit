package main

import (
	"errors"
	"strings"
)

// A small file can be made so that its page takes gigabytes or its parser runs out of
// stack, which ends the whole app. These limits are far above what people write.
const (
	maxSource = 6 << 20  // bytes of Markdown
	maxPage   = 64 << 20 // bytes of the page, pictures inside a notebook included
	maxNested = 100      // quotes and lists in each other on one line
	maxCells  = 200_000  // of all tables; a short row is filled up to the full width
	maxIndent = 50 << 20 // bytes of indentation that putting JSON in order may add
)

var errFull = errors.New("the page is too large")

// budget is what one page may still use.
type budget struct{ bytes, cells int }

func newBudget() *budget { return &budget{maxPage, maxCells} }

func (b *budget) take(n int) bool {
	if n > b.bytes {
		b.bytes = 0
		return false
	}
	b.bytes -= n
	return true
}

// page collects the HTML and fails when the budget is used up.
type page struct {
	strings.Builder
	left *budget
}

func (p *page) Write(b []byte) (int, error) {
	if !p.left.take(len(b)) {
		return 0, errFull
	}
	return p.Builder.Write(b)
}

// tooMuch says why a Markdown text is not shown, or "".
func tooMuch(src string, left *budget) string {
	if len(src) > maxSource {
		return "This file is too large for the preview."
	}
	width := 0 // of the table that the line belongs to
	for l := range strings.Lines(src) {
		if nested(l) > maxNested {
			return "This text is nested too deeply for the preview."
		}
		if strings.TrimSpace(l) == "" {
			width = 0
			continue
		}
		if strings.Contains(l, "-") && strings.Trim(l, "-:| \t\r\n>") == "" {
			width = max(width, strings.Count(l, "|")+1)
		}
		if width > 1 {
			if left.cells -= width; left.cells < 0 {
				return "The tables are too large for the preview."
			}
		}
	}
	return ""
}

// nested counts the quote and list marks at the start of a line.
func nested(l string) int {
	n := 0
	if strings.Trim(l, "- \t\r\n") == "" || strings.Trim(l, "* \t\r\n") == "" {
		return 0 // a line across the page
	}
	for i := 0; i < len(l); i++ {
		switch c := l[i]; {
		case c == ' ' || c == '\t' || c >= '0' && c <= '9' || c == '.' || c == ')':
		case c == '>' || c == '-' || c == '*' || c == '+':
			n++
		default:
			return n
		}
		if c := l[i]; (c == '.' || c == ')') && i > 0 && l[i-1] >= '0' && l[i-1] <= '9' {
			n++
		}
	}
	return n
}

func none(why string) string { return `<p class="none">` + why + `</p>` }
