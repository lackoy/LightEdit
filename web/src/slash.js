// Slash commands, table editing with Tab, and math syntax for Markdown.
import { snippet, pickedCompletion } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { tags } from "@lezer/highlight";

// ---------- matching Korean while a syllable is still being typed ----------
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
const today = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
// block: starts on its own line. gap: also needs an empty line above and below.
const COMMANDS = [
  { label: "제목 1", keys: "제목1 h1 heading1", detail: "#", block: true, text: "# " },
  { label: "제목 2", keys: "제목2 h2 heading2", detail: "##", block: true, text: "## " },
  { label: "제목 3", keys: "제목3 h3 heading3", detail: "###", block: true, text: "### " },
  { label: "목록", keys: "목록 list ul bullet", detail: "-", block: true, text: "- " },
  { label: "번호 목록", keys: "번호목록 number ol", detail: "1.", block: true, text: "1. " },
  { label: "체크리스트", keys: "체크리스트 할일 todo check task", detail: "- [ ]", block: true, text: "- [ ] " },
  { label: "인용", keys: "인용 quote", detail: ">", block: true, text: "> " },
  { label: "구분선", keys: "구분선 hr divider line", detail: "---", block: true, gap: true, text: "---\n" },
  { label: "표", keys: "표 table", table: true, block: true, gap: true },
  { label: "코드 블록", keys: "코드블록 code", detail: "```", block: true, snip: "```\n${}\n```", code: true },
  { label: "링크", keys: "링크 link url", detail: "[글자](주소)", snip: "[${글자}](${주소})${}" },
  { label: "이미지", keys: "이미지 그림 사진 image img picture", detail: "![설명](경로)", snip: "![${설명}](${경로})${}" },
  { label: "오늘 날짜", keys: "오늘날짜 날짜 today date", date: true },
  { label: "수식 블록", keys: "수식블록 math latex tex equation", detail: "$$", block: true, gap: true, snip: "$$\n${수식}\n$$\n${}" },
  { label: "문장 속 수식", keys: "문장속수식 수식 inline math latex tex", detail: "$수식$", snip: "$" + "${수식}" + "$" + "${}" },
].map(c => ({ ...c, find: c.keys.split(" ").map(letters) }));

const VERBATIM = /^(FencedCode|CodeBlock|InlineCode|InlineMath|BlockMath|HTMLBlock|HTMLTag|URL|LinkReference)$/;
export function inside(state, pos, names) {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n; n = n.parent) if (names.test(n.name)) return n;
  return null;
}

function tableText(cols, rows) {
  const row = f => "| " + Array.from({ length: cols }, (_, i) => f(i)).join(" | ") + " |";
  return [row(i => `제목 ${i + 1}`), row(() => "-----"), ...Array.from({ length: rows }, () => row(() => "     "))].join("\n");
}

function applyCommand(cmd, size, lang) {
  return (view, completion, from, to) => {
    const { doc } = view.state, line = doc.lineAt(from), before = doc.sliceString(line.from, from);
    let lead = "", tail = "", start = from;
    if (cmd.block) {
      if (before.trim()) { start = line.from + before.trimEnd().length; lead = cmd.gap ? "\n\n" : "\n"; }
      else if (cmd.gap && line.number > 1 && doc.line(line.number - 1).text.trim()) lead = "\n";
      const rest = doc.sliceString(to, line.to);
      if (cmd.gap && (rest.trim() || (line.number < doc.lines && doc.line(line.number + 1).text.trim()))) tail = rest.trim() ? "\n\n" : "\n";
    }
    const picked = pickedCompletion.of(completion);
    if (cmd.snip) {
      const body = lang ? cmd.snip.replace("```", "```" + lang) : cmd.snip;
      // Leading breaks go in first, because the snippet itself copies the indentation of its line.
      if (lead) { view.dispatch({ changes: { from: start, to, insert: lead }, userEvent: "input.complete" }); start += lead.length; to = start; }
      snippet(body + tail)(view, completion, start, to);
      return;
    }
    const body = cmd.table ? tableText(size.cols, size.rows) : cmd.date ? today() : cmd.text;
    const at = start + lead.length;
    view.dispatch({
      changes: { from: start, to, insert: lead + body + tail },
      selection: cmd.table ? { anchor: at + 2, head: at + 2 + "제목 1".length } : { anchor: at + body.length },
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
  const word = letters(m[1]), arg = (m[2] || "").trim().toLowerCase(), options = [];
  const add = (cmd, label, detail, apply) => options.push({ label, detail, apply, slash: true, boost: -options.length });
  for (const cmd of COMMANDS) {
    if (cmd.table) {
      const name = letters(size ? size[1] : m[1]);
      if (!cmd.find.some(k => k.startsWith(name)) || (arg && !/^\d+(x\d*)?$/.test(arg))) continue;
      const cols = Math.min(20, Math.max(1, +size?.[2] || 3)), rows = Math.min(100, Math.max(1, +size?.[3] || 2));
      add(cmd, "표", `${cols}칸 × ${rows}줄`, applyCommand(cmd, { cols, rows }));
      continue;
    }
    if (!cmd.find.some(k => k.startsWith(word))) continue;
    if (cmd.code) {
      if (!arg) add(cmd, cmd.label, cmd.detail, applyCommand(cmd));
      if (word.length > 1) for (const l of langs) if (!arg || l.id.startsWith(arg) || l.ext.includes(arg)) add(cmd, `${l.name} 코드`, "```" + l.id, applyCommand(cmd, null, l.id));
    } else if (m[2] == null) add(cmd, cmd.label, cmd.date ? today() : cmd.detail, applyCommand(cmd));
  }
  return options.length ? { from: ctx.pos - m[0].trimStart().length, filter: false, options } : null;
};

// ---------- tables: Tab moves between cells ----------
function cellsOf(line) {
  const bars = [], re = /\\.|\|/g;
  for (let m; m = re.exec(line.text);) if (m[0] === "|") bars.push(m.index);
  const first = line.text.search(/\S/);
  if (bars[0] !== first) bars.unshift(first - 1);
  if (line.text.slice(bars.at(-1) + 1).trim()) bars.push(line.text.length);
  return bars.slice(0, -1).map((b, i) => {
    const raw = line.text.slice(b + 1, bars[i + 1]), body = raw.trim(), at = line.from + b + 1;
    const from = body ? at + raw.indexOf(body) : at + Math.min(1, raw.length);
    return { start: at, end: at + raw.length, from, to: from + body.length };
  });
}
export const tableMove = dir => view => {
  const { state } = view, sel = state.selection.main;
  if (state.selection.ranges.length > 1) return false;
  const table = inside(state, sel.head, /^Table$/);
  if (!table) return false;
  const top = state.doc.lineAt(table.from).number, bottom = state.doc.lineAt(table.to).number, cells = [];
  let cols = 0;
  for (let n = top; n <= bottom; n++) {
    if (n === top + 1) continue; // the --- row
    const row = cellsOf(state.doc.line(n));
    if (n === top) cols = row.length;
    cells.push(...row);
  }
  let i = cells.findIndex(c => sel.head <= c.end);
  if (i < 0) i = cells.length - 1;
  const next = cells[i + dir];
  if (next) view.dispatch({ selection: { anchor: next.from, head: next.to }, scrollIntoView: true, userEvent: "select" });
  else if (dir > 0) {
    const end = state.doc.line(bottom).to, indent = /^\s*/.exec(state.doc.line(bottom).text)[0];
    view.dispatch({ changes: { from: end, insert: "\n" + indent + "|" + "       |".repeat(cols) }, selection: { anchor: end + indent.length + 3 }, scrollIntoView: true, userEvent: "input" });
  }
  return true;
};

// ---------- math in the editor, by the same rules as the preview (math.go) ----------
export const mathSyntax = {
  defineNodes: [{ name: "InlineMath", style: tags.special(tags.string) }, { name: "BlockMath", block: true, style: { "BlockMath/...": tags.special(tags.string) } }],
  parseInline: [{ name: "InlineMath", before: "Escape", parse(cx, next, pos) {
    if (next !== 36) return -1;
    const rest = cx.slice(pos, cx.end), m = /^\$\$(?:\\[^]|[^\\$])+\$\$/.exec(rest) || /^\$(?![\s$])(?:\\[^]|[^\\$])*?(?:\\[^]|[^\\$\s])\$(?!\d)/.exec(rest);
    return m ? cx.addElement(cx.elt("InlineMath", pos, pos + m[0].length)) : -1;
  } }],
  parseBlock: [{ name: "BlockMath", before: "FencedCode", endLeaf: (cx, line) => /^\$\$\s*$/.test(line.text.slice(line.pos)), parse(cx, line) {
    if (!/^\$\$\s*$/.test(line.text.slice(line.pos))) return false;
    const from = cx.lineStart + line.pos;
    while (cx.nextLine()) if (/^\s*\$\$\s*$/.test(line.text)) { cx.nextLine(); break; }
    cx.addElement(cx.elt("BlockMath", from, cx.prevLineEnd()));
    return true;
  } }],
};
