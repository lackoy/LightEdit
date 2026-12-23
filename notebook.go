package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"reflect"
	"regexp"
	"strings"
)

// A Jupyter notebook is JSON: cells with Markdown or code, and what the code printed.
// It is only shown. Nothing runs, and HTML and SVG output is left out because it could
// hold scripts; notebooks nearly always hold the same as plain text or a picture too.
// Before version 4 (2015) the cells were in worksheets and some names were different.
type notebook struct {
	Format loose[int]    `json:"nbformat"`
	Cells  []loose[cell] `json:"cells"`
	Sheets []struct {
		Cells []loose[cell] `json:"cells"`
	} `json:"worksheets"`
	Metadata loose[about] `json:"metadata"`
}

type about struct {
	Info   loose[named] `json:"language_info"`
	Kernel loose[named] `json:"kernelspec"`
}

type named struct {
	Name     lines `json:"name"`
	Language lines `json:"language"`
}

// exact reads an object by its keys as they are written. encoding/json alone also takes
// "Source" for "source", and then the page could show other code than Jupyter runs.
func exact[T any](b []byte, v *T) error {
	var all map[string]json.RawMessage
	if err := json.Unmarshal(b, &all); err != nil {
		return err
	}
	t := reflect.TypeFor[T]()
	known := make(map[string]json.RawMessage, t.NumField())
	for i := range t.NumField() {
		if name := t.Field(i).Tag.Get("json"); all[name] != nil {
			known[name] = all[name]
		}
	}
	b, err := json.Marshal(known)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, v)
}

func (n *notebook) UnmarshalJSON(b []byte) error { type plain notebook; return exact(b, (*plain)(n)) }
func (a *about) UnmarshalJSON(b []byte) error    { type plain about; return exact(b, (*plain)(a)) }
func (n *named) UnmarshalJSON(b []byte) error    { type plain named; return exact(b, (*plain)(n)) }
func (c *cell) UnmarshalJSON(b []byte) error     { type plain cell; return exact(b, (*plain)(c)) }
func (o *output) UnmarshalJSON(b []byte) error   { type plain output; return exact(b, (*plain)(o)) }

type cell struct {
	Type        lines                              `json:"cell_type"`
	Source      lines                              `json:"source"`
	Input       lines                              `json:"input"` // version 3
	Level       loose[int]                         `json:"level"` // version 3
	Count       loose[json.Number]                 `json:"execution_count"`
	OldCount    loose[json.Number]                 `json:"prompt_number"` // version 3
	Outputs     loose[[]loose[output]]             `json:"outputs"`
	Attachments loose[map[string]map[string]lines] `json:"attachments"`
}

type output struct {
	Type      lines                   `json:"output_type"`
	Text      lines                   `json:"text"`
	Data      loose[map[string]lines] `json:"data"`
	Name      lines                   `json:"ename"`
	Value     lines                   `json:"evalue"`
	Traceback loose[[]lines]          `json:"traceback"`
	PNG       lines                   `json:"png"` // version 3, as is the next one
	JPEG      lines                   `json:"jpeg"`
	Latex     lines                   `json:"latex"`
	HTML      lines                   `json:"html"`
}

// loose is a value that stays empty when the file holds something else there, so that
// one odd field does not hide the whole notebook.
type loose[T any] struct{ V T }

func (l *loose[T]) UnmarshalJSON(b []byte) error {
	var v T
	if json.Unmarshal(b, &v) == nil {
		l.V = v
	}
	return nil
}

// lines is text that a notebook stores whole or as a list of lines. A number is kept as
// it is written. Anything else, such as the data of an interactive chart, counts as empty.
type lines string

func (l *lines) UnmarshalJSON(b []byte) error {
	var one string
	var many []string
	if json.Unmarshal(b, &one) == nil {
		*l = lines(one)
	} else if json.Unmarshal(b, &many) == nil {
		*l = lines(strings.Join(many, ""))
	} else if b[0] == '-' || b[0] >= '0' && b[0] <= '9' {
		*l = lines(b)
	}
	return nil
}

const maxOutput = 100_000 // characters of one output

var (
	colourCodes = regexp.MustCompile("\x1b\\[[0-9;?]*[A-Za-z]")
	langName    = regexp.MustCompile(`^[\w+#-]+$`)
	tightHead   = regexp.MustCompile(`^(#{2,6})([^#\s])`)
	pictures    = []string{"image/png", "image/jpeg", "image/gif", "image/webp"}
)

func renderNotebook(fid int, src string) string {
	var nb notebook
	if err := json.Unmarshal([]byte(src), &nb); err != nil || nb.Cells == nil && nb.Sheets == nil {
		return none("This file cannot be shown as a notebook. The source may have an error.")
	}
	old := nb.Cells == nil || nb.Format.V > 0 && nb.Format.V < 4
	if old { // newer ones are without these, and Jupyter does not look at them
		for _, s := range nb.Sheets {
			nb.Cells = append(nb.Cells, s.Cells...)
		}
	}
	about := nb.Metadata.V
	lang := strings.ToLower(string(about.Info.V.Name))
	if lang == "" {
		lang = strings.ToLower(string(about.Kernel.V.Language))
	}
	if !langName.MatchString(lang) {
		lang = "python"
	}
	ids := &headingIDs{next: map[string]int{}} // one for all cells, so that links between them work
	left := newBudget()
	var b strings.Builder
	for _, one := range nb.Cells {
		if left.bytes == 0 {
			b.WriteString(none("The rest of this notebook is too large to show."))
			break
		}
		c := one.V
		if !old {
			c.Input, c.OldCount.V = "", ""
		}
		text := strings.TrimRight(string(c.Source+c.Input), "\n")
		if strings.TrimSpace(text) == "" && len(c.Outputs.V) == 0 {
			continue
		}
		b.WriteString(`<section class="cell">`)
		switch c.Type {
		case "heading": // version 3
			b.WriteString(convert(fid, strings.Repeat("#", min(6, max(1, c.Level.V)))+" "+strings.ReplaceAll(text, "\n", " "), ids, nil, left))
		case "markdown":
			files := map[string]string{}
			for name, data := range c.Attachments.V {
				files[name] = picture(data)
			}
			b.WriteString(convert(fid, looseHeadings(text), ids, files, left))
		case "code":
			if n := c.Count.V + c.OldCount.V; n != "" {
				fmt.Fprintf(&b, `<span class="ran">%s</span>`, html.EscapeString(string(n)))
			}
			left.take(len(text))
			fmt.Fprintf(&b, `<pre><code class="language-%s">%s</code></pre>`, lang, html.EscapeString(text))
			for _, o := range c.Outputs.V {
				h := o.V.html(fid, ids, left)
				if !left.take(len(h)) {
					break
				}
				b.WriteString(h)
			}
		default:
			b.WriteString("<pre>" + html.EscapeString(text) + "</pre>")
		}
		b.WriteString("</section>\n")
	}
	if b.Len() == 0 {
		return none("This notebook is empty.")
	}
	return b.String()
}

func (o output) html(fid int, ids *headingIDs, left *budget) string {
	data := o.Data.V
	if data == nil {
		data = map[string]lines{"image/png": o.PNG, "image/jpeg": o.JPEG, "text/latex": o.Latex, "text/html": o.HTML, "text/plain": o.Text}
	}
	switch o.Type {
	case "stream":
		return printed(string(o.Text), "")
	case "error", "pyerr":
		var b strings.Builder
		for _, l := range o.Traceback.V {
			b.WriteString(string(l) + "\n")
		}
		text := b.String()
		if text == "" {
			text = string(o.Name + ": " + o.Value)
		}
		return printed(text, " failed")
	}
	if src := picture(data); src != "" {
		return `<div class="out"><img alt="Output of the code above" src="` + src + `"></div>`
	}
	if t := data["text/markdown"]; t != "" {
		return `<div class="out">` + convert(fid, string(t), ids, nil, left) + `</div>`
	}
	if t := strings.Trim(strings.TrimSpace(string(data["text/latex"])), "$"); t != "" {
		return `<div class="out"><div class="math display">` + html.EscapeString(t) + `</div></div>`
	}
	if t := data["text/plain"]; t != "" {
		return printed(string(t), "")
	}
	if len(o.Data.V) > 0 || o.HTML != "" {
		return none("This kind of output is not shown here.")
	}
	return ""
}

// printed is text as a terminal would show it: no colour codes, and of a line that was
// written over again and again, such as a progress bar, only the end.
func printed(text, class string) string {
	text = strings.ReplaceAll(colourCodes.ReplaceAllString(text, ""), "\r\n", "\n")
	if strings.Contains(text, "\r") {
		all := strings.Split(text, "\n")
		for i, l := range all {
			l = strings.TrimRight(l, "\r")
			all[i] = l[strings.LastIndexByte(l, '\r')+1:]
		}
		text = strings.Join(all, "\n")
	}
	text = strings.TrimRight(text, "\n")
	if text == "" {
		return ""
	}
	more := ""
	if len(text) > maxOutput {
		more = `<p class="none">The rest of this output is not shown.</p>`
		text = strings.ToValidUTF8(text[:maxOutput], "")
	}
	return `<pre class="out` + class + `">` + html.EscapeString(text) + `</pre>` + more
}

// picture returns the address of the first picture, or "". Decoding it makes sure
// that nothing but a picture gets into the page.
func picture(data map[string]lines) string {
	for _, kind := range pictures {
		s := strings.Join(strings.Fields(string(data[kind])), "")
		if _, err := base64.StdEncoding.DecodeString(s); err == nil && s != "" {
			return "data:" + kind + ";base64," + s
		}
	}
	return ""
}

// looseHeadings accepts "###Title". Colab shows it as a heading, so many notebooks have it.
func looseHeadings(src string) string {
	all, fence := strings.Split(src, "\n"), ""
	for i, l := range all {
		t := strings.TrimSpace(l)
		if fence != "" {
			if strings.HasPrefix(t, fence) {
				fence = ""
			}
		} else if strings.HasPrefix(t, "```") || strings.HasPrefix(t, "~~~") {
			fence = t[:3]
		} else {
			all[i] = tightHead.ReplaceAllString(l, "$1 $2")
		}
	}
	return strings.Join(all, "\n")
}

// attached finds the picture for ![](attachment:name) in the cell.
func attached(u *url.URL, files map[string]string) string {
	name, err := url.PathUnescape(u.Opaque)
	if err != nil {
		return ""
	}
	return files[name]
}
