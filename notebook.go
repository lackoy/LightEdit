package main

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"html"
	"net/url"
	"regexp"
	"strings"
)

// A Jupyter notebook is JSON: cells with Markdown or code, and what the code printed.
// It is only shown. Nothing runs, and HTML and SVG output is left out because it could
// hold scripts; notebooks nearly always hold the same as plain text or a picture too.
type notebook struct {
	Cells []struct {
		Type        string                      `json:"cell_type"`
		Source      lines                       `json:"source"`
		Count       *int                        `json:"execution_count"`
		Outputs     []output                    `json:"outputs"`
		Attachments map[string]map[string]lines `json:"attachments"`
	} `json:"cells"`
	Metadata struct {
		Info   struct{ Name string }     `json:"language_info"`
		Kernel struct{ Language string } `json:"kernelspec"`
	} `json:"metadata"`
}

type output struct {
	Type      string           `json:"output_type"`
	Text      lines            `json:"text"`
	Data      map[string]lines `json:"data"`
	Name      string           `json:"ename"`
	Value     string           `json:"evalue"`
	Traceback []string         `json:"traceback"`
}

// lines is text that a notebook stores whole or as a list of lines. Anything else,
// such as the data of an interactive chart, counts as empty.
type lines string

func (l *lines) UnmarshalJSON(b []byte) error {
	var one string
	var many []string
	if json.Unmarshal(b, &one) == nil {
		*l = lines(one)
	} else if json.Unmarshal(b, &many) == nil {
		*l = lines(strings.Join(many, ""))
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
	if err := json.Unmarshal([]byte(src), &nb); err != nil || nb.Cells == nil {
		return `<p class="none">This file cannot be shown as a notebook. The source may have an error.</p>`
	}
	lang := strings.ToLower(nb.Metadata.Info.Name)
	if lang == "" {
		lang = strings.ToLower(nb.Metadata.Kernel.Language)
	}
	if !langName.MatchString(lang) {
		lang = "python"
	}
	ids := &headingIDs{next: map[string]int{}} // one for all cells, so that links between them work
	var b strings.Builder
	for _, c := range nb.Cells {
		text := strings.TrimRight(string(c.Source), "\n")
		if strings.TrimSpace(text) == "" && len(c.Outputs) == 0 {
			continue
		}
		b.WriteString(`<section class="cell">`)
		switch c.Type {
		case "markdown":
			files := map[string]string{}
			for name, data := range c.Attachments {
				files[name] = picture(data)
			}
			b.WriteString(convert(fid, looseHeadings(text), ids, files))
		case "code":
			if c.Count != nil {
				fmt.Fprintf(&b, `<span class="ran">%d</span>`, *c.Count)
			}
			fmt.Fprintf(&b, `<pre><code class="language-%s">%s</code></pre>`, lang, html.EscapeString(text))
			for _, o := range c.Outputs {
				b.WriteString(o.html(fid, ids))
			}
		default:
			b.WriteString("<pre>" + html.EscapeString(text) + "</pre>")
		}
		b.WriteString("</section>\n")
	}
	if b.Len() == 0 {
		return `<p class="none">This notebook is empty.</p>`
	}
	return b.String()
}

func (o output) html(fid int, ids *headingIDs) string {
	switch o.Type {
	case "stream":
		return printed(string(o.Text), "")
	case "error":
		text := strings.Join(o.Traceback, "\n")
		if text == "" {
			text = o.Name + ": " + o.Value
		}
		return printed(text, " failed")
	}
	if src := picture(o.Data); src != "" {
		return `<div class="out"><img alt="Output of the code above" src="` + src + `"></div>`
	}
	if t := o.Data["text/markdown"]; t != "" {
		return `<div class="out">` + convert(fid, string(t), ids, nil) + `</div>`
	}
	if t := strings.Trim(strings.TrimSpace(string(o.Data["text/latex"])), "$"); t != "" {
		return `<div class="out"><div class="math display">` + html.EscapeString(t) + `</div></div>`
	}
	if t := o.Data["text/plain"]; t != "" {
		return printed(string(t), "")
	}
	if len(o.Data) > 0 {
		return `<p class="none">This kind of output is not shown here.</p>`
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
