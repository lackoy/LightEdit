// The window of lcat: shows files and changes nothing.
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightSpecialChars } from "@codemirror/view";
import { syntaxHighlighting, foldGutter, ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { selectAll } from "@codemirror/commands";
import { search, searchKeymap, openSearchPanel, highlightSelectionMatches } from "@codemirror/search";
import { highlightTree } from "@lezer/highlight";
import { StyleModule } from "style-mod";
import { LANGS, byId, forName } from "./langs.js";
import { indentColors } from "./indent.js";
import { iconFor } from "./icons.js";
import { el, call, style, theme, phrases, renderMath } from "./look.js";

const files = []; // { fid, name, dir, text, lang, raw }
let file = null, code = null, page = null, marks = []; // marks: { name, deep, top(), go(), row }

document.body.className = "view";
const bar = el("header"), name = el("h1"), facts = el("span", "facts"), raw = el("button", "", "원문"), edit = el("button", "", "편집");
const side = el("nav"), main = el("main");
bar.id = "bar"; side.id = "outline"; main.id = "sheet"; side.setAttribute("aria-label", "목차");
raw.title = "Markdown 원문 보기 (M)"; edit.title = "편집기로 열기 (E)";
bar.append(name, facts, el("div", "grip"), raw, edit);
const work = el("div"); work.id = "work"; work.append(side, main);
document.body.replaceChildren(bar, work);
StyleModule.mount(document, style.module);

const scroller = () => code ? code.scrollDOM : page;
const bytes = n => n < 1000 ? `${n}B` : n < 1e6 ? `${(n / 1000).toFixed(1)}KB` : `${(n / 1e6).toFixed(1)}MB`;

async function show(f) {
  file = f;
  code?.destroy(); code = null; page = null; marks = [];
  const markdown = f.lang?.id === "markdown";
  document.title = name.textContent = f.name; name.title = f.dir + "/" + f.name;
  raw.hidden = !markdown; raw.setAttribute("aria-pressed", String(!!f.raw)); edit.hidden = !!f.err;
  facts.textContent = f.err ? "" : [f.lang.name, `${f.text.replace(/\n$/, "").split("\n").length.toLocaleString()}줄`, bytes(new Blob([f.text]).size)].join(", ");
  if (f.err) { page = el("p", "problem", f.err); main.replaceChildren(page); }
  else if (markdown && !f.raw) await showPage(f);
  else showCode(f);
  if (file !== f) return;
  drawSide();
  scroller().addEventListener("scroll", markHere, { passive: true });
  markHere();
}

function showCode(f) {
  const support = f.lang.make ? f.lang.make() : [];
  main.replaceChildren();
  code = new EditorView({ parent: main, state: EditorState.create({ doc: f.text, extensions: [
    EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: "0", "aria-label": f.name }),
    lineNumbers(), foldGutter(), highlightSpecialChars(), indentColors, EditorView.lineWrapping, highlightSelectionMatches(), search({ top: true }), phrases,
    keymap.of([{ key: "Mod-a", run: selectAll }, ...searchKeymap]), support, syntaxHighlighting(style), theme, EditorState.tabSize.of(4),
  ] }) });
  code.focus();
  const v = code;
  marks = parts(v.state, f.lang).map(m => ({ ...m,
    top: () => v.lineBlockAt(m.from).top,
    go: () => v.dispatch({ effects: EditorView.scrollIntoView(m.from, { y: "start", yMargin: 12 }) }) }));
}
async function showPage(f) {
  const { html } = await call("render", { fid: f.fid, text: f.text });
  if (file !== f) return;
  page = el("article", "md"); page.tabIndex = 0; page.setAttribute("aria-label", f.name);
  page.innerHTML = html; // goldmark output with raw HTML and script URLs removed; the CSP blocks inline script as well
  renderMath(page);
  page.querySelectorAll("pre > code[class*=language-]").forEach(paint);
  const remote = [...page.querySelectorAll("img[data-src]")];
  if (remote.length) {
    const b = el("button", "remote", `외부 이미지 ${remote.length}개 불러오기`);
    b.addEventListener("click", () => { remote.forEach(i => { i.src = i.dataset.src; }); b.remove(); });
    page.prepend(b);
  }
  page.addEventListener("click", follow);
  page.addEventListener("auxclick", e => { if (e.target.closest("a")) e.preventDefault(); });
  main.replaceChildren(page);
  page.focus();
  const heads = [...page.querySelectorAll("h1, h2, h3")], least = Math.min(...heads.map(h => +h.tagName[1]));
  marks = heads.filter(h => h.textContent.trim()).map(h => ({ name: h.textContent, deep: h.tagName[1] - least, top: () => h.offsetTop - page.offsetTop, go: () => { page.scrollTop = h.offsetTop - page.offsetTop - 12; } }));
}
// Colours a code block in a Markdown page.
function paint(box) {
  const want = box.className.match(/language-(\S+)/)[1].toLowerCase(), src = box.textContent;
  const lang = LANGS.find(l => l.id === want || l.ext.includes(want)), made = lang?.make?.();
  if (!made || src.length > 200000) return;
  const out = document.createDocumentFragment();
  let at = 0;
  highlightTree((made.language || made).parser.parse(src), style, (from, to, cls) => {
    if (from > at) out.append(src.slice(at, from));
    out.append(el("span", cls, src.slice(from, to)));
    at = to;
  });
  out.append(src.slice(at));
  box.replaceChildren(out);
}
function follow(e) {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") || "";
  if (href.startsWith("#")) { let id = href.slice(1); try { id = decodeURIComponent(id); } catch {} document.getElementById("md-" + id)?.scrollIntoView(); }
  else if (/^(https?|mailto):/i.test(href)) call("browse", { url: href });
}

// ---------- outline ----------
const PART = /^(Function|Class|Method|Interface|Enum|Struct|Trait|Impl|Type|TypeAlias|Record|Union|Namespace)(Declaration|Definition|Decl|Item|Specifier|Spec)$/;
const NAME = /^(VariableDefinition|TypeDefinition|PropertyDefinition|PrivatePropertyDefinition|DefName|VariableName|FieldName|TypeName|Definition|BoundIdentifier|TypeIdentifier|Name|FunctionDeclarator|FieldIdentifier|Identifier|ScopedIdentifier|QualifiedIdentifier)$/;
const INNER = /^(FunctionDeclarator|PointerDeclarator|ReferenceDeclarator)$/;
function nameOf(node) {
  for (let c = node.firstChild; c; c = c.nextSibling) {
    if (INNER.test(c.name)) return nameOf(c);
    if (NAME.test(c.name) && !(c.nextSibling && INNER.test(c.nextSibling.name))) return c;
  }
  return null;
}
function parts(state, lang) {
  const out = [], tree = ensureSyntaxTree(state, state.doc.length, 300) || syntaxTree(state);
  const add = (n, from, deep) => { if (n) out.push({ name: state.sliceDoc(n.from, n.to), from, deep }); };
  if (lang.id === "json") {
    for (let p = tree.topNode.firstChild?.firstChild; p; p = p.nextSibling) if (p.name === "Property") { const n = p.getChild("PropertyName"); if (n) out.push({ name: state.sliceDoc(n.from + 1, n.to - 1), from: p.from, deep: 0 }); }
    return out;
  }
  if (lang.id === "markdown") {
    tree.iterate({ enter: n => { const m = /^(?:ATX|Setext)Heading([1-3])$/.exec(n.name); if (m) out.push({ name: state.doc.lineAt(n.from).text.replace(/^#+\s*|\s*#*\s*$/g, ""), from: n.from, deep: m[1] - 1 }); } });
    const least = Math.min(...out.map(m => m.deep));
    return out.map(m => ({ ...m, deep: m.deep - least }));
  }
  let deep = 0;
  const isPart = n => PART.test(n.name)
    && n.name !== "TypeDecl" // Go: the names are inside
    && !(/Specifier$/.test(n.name) && !n.node.getChild("FieldDeclarationList") && !n.node.getChild("EnumeratorList")); // C: only a use of the type
  tree.iterate({
    enter: n => {
      if (!isPart(n)) return;
      add(nameOf(n.node), n.from, deep);
      if (/^Function|^Method/.test(n.name)) return false; // not what is inside a function
      deep++;
    },
    leave: n => { if (!/^Function|^Method/.test(n.name) && isPart(n)) deep--; },
  });
  return out;
}
function drawSide() {
  side.replaceChildren();
  if (files.length > 1) {
    const box = el("div", "files");
    for (const f of files) {
      const b = el("button"); b.title = f.dir ? f.dir + "/" + f.name : f.name;
      b.append(iconFor(f.name, false), el("span", "", f.name));
      if (f === file) b.setAttribute("aria-current", "true");
      b.addEventListener("click", () => show(f));
      box.append(b);
    }
    side.append(box);
  }
  if (marks.length > 1) for (const m of marks) {
    m.row = el("button", "mark", m.name); m.row.title = m.name;
    m.row.style.setProperty("--deep", m.deep);
    m.row.addEventListener("click", () => { m.go(); (code || page).focus(); });
    side.append(m.row);
  }
  side.hidden = !side.childElementCount;
}
let here = null;
function markHere() {
  const s = scroller(), y = s.scrollTop + 40, end = s.scrollTop > 0 && s.scrollTop + s.clientHeight >= s.scrollHeight - 2;
  let now = null;
  for (const m of marks) if (m.row && m.top() <= y) now = m; else break;
  if (end && marks.length && !code) now = marks.at(-1);
  if (now === here) return;
  here?.row?.removeAttribute("aria-current");
  here = now;
  if (now) { now.row.setAttribute("aria-current", "true"); now.row.scrollIntoView({ block: "nearest" }); }
}

// ---------- keys and commands ----------
let size = 15;
try { size = Number(localStorage.getItem("viewSize")) || 15; } catch {}
function zoom(to) {
  size = Math.min(32, Math.max(10, to));
  document.documentElement.style.setProperty("--size", size + "px");
  try { localStorage.setItem("viewSize", size); } catch {}
  code?.requestMeasure();
}
const toggleRaw = async () => { if (file?.lang?.id === "markdown") { file.raw = !file.raw; await show(file); } };
const step = by => { if (files.length > 1) show(files[(files.indexOf(file) + by + files.length) % files.length]); };
const commands = {
  close: () => call("quit"), quit: () => call("quit"),
  edit: () => { if (file && !file.err) call("edit", { fid: file.fid }); },
  find: async () => { if (!code) await toggleRaw(); if (code) openSearchPanel(code); }, // a page has no search of its own
  raw: toggleRaw, next: () => step(1), prev: () => step(-1),
  bigger: () => zoom(size + 1), smaller: () => zoom(size - 1), actual: () => zoom(15),
};
function opened(list) {
  const first = files.length;
  for (const f of list || []) {
    if (f.top) { files.push({ name: f.top.name, err: "폴더입니다. ledit로 여세요." }); continue; }
    const err = f.err || (f.new && "파일이 없습니다.");
    files.push(err ? { name: f.name || "열지 못한 파일", err } : { ...f, lang: f.lang ? byId(f.lang) : forName(f.name) });
  }
  if (files[first]) show(files[first]);
}
window.LE = { run: name => commands[name]?.(), opened };
raw.addEventListener("click", toggleRaw); edit.addEventListener("click", commands.edit);
bar.addEventListener("mousedown", e => { if (e.button === 0 && !e.target.closest("button")) { e.preventDefault(); call("grab"); } });
for (const ev of ["dragover", "drop"]) addEventListener(ev, e => e.preventDefault());
addEventListener("keydown", e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !file || e.target.closest("input")) return;
  const s = scroller(), far = s.clientHeight * 0.9, onButton = e.target.closest("button") && /^( |Enter)$/.test(e.key);
  if (onButton) return;
  // By the place of the key, so that it also works while Korean is on.
  const by = { ArrowDown: 60, KeyJ: 60, ArrowUp: -60, KeyK: -60, PageDown: far, PageUp: -far, Space: e.shiftKey ? -far : far, Home: -1e9, End: 1e9 }[e.code];
  if (by) s.scrollTop += by;
  else if (e.code === "Escape" || e.code === "KeyQ") commands.close();
  else if (e.code === "KeyE") commands.edit();
  else if (e.code === "KeyM") toggleRaw();
  else if (e.code === "ArrowRight") step(1);
  else if (e.code === "ArrowLeft") step(-1);
  else return;
  e.preventDefault();
});
zoom(size);
call("theme", {});
call("ready").then(opened);
