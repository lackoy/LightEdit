// The window of lcat: shows files and changes nothing.
import { EditorState, Compartment } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, highlightSpecialChars } from "@codemirror/view";
import { syntaxHighlighting, foldGutter, forceParsing, syntaxTree } from "@codemirror/language";
import { selectAll } from "@codemirror/commands";
import { search, searchKeymap, openSearchPanel, highlightSelectionMatches } from "@codemirror/search";
import { StyleModule } from "style-mod";
import { byId, forName, tooLong } from "./langs.js";
import { canFormat, format } from "./format.js";
import { readNotebook } from "./notebook.js";
import { outline } from "./outline.js";
import { indentColors } from "./indent.js";
import { iconFor } from "./icons.js";
import { paintAll } from "./paint.js";
import { el, call, count, style, theme, phrases, renderMath, remoteImages } from "./look.js";

const files = []; // { fid, name, dir, text, lang, raw, json (the file, when text is a notebook as Markdown) }
let file = null, code = null, page = null, marks = []; // marks: { name, deep, top(), go(), row }
let here = null, chosen = null; // the marked entry; the one clicked stays marked until the user scrolls
const ROWS = 600; // more entries than this are not drawn

document.body.className = "view";
const bar = el("header"), name = el("h1"), facts = el("span", "facts"), raw = el("button", "", "Source"), order = el("button", "", "Format"), edit = el("button", "", "Edit");
const side = el("nav"), main = el("main");
bar.id = "bar"; side.id = "outline"; main.id = "sheet"; side.setAttribute("aria-label", "Outline");
raw.title = "Show the Source (M)"; order.title = "Show the Code in Order, without Changing the File (F)"; edit.title = "Open in the Editor (E)";
bar.append(name, facts, el("div", "grip"), order, raw, edit);
const work = el("div"); work.id = "work"; work.append(side, main);
document.body.replaceChildren(bar, work);
StyleModule.mount(document, style.module);

const scroller = () => code ? code.scrollDOM : page;
const bytes = n => n < 1000 ? `${n}B` : n < 1e6 ? `${(n / 1000).toFixed(1)}KB` : `${(n / 1e6).toFixed(1)}MB`;

let turn = 0; // a newer show() makes the older ones stop
async function show(f) {
  const run = ++turn;
  file = f; chosen = here = null;
  code?.destroy(); code = null; page = null; marks = [];
  const paged = f.lang?.page;
  document.title = name.textContent = f.name; name.title = f.dir ? f.dir + "/" + f.name : f.name;
  raw.hidden = !paged; raw.setAttribute("aria-pressed", String(!!f.raw)); edit.hidden = !!f.err;
  order.hidden = !!f.err || paged && !f.raw || !canFormat(f.lang); order.setAttribute("aria-pressed", String(f.was != null));
  facts.textContent = f.err ? "" : [f.lang.name, count(f.text.replace(/\n$/, "").split("\n").length, "line"), bytes(new Blob([f.json ?? f.text]).size)].join(", ");
  try {
    if (f.err) problem(f.err);
    else if (paged && !f.raw) await showPage(f, run);
    else showCode(f, run);
  } catch (e) {
    if (run === turn) { code?.destroy(); code = null; marks = []; problem("Could not show the file: " + (e?.message || e)); }
  }
  if (run !== turn) return;
  drawSide();
  scroller().addEventListener("scroll", markHere, { passive: true });
  markHere();
}
function problem(text) { page = el("p", "problem", text); main.replaceChildren(page); }

function showCode(f, run) {
  const make = !tooLong(f.lang, f.text) && f.lang.make, support = make ? make() : [];
  main.replaceChildren();
  code = new EditorView({ parent: main, state: EditorState.create({ doc: f.text, extensions: [
    EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: "0", "aria-label": f.name }),
    lineNumbers(), foldGutter(), highlightSpecialChars(), indentColors, EditorView.lineWrapping, highlightSelectionMatches(), search({ top: true }), phrases,
    keymap.of([{ key: "Mod-a", run: selectAll }, ...searchKeymap]), support, syntaxHighlighting(style), theme, EditorState.tabSize.of(4),
    EditorView.updateListener.of(u => { if (u.selectionSet && chosen) { chosen = null; markHere(); } }), // the search went elsewhere
  ] }) });
  code.focus();
  const v = code;
  const fill = () => {
    marks = outline(v.state, f.lang, syntaxTree(v.state)).map(m => ({ ...m,
      top: () => v.lineBlockAt(m.from).top,
      go: () => v.dispatch({ effects: EditorView.scrollIntoView(m.from, { y: "start", yMargin: 0 }) }) }));
  };
  // A large file is read in short pieces, so that the window never stops.
  const end = Date.now() + 30000, read = wait => forceParsing(v, v.state.doc.length, wait);
  const more = () => {
    if (run !== turn) return;
    if (!read(50) && Date.now() < end) { setTimeout(more, 20); return; }
    const y = side.scrollTop, focused = marks.find(m => m.row && m.row === document.activeElement), was = chosen;
    fill();
    const again = old => old && marks.find(m => m.from === old.from);
    chosen = again(was) || null;
    drawSide(); side.scrollTop = y; here = null; markHere();
    again(focused)?.row?.focus({ preventScroll: true });
  };
  if (make && !read(100)) setTimeout(more, 20);
  fill();
}
async function showPage(f, run) {
  const { html } = await call("render", { fid: f.fid, text: f.json ?? f.text, lang: f.lang.go || f.lang.id });
  if (run !== turn) return;
  page = el("article", "md"); page.tabIndex = 0; page.setAttribute("aria-label", f.name);
  page.innerHTML = html; // goldmark output with raw HTML and script URLs removed; the CSP blocks inline script as well
  renderMath(page);
  paintAll(page);
  if (f.lang.id === "notebook" || f.lang.go) facts.textContent = [f.lang.name, count(page.querySelectorAll(".cell").length, "cell"), bytes(new Blob([f.json ?? f.text]).size)].join(", ");
  remoteImages(page, new Set());
  page.addEventListener("click", follow);
  page.addEventListener("auxclick", e => { if (e.target.closest("a")) e.preventDefault(); });
  main.replaceChildren(page);
  page.focus();
  const heads = [...page.querySelectorAll("h1, h2, h3")], least = Math.min(...heads.map(h => +h.tagName[1]));
  marks = heads.filter(h => h.textContent.trim()).map(h => ({ name: h.textContent, deep: h.tagName[1] - least, top: () => h.offsetTop - page.offsetTop, go: () => { page.scrollTop = h.offsetTop - page.offsetTop - 12; } }));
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
  if (marks.length > 1) for (const m of marks.slice(0, ROWS)) {
    m.row = el("button", "mark", m.name); m.row.title = m.name;
    m.row.style.setProperty("--deep", m.deep);
    m.row.addEventListener("click", () => { chosen = m; m.go(); scroller().focus(); markHere(); });
    side.append(m.row);
  }
  if (marks.length > ROWS) side.append(el("p", "", `${count(marks.length - ROWS, "more item")} not shown`));
  side.hidden = !side.childElementCount;
}
function markHere() {
  const s = scroller();
  if (!s || !marks.length) return;
  const y = s.scrollTop + 40;
  let low = 0, high = Math.min(marks.length, ROWS); // the last one above y
  while (low < high) { const mid = (low + high) >> 1; if (marks[mid].top() <= y) low = mid + 1; else high = mid; }
  const now = chosen || marks[Math.max(0, low - 1)];
  if (now === here) return;
  here?.row?.removeAttribute("aria-current");
  here = now;
  if (now.row) { now.row.setAttribute("aria-current", "true"); now.row.scrollIntoView({ block: "nearest" }); }
}
const moved = () => { chosen = null; };
for (const ev of ["wheel", "pointerdown"]) main.addEventListener(ev, moved, { passive: true });

// ---------- keys and commands ----------
let size = 15;
try { size = Number(localStorage.getItem("viewSize")) || 15; } catch {}
function zoom(to) {
  size = Math.min(32, Math.max(10, to));
  document.documentElement.style.setProperty("--size", size + "px");
  try { localStorage.setItem("viewSize", size); } catch {}
  code?.requestMeasure();
}
const toggleRaw = async () => { if (file?.lang?.page) { file.raw = !file.raw; await show(file); } };
async function toggleOrder() { // only on the screen; the file stays as it is
  const f = file;
  if (!f || order.hidden) return;
  if (f.was != null) { f.text = f.was; f.was = null; }
  else {
    let out;
    try { out = await format(f.lang, EditorState.create({ doc: f.text }), f.kernel); } catch (e) { facts.textContent = e.message; return; }
    if (f !== file || f.was != null) return;
    f.was = f.text; f.text = out;
  }
  await show(f);
}
const step = by => { if (files.length > 1) show(files[(files.indexOf(file) + by + files.length) % files.length]); };
const commands = {
  close: () => call("quit"), quit: () => call("quit"),
  edit: () => { if (file && !file.err) call("edit", { fid: file.fid }).catch(() => { facts.textContent = "Could not open the editor"; }); },
  selectAll: () => {
    const input = document.activeElement?.closest("input");
    if (input) input.select(); else if (code) { code.focus(); selectAll(code); } else if (page) getSelection().selectAllChildren(page);
  },
  find: async () => { if (!code) await toggleRaw(); if (code) openSearchPanel(code); }, // a page has no search of its own
  raw: toggleRaw, format: toggleOrder, next: () => step(1), prev: () => step(-1),
  bigger: () => zoom(size + 1), smaller: () => zoom(size - 1), actual: () => zoom(15),
};
function opened(list) {
  let first = null;
  for (const f of list || []) {
    if (f.top) { const folder = { name: f.top.name, err: "This is a folder. Open it with ledit." }; files.push(folder); first ||= folder; continue; }
    const err = f.err || (f.new && "The file does not exist.");
    const one = err ? { name: f.name || "Unopened file", err } : { ...f, lang: f.lang ? byId(f.lang) : forName(f.name) };
    if (one.lang?.id === "notebook") {
      const nb = readNotebook(one.text);
      if (nb) Object.assign(one, { json: one.text, text: nb.text, kernel: nb.lang }); else one.lang = byId("source");
    }
    const same = err ? -1 : files.findIndex(x => !x.err && x.name === f.name && x.dir === f.dir); // given twice
    if (same < 0) files.push(one); else files[same] = one;
    if (!first || same >= 0 && !files.includes(first)) first = one;
  }
  if (first) show(first);
}
window.LE = { run: name => commands[name]?.(), opened };
raw.addEventListener("click", toggleRaw); order.addEventListener("click", toggleOrder); edit.addEventListener("click", commands.edit);
bar.addEventListener("mousedown", e => { if (e.button === 0 && !e.target.closest("button")) { e.preventDefault(); call("grab"); } });
for (const ev of ["dragover", "drop"]) addEventListener(ev, e => e.preventDefault());
addEventListener("keydown", e => {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || !file || e.target.closest("input")) return;
  const s = scroller(), far = (s?.clientHeight || 0) * 0.9, onButton = e.target.closest("button") && /^( |Enter)$/.test(e.key);
  if (onButton) return;
  // By the place of the key, so that it also works while Korean is on.
  const by = { ArrowDown: 60, KeyJ: 60, ArrowUp: -60, KeyK: -60, PageDown: far, PageUp: -far, Space: e.shiftKey ? -far : far, Home: -1e9, End: 1e9 }[e.code];
  if (by) { moved(); if (s) s.scrollTop += by; }
  else if (e.code === "Escape" || e.code === "KeyQ") commands.close();
  else if (e.code === "KeyE") commands.edit();
  else if (e.code === "KeyM") toggleRaw();
  else if (e.code === "KeyF" && !e.shiftKey) toggleOrder();
  else if (e.code === "ArrowRight" && !e.shiftKey) step(1);
  else if (e.code === "ArrowLeft" && !e.shiftKey) step(-1);
  else return;
  e.preventDefault();
});
zoom(size);
call("theme", {});
call("ready").then(opened);
