// Slash commands, table editing with Tab, and math syntax for Markdown.
import { snippet, pickedCompletion } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";

// ---------- Korean command names also work; this matches them while a syllable is still being typed ----------
const LEAD = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ".split("");
const TAIL = ",ㄱ,ㄲ,ㄱㅅ,ㄴ,ㄴㅈ,ㄴㅎ,ㄷ,ㄹ,ㄹㄱ,ㄹㅁ,ㄹㅂ,ㄹㅅ,ㄹㅌ,ㄹㅍ,ㄹㅎ,ㅁ,ㅂ,ㅂㅅ,ㅅ,ㅆ,ㅇ,ㅈ,ㅊ,ㅋ,ㅌ,ㅍ,ㅎ".split(",");
const VOWEL = "ㅏ,ㅐ,ㅑ,ㅒ,ㅓ,ㅔ,ㅕ,ㅖ,ㅗ,ㅗㅏ,ㅗㅐ,ㅗㅣ,ㅛ,ㅜ,ㅜㅓ,ㅜㅔ,ㅜㅣ,ㅠ,ㅡ,ㅡㅣ,ㅣ".split(",");
function letters(s) {
  let out = "";
  for (const c of s.normalize("NFC").toLowerCase()) {
    const n = c.charCodeAt(0) - 0xac00;
    out += n >= 0 && n < 11172 ? LEAD[Math.floor(n / 588)] + VOWEL[Math.floor(n % 588 / 28)] + TAIL[n % 28] : c;
  }
  return out;
}

// ---------- commands ----------
const HEAD = "Heading ";
const today = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// block: starts on its own line. gap: also needs an empty line above and below.
const COMMANDS = [
  { label: "Heading 1", keys: "제목1 h1 heading1", detail: "#", block: true, text: "# " },
  { label: "Heading 2", keys: "제목2 h2 heading2", detail: "##", block: true, text: "## " },
  { label: "Heading 3", keys: "제목3 h3 heading3", detail: "###", block: true, text: "### " },
  { label: "List", keys: "목록 list ul bulleted", detail: "-", block: true, list: true, text: "- " },
  { label: "Numbered List", keys: "번호목록 numbered ol", detail: "1.", block: true, list: true, text: "1. " },
  { label: "Checklist", keys: "체크리스트 할일 todo checklist task", detail: "- [ ]", block: true, list: true, text: "- [ ] " },
  { label: "Quote", keys: "인용 quote blockquote", detail: ">", block: true, text: "> " },
  { label: "Divider", keys: "구분선 hr divider line", detail: "---", block: true, gap: true, text: "---\n" },
  { label: "Table", keys: "표 table", table: true, block: true, gap: true },
  { label: "Code Block", keys: "코드블록 codeblock", detail: "```", block: true, snip: "```\n${}\n```", code: true },
  { label: "Link", keys: "링크 link url", detail: "[text](address)", snip: "[${text}](${address})${}" },
  { label: "Image", keys: "이미지 그림 사진 image img picture", detail: "![description](path)", snip: "![${description}](${path})${}" },
  { label: "Today’s Date", keys: "오늘날짜 날짜 today date", date: true },
  { label: "Math Block", keys: "수식블록 mathblock latex tex equation", detail: "$$", block: true, gap: true, snip: "$$\n${formula}\n$$\n${}" },
  { label: "Inline Math", keys: "문장속수식 수식 inlinemath math latex tex", detail: "$formula$", snip: "$" + "${formula}" + "$" + "${}" },
].map(c => ({ ...c, find: c.keys.split(" ").map(letters) }));

const VERBATIM = /^(FencedCode|CodeBlock|InlineCode|InlineMath|BlockMath|HTMLBlock|HTMLTag|URL|LinkReference)$/;
export function inside(state, pos, names) {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) if (names.test(n.name)) return n;
  return null;
}

function tableText(cols, rows) {
  const row = f => "| " + Array.from({ length: cols }, (_, i) => f(i)).join(" | ") + " |";
  return [row(i => HEAD + (i + 1)), row(() => "-----"), ...Array.from({ length: rows }, () => row(() => "     "))].join("\n");
}

// List and quote marks at the start of a line, such as "> - ".
const MARKS = /^(?:\s*(?:>|(?:[-*+]|\d+[.)])(?=\s)(?:\s+\[[ xX]\](?=\s))?))*\s*/;
const marksOf = text => MARKS.exec(text)[0];
// What the next line needs to stay in the same list item or quote.
const carry = marks => marks.replace(/[^>\s]/g, " ");
const blank = text => !text.slice(marksOf(text).length).trim();

function applyCommand(cmd, size, lang) {
  return (view, completion, from, to) => {
    const { doc } = view.state, line = doc.lineAt(from), before = doc.sliceString(line.from, from);
    const marks = marksOf(before), indent = carry(marks), next = "\n" + indent;
    let lead = "", tail = "", start = from;
    if (cmd.block) {
      const above = line.number > 1 ? doc.line(line.number - 1).text : "";
      const item = /(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?$/.exec(marks);
      if (before.length > marks.length) { start = line.from + before.trimEnd().length; lead = cmd.gap ? next + next : next; }
      else if (cmd.list && item) start = line.from + item.index; // turns the item into the new kind
      else if (cmd.gap && marks === indent && above.trim() && !blank(above)) lead = next;
      const rest = doc.sliceString(to, line.to).trim();
      if (cmd.gap && rest) tail = next + next;
      else if (cmd.gap && line.number < doc.lines && !blank(doc.line(line.number + 1).text)) tail = next;
    }
    const picked = pickedCompletion.of(completion);
    if (cmd.snip) {
      let body = (lang ? cmd.snip.replace("```", "```" + lang) : cmd.snip) + tail.replaceAll(next, "\n");
      if (lead) { view.dispatch({ changes: { from: start, to, insert: lead }, userEvent: "input.complete" }); start += lead.length; to = start; }
      // The snippet repeats the leading spaces of its line by itself, so add only the rest.
      const own = /^\s*/.exec(view.state.doc.lineAt(start).text)[0].length;
      body = body.replaceAll("\n", "\n" + indent.slice(Math.min(own, indent.length)));
      snippet(body)(view, completion, start, to);
      return;
    }
    const body = (cmd.table ? tableText(size.cols, size.rows) : cmd.date ? today() : cmd.text).replaceAll("\n", next);
    const at = start + lead.length;
    view.dispatch({
      changes: { from: start, to, insert: lead + body + tail },
      selection: cmd.table ? { anchor: at + 2, head: at + 2 + (HEAD + 1).length } : { anchor: at + body.length },
      annotations: picked, userEvent: "input.complete", scrollIntoView: true,
    });
  };
}

export const slashSource = langs => ctx => {
  const line = ctx.state.doc.lineAt(ctx.pos), text = line.text.slice(0, ctx.pos - line.from);
  const fence = /^\s*(?:`{3,}|~{3,})(\w+)$/.exec(text);
  if (fence) {
    const node = inside(ctx.state, ctx.pos, /^FencedCode$/);
    if (node && ctx.state.doc.lineAt(node.from).number !== line.number) return null;
    return { from: ctx.pos - fence[1].length, validFor: /^\w*$/, options: langs.map(l => ({ label: l.id, detail: l.name })) };
  }
  const m = /(?:^|\s)\/([^\s/]*)( [\w#+]*)?$/.exec(text);
  if (!m || (m[2] != null && !m[1]) || inside(ctx.state, ctx.pos, VERBATIM)) return null;
  const size = /^(\D+?)(\d+)?(?:[x×](\d*))?$/i.exec(m[1] + (m[2] || "").trim());
  const slashAt = text.length - m[0].trimStart().length, midline = slashAt > marksOf(text.slice(0, slashAt)).length;
  const word = letters(m[1]), arg = (m[2] || "").trim().toLowerCase(), options = [];
  const add = (cmd, label, detail, apply) => options.push({ label, detail, apply, slash: true, midline, boost: -options.length });
  for (const cmd of COMMANDS) {
    if (cmd.table) {
      const name = letters(size ? size[1] : m[1]);
      if (!cmd.find.some(k => k.startsWith(name)) || (arg && !/^\d+(x\d*)?$/.test(arg))) continue;
      const cols = Math.min(20, Math.max(1, +size?.[2] || 3)), rows = Math.min(100, Math.max(1, +size?.[3] || 2));
      add(cmd, cmd.label, `${cols} × ${rows}`, applyCommand(cmd, { cols, rows }));
      continue;
    }
    if (!cmd.find.some(k => k.startsWith(word))) continue;
    if (cmd.code) {
      if (!arg) add(cmd, cmd.label, cmd.detail, applyCommand(cmd));
      if (word.length > 1) for (const l of langs) if (!arg || l.id.startsWith(arg) || l.ext.includes(arg)) add(cmd, `${l.name} Code`, "```" + l.id, applyCommand(cmd, null, l.id));
    } else if (m[2] == null) add(cmd, cmd.label, cmd.date ? today() : cmd.detail, applyCommand(cmd));
  }
  return options.length ? { from: ctx.pos - m[0].trimStart().length, filter: false, options } : null;
};

// ---------- tables: Tab moves between cells ----------
function cellsOf(state, row) { // a TableHeader or TableRow node; it starts after list and quote marks
  const text = state.doc.sliceString(row.from, state.doc.lineAt(row.from).to), bars = [], re = /\\.|\|/g;
  for (let m; m = re.exec(text);) if (m[0] === "|") bars.push(m.index);
  const first = text.search(/\S/);
  if (bars[0] !== first) bars.unshift(first - 1);
  if (text.slice(bars.at(-1) + 1).trim()) bars.push(text.length);
  return bars.slice(0, -1).map((b, i) => {
    const raw = text.slice(b + 1, bars[i + 1]), body = raw.trim(), at = row.from + b + 1;
    const from = body ? at + raw.indexOf(body) : at + Math.min(1, raw.length);
    return { end: at + raw.length, from, to: from + body.length };
  });
}
export const tableMove = dir => view => {
  const { state } = view, sel = state.selection.main;
  if (state.selection.ranges.length > 1) return false;
  const table = inside(state, sel.head, /^Table$/);
  if (!table) return false;
  const rows = [table.getChild("TableHeader"), ...table.getChildren("TableRow")].filter(Boolean);
  if (!rows.length) return false;
  const cells = rows.flatMap(r => cellsOf(state, r)), cols = cellsOf(state, rows[0]).length;
  const here = state.doc.lineAt(sel.head).number, onRule = here === state.doc.lineAt(rows[0].from).number + 1;
  let i = cells.findIndex(c => sel.head <= c.end);
  if (i < 0) i = onRule ? cells.length : cells.length - 1;
  const next = cells[onRule && dir > 0 ? i : i + dir]; // from the --- row, the first cell below it
  if (next) view.dispatch({ selection: { anchor: next.from, head: next.to }, scrollIntoView: true, userEvent: "select" });
  else if (dir > 0) {
    const last = state.doc.lineAt(table.to), row = rows.at(-1), rowLine = state.doc.lineAt(row.from);
    const lead = carry(state.doc.sliceString(rowLine.from, row.from));
    view.dispatch({ changes: { from: last.to, insert: "\n" + lead + "|" + "       |".repeat(cols) }, selection: { anchor: last.to + lead.length + 3 }, scrollIntoView: true, userEvent: "input" });
  }
  return true;
};

// ---------- math in the editor, by the same rules as the preview (math.go) ----------
export const mathSyntax = {
  defineNodes: [{ name: "InlineMath", style: tags.special(tags.string) }, { name: "BlockMath", block: true, style: { "BlockMath/...": tags.special(tags.string) } }],
  parseInline: [{ name: "InlineMath", before: "Escape", parse(cx, next, pos) {
    if (next !== 36) return -1;
    const rest = cx.slice(pos, Math.min(cx.end, pos + 2000)), // many single $ in a long line must stay fast
      m = /^\$\$(?:\\[^\n]|[^\\$\n])+\$\$/.exec(rest) || /^\$(?![\s$])(?:\\[^\n]|[^\\$\n])*?(?:\\[^\n]|[^\\$\s])\$(?!\d)/.exec(rest);
    return m ? cx.addElement(cx.elt("InlineMath", pos, pos + m[0].length)) : -1;
  } }],
  parseBlock: [{ name: "BlockMath", before: "FencedCode", endLeaf: (cx, line) => /^\$\$\s*$/.test(line.text.slice(line.pos)), parse(cx, line) {
    if (!/^\$\$\s*$/.test(line.text.slice(line.pos))) return false;
    const from = cx.lineStart + line.pos;
    const marks = [];
    let end = from + 2;
    // A list item or quote that ends also ends the math, as in the preview.
    while (cx.nextLine() && line.depth >= cx.stack.length) {
      marks.push(...line.markers);
      end = cx.lineStart + line.text.length;
      if (/^\s*\$\$\s*$/.test(line.text.slice(line.pos))) { cx.nextLine(); break; }
    }
    cx.addElement(cx.elt("BlockMath", from, end, marks));
    return true;
  } }],
};
