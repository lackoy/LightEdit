// Colours each step of indentation, so that lines on the same level are easy to follow.
import { EditorView, ViewPlugin, Decoration } from "@codemirror/view";
import { RangeSetBuilder, countColumn } from "@codemirror/state";

const DEEPEST = 12; // more steps than this keep the look of the last one
const lines = Array.from({ length: DEEPEST }, (_, i) => Decoration.line({ class: `ind ind-${i + 1}` }));

// How wide one step is in this file: a tab, or the most common step between lines.
export function stepOf(state) {
  const seen = {};
  let last = 0, tabs = 0, spaces = 0, n = 0;
  for (const it = state.doc.iterLines(1, Math.min(state.doc.lines, 400) + 1); !it.next().done && n < 400; n++) {
    const lead = /^[ \t]*/.exec(it.value.slice(0, 200))[0], next = it.value[lead.length];
    if (!next || next === "*" && lead.length % 2) continue; // blank, or inside a block comment
    if (lead[0] === "\t") { tabs++; continue; }
    if (lead.length > 1) spaces++;
    const by = lead.length - last;
    if (by >= 2 && by <= 8) seen[by] = (seen[by] || 0) + 1;
    last = lead.length;
  }
  if (tabs >= spaces) return state.tabSize;
  return Number(Object.entries(seen).sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0]) || 2;
}

export const indentColors = ViewPlugin.fromClass(class {
  constructor(view) { this.step = stepOf(view.state); this.draw(view); }
  update(u) {
    if (u.docChanged) this.step = stepOf(u.state);
    if (u.docChanged || u.viewportChanged) this.draw(u.view);
  }
  draw({ state, visibleRanges }) {
    const { doc, tabSize } = state, out = new RangeSetBuilder();
    // null for a blank line
    const deep = n => { const t = doc.line(n).text, lead = /^[ \t]*/.exec(t)[0]; return !t.trim() ? null : Math.floor(countColumn(lead, tabSize) / this.step); };
    const near = (n, by) => { for (let i = n + by, left = 30; left-- && i >= 1 && i <= doc.lines; i += by) { const d = deep(i); if (d != null) return d; } return 0; };
    let done = 0;
    for (const { from, to } of visibleRanges) for (let n = Math.max(done + 1, doc.lineAt(from).number); n <= doc.lines; n++) {
      const line = doc.line(n);
      if (line.from > to) break;
      done = n;
      const d = Math.min(DEEPEST, deep(n) ?? Math.min(near(n, -1), near(n, 1))); // a blank line does not break the colours
      if (d) out.add(line.from, line.from, lines[d - 1]);
    }
    this.marks = out.finish();
  }
}, {
  decorations: p => p.marks,
  provide: p => EditorView.contentAttributes.of(v => ({ class: `step-${v.plugin(p)?.step || 2}` })),
});
