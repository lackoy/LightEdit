import { el, bridge, cmd, call, count, style, theme, phrases, renderMath, remoteImages } from "./look.js";
import { EditorState, Text, Compartment, Annotation, Prec } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, placeholder, rectangularSelection } from "@codemirror/view";
import { history, historyKeymap, isolateHistory, defaultKeymap, indentWithTab, undo, redo } from "@codemirror/commands";
import { syntaxHighlighting, indentOnInput, bracketMatching, foldGutter, foldKeymap, indentUnit, syntaxTree, syntaxTreeAvailable, language, DocInput } from "@codemirror/language";
import { autocompletion, acceptCompletion, selectedCompletion, closeBrackets, closeBracketsKeymap, startCompletion, closeCompletion, moveCompletionSelection } from "@codemirror/autocomplete";
import { linter, lintGutter, nextDiagnostic, forEachDiagnostic } from "@codemirror/lint";
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from "@codemirror/search";
import { LANGS, byId, forName, markdownCommands, tooLong } from "./langs.js";
import { tableMove, inside } from "./slash.js";
import { canFormat, format, changes } from "./format.js";
import { indentColors } from "./indent.js";
import { paintAll } from "./paint.js";
import { readNotebook, writeNotebook, newNotebook, remember, halfOpen, cellsOf, plainPython } from "./notebook.js";
import { pythonLanguage } from "@codemirror/lang-python";
import { iconFor, newFile, newFolder } from "./icons.js";

const $ = id => document.getElementById(id);


// ---------- documents ----------
// doc: { fid (0 = not on disk), name, dir, lang, state, saved, views[], nb }
// nb: a notebook is edited as Markdown (notebook.js), and its text is not what is in the file.
const docs = [];
let untitled = 0, lastKey = 0;
const panes = []; // { root, body, title, preview, doc, view }
let active = null;
const synced = Annotation.define();

const isDirty = d => !text(d).eq(d.saved);
const live = d => d.views[0]?.state || d.state;
const text = d => live(d).doc;
const content = (d, keep) => d.nb ? writeNotebook(d.nb, text(d).toString(), keep) : text(d).toString(); // of the file

function addDoc({ fid = 0, name, dir = "", text = "" }) {
  const d = { key: ++lastKey, fid, dir, name: name || (++untitled === 1 ? "Untitled" : `Untitled ${untitled}`), views: [], langBox: new Compartment() };
  d.lang = name ? forName(name) : byId("markdown");
  if (d.lang.id === "notebook") {
    d.nb = text.trim() ? readNotebook(text) : newNotebook();
    if (d.nb) text = d.nb.text; else d.lang = byId("source");
  }
  d.first = text; // what langExtensions looks at while there is no state yet
  d.state = EditorState.create({ doc: text, extensions: extensions(d) });
  d.first = null;
  d.saved = d.state.doc;
  docs.push(d);
  return d;
}

// ---------- editor setup ----------
let chosen = false; // the arrow keys picked an entry in the open list
const choose = down => view => { const done = moveCompletionSelection(down)(view); if (done) chosen = true; return done; };
const primary = f => view => f(view.leDoc.views[0]);
const keys = Prec.high(keymap.of([
  { key: "Mod-z", run: primary(undo), preventDefault: true },
  { key: "Mod-Shift-z", run: primary(redo), preventDefault: true },
  { key: "Tab", run: acceptCompletion },
  { key: "Tab", run: tableMove(1), shift: tableMove(-1) },
  { key: "Enter", run: v => { const c = selectedCompletion(v.state); return !!c?.slash && (!c.midline || chosen) && acceptCompletion(v); } },
  { key: "Ctrl-Space", run: startCompletion },
  { key: "Escape", run: closeCompletion },
  { key: "ArrowDown", run: choose(true) },
  { key: "ArrowUp", run: choose(false) },
  { key: "F8", run: nextDiagnostic },
]));

const WORD = /[\p{L}_$][\p{L}\p{N}_$]{2,}/gu;
function wordSource(lang) {
  const kw = new Set(lang.kw || []);
  return ctx => {
    const w = ctx.matchBefore(/[\p{L}_$][\p{L}\p{N}_$]*/u);
    if (!w && !ctx.explicit) return null;
    const from = w ? w.from : ctx.pos;
    const member = ctx.state.sliceDoc(from - 1, from) === ".";
    if (lang.words === "member" && !member) return null;
    const doc = ctx.state.doc, around = doc.sliceString(Math.max(0, from - 100000), from) + " " + doc.sliceString(ctx.pos, ctx.pos + 100000);
    const found = new Set(around.match(WORD));
    if (!member) kw.forEach(k => found.delete(k));
    return { from, validFor: /^[\p{L}\p{N}_$]*$/u, options: [...(member ? [] : [...kw].map(label => ({ label, type: "keyword", boost: 1 }))), ...[...found].map(label => ({ label, type: "text" }))] };
  };
}

const pythonWords = wordSource(byId("python"));

// ---------- syntax check ----------
const PAIR = { "{": "}", "(": ")", "[": "]" };
const TOO_BIG = 10e6;
// HTML lets these stay open.
const OPTIONAL = new Set("body colgroup dd dt head html li optgroup option p rp rt tbody td tfoot th thead tr".split(" "));

// Parses in short slices so that typing never waits. Returns null when the text changed meanwhile.
async function fullTree(view, state) {
  if (syntaxTreeAvailable(state, state.doc.length)) return syntaxTree(state);
  const parse = state.facet(language).parser.startParse(new DocInput(state.doc));
  for (;;) {
    const until = performance.now() + 10;
    while (performance.now() < until) { const tree = parse.advance(); if (tree) return tree; }
    await new Promise(r => setTimeout(r));
    if (view.state.doc !== state.doc || !view.dom.isConnected) return null;
  }
}
async function treeErrors(view, state, lang) {
  const tree = await fullTree(view, state);
  return tree && errorsIn(tree, state, lang);
}
function errorsIn(tree, state, lang) {
  const out = [];
  tree.iterate({ enter(n) {
    if (out.length >= 100) return false;
    if (lang.id === "vue") {
      // The parser takes only one JavaScript expression here, but Vue also allows "a of list" and "a = 1; go()".
      if (n.name === "Attribute" && /^(?:[@:#]|v-)/.test(state.sliceDoc(n.from, n.from + 2))) return false;
      // <Link> and <Input> are components, not the HTML tags without an end.
      if (n.name === "MismatchedCloseTag" && /^<\/\s*[A-Z]/.test(state.sliceDoc(n.from, n.from + 20))) return false;
    }
    const missing = n.name === "MissingCloseTag";
    if (!n.type.isError && !missing && n.name !== "MismatchedCloseTag") return;
    if (missing) {
      const tag = n.node.parent?.firstChild, name = tag?.getChild("TagName"), label = name ? state.sliceDoc(name.from, name.to) : "";
      if (!tag || (lang.id !== "xml" && OPTIONAL.has(label.toLowerCase()))) return;
      out.push({ from: tag.from, to: tag.to, severity: "error", message: `<${label}> has no closing tag` });
      return;
    }
    let { from, to } = n, message;
    const openTag = n.node.parent?.name === "Element" && n.node.parent.getChild("OpenTag"), tagName = openTag && openTag.getChild("TagName");
    if (tagName && from === to) {
      out.push({ from: openTag.from, to: openTag.to, severity: "error", message: `<${state.sliceDoc(tagName.from, tagName.to)}> has no closing tag` });
      return false;
    }
    const got = state.sliceDoc(from, Math.min(to, from + 20)).trim().split("\n")[0];
    const parent = n.node.parent, first = parent?.firstChild, open = first && first.to - first.from === 1 && state.sliceDoc(first.from, first.to);
    if (n.name === "MismatchedCloseTag") message = `Closing tag does not match: ${got}`;
    else if (PAIR[open] && !parent.getChild(PAIR[open])) { message = `'${open}' has no closing '${PAIR[open]}'`; from = first.from; to = first.to; }
    else message = got ? `Unexpected code: ${got}` : "Something is missing here";
    if (from === to) from = Math.max(state.doc.lineAt(from).from, from - 1);
    if (!out.some(o => o.from === from && o.to === to)) out.push({ from, to, severity: "error", message });
    return false;
  } });
  return out;
}
// The Python cells of a notebook, each on its own.
let cellErrors = new Map();
async function notebookErrors(view, state, d) {
  const { cells, open } = cellsOf(state.doc.toString(), d.nb.lang), half = halfOpen(d.nb, state.doc.toString()), out = [], known = new Map();
  if (half >= 0) { const l = state.doc.lineAt(half); out.push({ from: l.from, to: l.to, severity: "error", message: "This block has no end, or holds the start of another one" }); }
  for (const c of d.nb.lang === "python" ? cells : []) {
    if (c.type !== "code" || !c.source.trim() || open >= 0 && c.from > open && c.from - open < 200) continue;
    let list = cellErrors.get(c.source);
    if (!list) {
      await new Promise(r => setTimeout(r));
      if (view.state.doc !== state.doc || !view.dom.isConnected) return null;
      const doc = Text.of((c.source.length > 1e6 ? "" : plainPython(c.source)).split("\n")), parse = pythonLanguage.parser.startParse(doc.toString());
      let tree = null;
      for (let until = performance.now() + 10; !(tree = parse.advance());) if (performance.now() > until) {
        await new Promise(r => setTimeout(r));
        if (view.state.doc !== state.doc || !view.dom.isConnected) return null;
        until = performance.now() + 10;
      }
      list = errorsIn(tree, { doc, sliceDoc: (a, b) => doc.sliceString(a, b) }, byId("python"));
    }
    known.set(c.source, list);
    for (const e of list) if (out.length < 100) out.push({ ...e, from: c.from + e.from, to: c.from + e.to });
  }
  cellErrors = known;
  return out;
}
async function nativeErrors(state, lang) {
  const list = await call("lint", { lang, text: state.doc.toString() });
  return (list || []).map(e => {
    const line = state.doc.line(Math.min(Math.max(1, e.line), state.doc.lines));
    let from = Math.min(line.from + e.col, line.to), to = Math.min(from + 1, line.to);
    if (from === to) from = Math.max(line.from, from - 1);
    return { from, to, severity: "error", message: e.msg };
  });
}
const checker = (lang, d) => [lintGutter(), linter(async view => {
  const state = view.state, big = state.doc.length > TOO_BIG;
  const list = big ? [] : lang.check === "native" ? await nativeErrors(state, lang.go || lang.id) : lang.check === "cells" ? await notebookErrors(view, state, d) : await treeErrors(view, state, lang);
  if (list && d.views.includes(view)) { d.checked = { doc: state.doc, big }; setTimeout(renderStatus); }
  return list || [];
}, { delay: 350 })];

function langExtensions(lang, d) {
  const whole = () => String(d.first ?? (d.views[0]?.state || d.state).doc);
  const support = lang.make && !(lang.page && tooLong(lang, whole())) ? lang.make() : [];
  return [
    support,
    lang.check ? checker(lang, d) : [],
    lang.source ? EditorState.languageData.of(() => [{ autocomplete: lang.source }]) : [],
    lang.words ? EditorState.languageData.of(() => [{ autocomplete: wordSource(lang) }]) : [],
    lang.id === "markdown" || lang.id === "notebook" ? EditorState.languageData.of(() => [{ autocomplete: markdownCommands }]) : [],
    lang.id === "notebook" ? EditorState.languageData.of(() => [{ autocomplete: ctx => inside(ctx.state, ctx.pos, /^FencedCode$/) ? pythonWords(ctx) : null }]) : [],
    indentUnit.of(["go", "c", "cpp"].includes(lang.id) ? "\t" : ["python", "notebook", "java", "rust", "php", "csharp", "kotlin", "swift"].includes(lang.id) ? "    " : "  "),
    ["markdown", "text", "notebook", "source"].includes(lang.id) ? EditorView.lineWrapping : [],
  ];
}

function extensions(d) {
  return [
    keys, lineNumbers(), foldGutter(), highlightSpecialChars(), indentColors, history(), drawSelection(), EditorView.cursorScrollMargin.of({ x: 5, y: 60 }), indentOnInput(), bracketMatching(), closeBrackets(),
    rectangularSelection(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
    autocompletion({ defaultKeymap: false, icons: false, interactionDelay: 0, activateOnTypingDelay: 50 }),
    keymap.of([...closeBracketsKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab, ...defaultKeymap]),
    syntaxHighlighting(style), theme, phrases, EditorState.tabSize.of(4),
    placeholder(`Start typing, or press ${cmd}O to open a file. ${cmd}P finds a file, ${cmd}L picks the language`),
    EditorView.editorAttributes.compute(["selection"], s => ({ class: s.selection.ranges.some(r => !r.empty) ? "selecting" : "" })),
    EditorView.contentAttributes.of({ "aria-label": "Editor", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    d.langBox.of(langExtensions(d.lang, d)),
    EditorView.updateListener.of(u => {
      const from = u.view;
      for (const tr of u.transactions) {
        if (!tr.docChanged || tr.annotation(synced)) continue;
        for (const v of d.views) if (v !== from) v.dispatch({ changes: tr.changes, annotations: synced.of(true) });
      }
      if (u.docChanged) { chosen = false; renderTabs(); schedulePreview(); queueDraft(d); queueSave(d); }
      if (u.focusChanged && from.hasFocus) { const p = panes.find(p => p.view === from); if (p) activate(p); }
      renderStatus();
    }),
  ];
}

// ---------- panes ----------
function makePane() {
  const root = el("section", "pane"), title = el("div", "title"), body = el("div", "body");
  root.append(title, body);
  const p = { root, title, body, preview: false, doc: null, view: null };
  root.addEventListener("mousedown", () => activate(p));
  return p;
}
function activate(p) {
  if (active === p) return;
  active = p;
  render();
}
function detach(p) {
  if (!p.view) return;
  const d = p.doc, at = d.views.indexOf(p.view), state = p.view.state;
  d.scroll = p.view.scrollDOM.scrollTop;
  d.views.splice(at, 1);
  // Undo history lives in the first view, so hand it over when that view goes away.
  if (d.views.length) { if (at === 0) { const v = d.views[0], sel = v.state.selection; v.setState(state); v.dispatch({ selection: sel }); } }
  else d.state = state;
  p.view.destroy();
  p.view = null;
}
function show(p, d) {
  if (p.doc === d && p.view) return;
  detach(p);
  p.body.textContent = "";
  p.doc = d;
  d.checked = null; // a new view runs the check again
  p.view = new EditorView({ state: live(d), parent: p.body });
  p.view.leDoc = d;
  d.views.push(p.view);
  const v = p.view, top = d.scroll || 0;
  v.scrollDOM.addEventListener("scroll", () => syncScroll(p), { passive: true });
  requestAnimationFrame(() => { if (p.view === v) v.scrollDOM.scrollTop = top; });
}
const editPane = () => active && !active.preview ? active : panes[0];
const current = () => editPane().doc;

let uses = 0; // the file finder lists the newest first
function openInPane(d) {
  closeFinder(false);
  const p = editPane();
  d.used = ++uses;
  show(p, d);
  active = p;
  render();
  schedulePreview(0);
  p.view.focus();
}
function setSecond(kind) { // null | "edit" | "preview"
  const now = panes[1] ? (panes[1].preview ? "preview" : "edit") : null;
  if (kind === now) kind = null;
  const keep = current();
  if (panes[1]) { detach(panes[1]); panes[1].root.remove(); panes.pop(); $("panes").querySelector(".divider").remove(); panes[0].root.style.flexGrow = ""; }
  active = panes[0];
  show(panes[0], keep);
  if (kind) {
    const p = makePane();
    p.preview = kind === "preview";
    panes.push(p);
    $("panes").append(makeDivider(), p.root);
    if (p.preview) {
      p.md = el("article", "md"); p.md.tabIndex = 0; p.md.setAttribute("aria-label", "Preview");
      p.body.append(p.md);
      p.md.addEventListener("click", followLink);
      p.md.addEventListener("auxclick", e => { if (e.target.closest("a")) e.preventDefault(); });
      schedulePreview(0);
    } else {
      show(p, docs.find(d => d !== keep) || keep);
      active = p;
    }
  }
  render();
  editPane().view.focus();
}
function makeDivider() {
  const d = el("div", "divider");
  d.tabIndex = 0;
  d.setAttribute("role", "separator"); d.setAttribute("aria-orientation", "vertical"); d.setAttribute("aria-label", "Resize panes");
  let ratio = 0.5;
  const set = r => { ratio = Math.min(0.8, Math.max(0.2, r)); panes[0].root.style.flexGrow = ratio / (1 - ratio); d.setAttribute("aria-valuenow", Math.round(ratio * 100)); };
  set(ratio);
  d.addEventListener("pointerdown", e => { d.setPointerCapture(e.pointerId); d.classList.add("drag"); e.preventDefault(); });
  d.addEventListener("pointermove", e => { if (d.classList.contains("drag")) { const r = $("panes").getBoundingClientRect(); set((e.clientX - r.left) / r.width); }; });
  for (const ev of ["pointerup", "pointercancel"]) d.addEventListener(ev, () => d.classList.remove("drag"));
  d.addEventListener("dblclick", () => set(0.5));
  d.addEventListener("keydown", e => { if (e.key === "ArrowLeft") set(ratio - 0.05); if (e.key === "ArrowRight") set(ratio + 0.05); });
  return d;
}

// ---------- preview ----------
let previewTimer, rendering = false, again = false;
function schedulePreview(wait = 120) {
  if (!panes[1]?.preview) return;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const p = panes[1], d = panes[0].doc;
    if (!p?.preview) return;
    if (rendering) { again = true; return; } // one at a time, then only the newest text
    if (!d.lang.page) { p.md.replaceChildren(el("p", "none", "Select a Markdown file or a notebook to see its preview here.")); return; }
    let html;
    rendering = true;
    try { html = (await call("render", { fid: d.fid, text: content(d), lang: d.lang.go || d.lang.id })).html; } catch (e) { notice("No preview: " + e.message); } finally { rendering = false; }
    if (again) { again = false; schedulePreview(0); }
    if (html == null) return;
    if (panes[1] !== p || panes[0].doc !== d) return;
    if (d.nb || d.lang.id === "source") showCells(p.md, html);
    else { p.md.innerHTML = html; renderMath(p.md); } // goldmark output with raw HTML and script URLs removed; the CSP blocks inline script as well
    remoteImages(p.md, d.remote ||= new Set());
    syncScroll(panes[0]);
  }, wait);
}
// Only the cells that changed are made again, so typing in a long notebook stays smooth.
function showCells(box, html) {
  const made = document.createElement("template");
  made.innerHTML = html;
  const next = [...made.content.children], keys = next.map(c => c.outerHTML);
  box.querySelector(":scope > .remote")?.remove();
  const now = [...box.children], old = now.map(c => c.cellKey);
  let a = 0, z = 0;
  while (a < now.length && a < next.length && old[a] === keys[a]) a++;
  while (z < now.length - a && z < next.length - a && old[old.length - 1 - z] === keys[keys.length - 1 - z]) z++;
  const part = document.createElement("div"), fresh = next.slice(a, next.length - z);
  fresh.forEach((c, i) => { c.cellKey = keys[a + i]; });
  part.append(...fresh);
  renderMath(part, true); paintAll(part);
  const after = now[now.length - z] || null;
  now.slice(a, now.length - z).forEach(c => c.remove());
  [...box.childNodes].forEach(c => { if (c.nodeType !== 1) c.remove(); });
  for (const c of [...part.children]) box.insertBefore(c, after);
}
function syncScroll(p) {
  const out = panes[1];
  if (p !== panes[0] || !out?.preview || !p.view) return;
  const s = p.view.scrollDOM, max = s.scrollHeight - s.clientHeight;
  out.md.scrollTop = max > 0 ? s.scrollTop / max * (out.md.scrollHeight - out.md.clientHeight) : 0;
}
function followLink(e) {
  const a = e.target.closest("a");
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute("href") || "";
  if (href.startsWith("#")) { let id = href.slice(1); try { id = decodeURIComponent(id); } catch {} document.getElementById("md-" + id)?.scrollIntoView(); }
  else if (/^(https?|mailto):/i.test(href)) call("browse", { url: href });
  else notice(`Press ${cmd}O to open linked files`);
}

// ---------- chrome ----------
function render() { renderTabs(); renderPanes(); renderStatus(); }
function renderPanes() {
  $("panes").classList.toggle("two", panes.length > 1);
  for (const p of panes) {
    p.root.classList.toggle("lit", p === active);
    p.title.textContent = p.preview ? "Preview" : p.doc.name;
  }
  $("preview").setAttribute("aria-pressed", String(!!panes[1]?.preview));
  $("split").setAttribute("aria-pressed", String(!!panes[1] && !panes[1].preview));
}
function edges() {
  const t = $("tabs");
  t.classList.toggle("before", t.scrollLeft > 1);
  t.classList.toggle("after", t.scrollLeft + t.clientWidth < t.scrollWidth - 1);
}
let toldDirty = false;
function renderTabs() {
  const box = $("tabs"), cur = current(), dirty = docs.some(isDirty);
  if (dirty !== toldDirty) { toldDirty = dirty; call("dirty", { on: dirty }); }
  $("save").classList.toggle("idle", !isDirty(cur) && !!cur.fid);
  requestAnimationFrame(edges);
  while (box.children.length > docs.length) box.lastChild.remove();
  while (box.children.length < docs.length) {
    const tab = el("div", "tab"), x = el("button");
    tab.setAttribute("role", "tab");
    x.append(el("span", "", "×")); x.tabIndex = -1;
    tab.append(el("span", "name"), x);
    tab.addEventListener("mousedown", e => { if (e.button === 0 && !x.contains(e.target)) { e.preventDefault(); openInPane(tab.doc); } });
    tab.addEventListener("auxclick", e => { if (e.button === 1) closeDoc(tab.doc); });
    tab.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openInPane(tab.doc); } });
    x.addEventListener("click", () => closeDoc(tab.doc));
    box.append(tab);
  }
  docs.forEach((d, i) => {
    const tab = box.children[i], on = d === cur, dirty = isDirty(d);
    if (on && (!tab.classList.contains("on") || tab.doc !== d)) requestAnimationFrame(() => tab.scrollIntoView({ inline: "nearest", block: "nearest" }));
    tab.doc = d; tab.tabIndex = 0;
    tab.title = d.dir ? d.dir + "/" + d.name : "Not saved yet";
    tab.classList.toggle("on", on); tab.classList.toggle("dirty", dirty);
    tab.setAttribute("aria-selected", String(on));
    tab.firstChild.textContent = d.name;
    tab.lastChild.setAttribute("aria-label", `Close ${d.name}${dirty ? " (not saved)" : ""}`);
  });
  markTree();
}
function renderStatus() {
  const d = current(), v = editPane().view, s = v.state, head = s.selection.main.head, line = s.doc.lineAt(head);
  $("pos").textContent = `Line ${line.number}, Col ${head - line.from + 1}`;
  $("lang").value = d.lang.id;
  $("format").hidden = !canFormat(d.lang);
  let n = 0, first = null;
  forEachDiagnostic(s, (x, from) => { n++; if (!first || from < first.from) first = { from, msg: x.message }; });
  const b = $("problems");
  b.classList.toggle("bad", n > 0);
  b.disabled = !n;
  b.textContent = n ? `${count(n, "syntax error")}. Line ${s.doc.lineAt(first.from).number}: ${first.msg}` : d.lang.check && !(d.nb && d.nb.lang !== "python") ? (d.checked?.doc !== s.doc ? "Checking syntax" : d.checked.big ? "File too large to check" : "No syntax errors") : d.lang.id === "markdown" || d.lang.id === "text" ? "" : "No syntax check for this language";
}
let noticeTimer;
function notice(msg) {
  $("notice").textContent = msg;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("notice").textContent = "", 5000);
}
let formatting = false;
async function formatCode() {
  const v = editPane().view, d = v.leDoc, state = v.state;
  if (formatting) return;
  formatting = true;
  try {
    const out = await Promise.race([format(d.lang, state, d.nb?.lang), new Promise((_, no) => setTimeout(no, 20000, new Error("Formatting takes too long, so nothing was changed")))]);
    if (!d.views.includes(v) || !v.state.doc.eq(state.doc)) { notice("Not formatted, because the text changed meanwhile"); return; }
    const list = changes(state.doc.toString(), out);
    if (list.length) v.dispatch({ changes: list, annotations: isolateHistory.of("full"), userEvent: "format", scrollIntoView: true });
    notice(list.length ? `Formatted ${d.name}. ${cmd}Z takes it back` : `${d.name} is already in order`);
  } catch (e) { notice(e instanceof RangeError ? "This code is nested too deeply to format" : e.message); } finally { formatting = false; }
  v.focus();
}
function squeezed(d) { for (const l of text(d).iterLines()) if (l.length > 300) return true; return false; }
// Shows another text for the same file, for example a notebook as JSON. That is not a change to undo.
function swap(d, s, clean) {
  d.first = s;
  const state = EditorState.create({ doc: s, extensions: extensions(d) });
  d.first = null;
  d.saved = clean ? state.doc : Text.of(["\0"]); // equal to nothing
  if (d.views.length) d.views.forEach(v => v.setState(state)); else d.state = state;
  render();
}
function setLang(d, lang) {
  if (joins(d) && lang !== d.lang) { notice("A block has no end. Close it first, so that no cells are joined"); renderStatus(); return; }
  if (d.nb && !d.fid && ["markdown", "text"].includes(lang.id)) d.nb = null; // a new document keeps its text
  else if (d.nb && lang.id !== "notebook") {
    const s = content(d), clean = !isDirty(d);
    d.nb = null; d.lang = lang;
    swap(d, s, clean);
  } else if (!d.nb && lang.id === "notebook") {
    const s = text(d).toString(), clean = !isDirty(d);
    d.nb = readNotebook(s);
    if (d.nb) { d.lang = lang; swap(d, d.nb.text, clean); }
    else if (!d.fid) d.nb = newNotebook(); // a new document: the text becomes cells
    else { lang = byId("source"); notice(`${d.name} cannot be shown as cells, so this is the file itself`); }
  }
  setLangOnly(d, lang);
}
function setLangOnly(d, lang) {
  d.lang = lang; d.checked = null;
  const effects = d.langBox.reconfigure(langExtensions(lang, d));
  if (d.views.length) d.views.forEach(v => v.dispatch({ effects }));
  else d.state = d.state.update({ effects }).state;
  schedulePreview(0); renderStatus();
}

// ---------- files ----------
const ask = (title, detail, buttons) => call("confirm", { title, detail, buttons });

const isJSON = s => { try { JSON.parse(s); return true; } catch { return false; } };
function openOne(f) {
  const have = f.fid && docs.find(d => d.fid && d.dir === f.dir && d.name === f.name);
  if (have) { if (have.fid !== f.fid) call("close", { fid: f.fid }); return have; }
  const last = addDoc(f);
  if (f.lang) setLang(last, byId(f.lang));
  if (f.draft != null) {
    let draft = f.draft;
    if (last.nb) { // the copy is a file too
      const nb = readNotebook(draft);
      if (nb) { remember(nb, last.nb); last.nb = nb; draft = nb.text; }
      else if (isJSON(draft)) setLang(last, byId("source")); // else it is text with a half open block
    }
    last.state = last.state.update({ changes: { from: 0, to: last.state.doc.length, insert: draft } }).state;
    sendDraft(last);
    notice("The window restarted. Open files and unsaved changes are back");
  }
  if (f.new) notice(`New file. Saving creates ${f.dir}/${f.name}`);
  if (f.mixed) notice(`${f.name}: line endings are mixed. Saving makes them all the same`);
  return last;
}
function opened(list) {
  let last;
  for (const f of list || []) {
    if (f.top) { setTop(f.top, true); continue; }
    if (f.err) { ask("Could not open the file", f.err, ["OK"]); continue; }
    try { last = openOne(f) || last; } catch (e) { ask("Could not open the file", `${f.name}: ${e.message}`, ["OK"]); } // the others still open
  }
  if (!last) return;
  openInPane(last);
  if ((last.nb || last.lang.id === "source") && panes.length === 1) setSecond("preview"); // the output is only there
  if (!last.nb && last.lang.id !== "source" && canFormat(last.lang) && squeezed(last)) notice(`${last.name} has very long lines. ${cmd === "⌘" ? "⇧⌥F" : "Shift+Alt+F"} puts it in order`);
  follow(last);
  const blank = docs.find(d => !d.fid && d !== last && !d.views.length && !text(d).length && !isDirty(d));
  if (blank) { docs.splice(docs.indexOf(blank), 1); untitled = 0; renderTabs(); }
  return last;
}
// Keeps a copy of unsaved text outside the page, in case the page process dies.
function queueDraft(d) {
  clearTimeout(d.draftTimer);
  d.draftSince ||= Date.now(); // steady typing must not put it off for more than two seconds
  d.draftTimer = setTimeout(sendDraft, Math.max(0, Math.min(800, d.draftSince + 2000 - Date.now())), d);
}
function sendDraft(d) {
  clearTimeout(d.draftTimer);
  d.draftSince = 0;
  if (docs.includes(d) && isDirty(d)) return call("draft", { key: d.key, fid: d.fid, name: d.name, lang: d.lang.id, text: joins(d) ? text(d).toString() : content(d) }).then(r => {
    if (r.full && !d.toldFull) notice(`${d.name} is too large to keep a copy in the browser. Save it to a file`);
    d.toldFull = r.full;
  });
  return call("draft", { key: d.key, clean: true });
}
// ---------- saving by itself ----------
// In the web version only files that the browser lets us write. It never overwrites changes from somewhere
// else and never asks: when something is in the way it stops until the user saves.
function queueSave(d) {
  if (!bridge.autosave || !d.fid || d.manual) return;
  clearTimeout(d.saveTimer);
  d.saveTimer = setTimeout(autosave, 1000, d);
}
const joins = d => !!d.nb && halfOpen(d.nb, text(d).toString()) >= 0;
async function autosave(d, now) {
  clearTimeout(d.saveTimer);
  if (!bridge.autosave || !d.fid || d.manual || !docs.includes(d) || !isDirty(d)) return;
  if (busy && !now) { queueSave(d); return; } // a question is open
  const doc = text(d);
  // Half a block would join the cells behind it. The next key tries again, and closing the tab asks.
  if (joins(d)) return;
  const running = (async () => call("save", { fid: d.fid, text: content(d, true), auto: true }))().catch(e => ({ err: e.message }));
  d.saving = running; // closing the tab waits for it
  const r = await running;
  if (d.saving === running) d.saving = null;
  if (r.skip) return;
  if (r.conflict || r.err) {
    d.manual = true;
    notice(r.err ? `Not saved. ${r.err}` : `Not saved. ${d.name} was ${r.gone ? "deleted or renamed" : "changed"} somewhere else. Press ${cmd}S to decide`);
    return;
  }
  d.saved = doc;
  if (!d.toldAuto) { d.toldAuto = true; notice(`${d.name} is saved as you type`); }
  queueDraft(d);
  if (isDirty(d)) queueSave(d); // changed or undone meanwhile
  renderTabs();
}
// Leaving the page: nothing may wait for a timer.
function flush() { for (const d of docs) if (isDirty(d)) { sendDraft(d); autosave(d); } }
if (bridge.autosave) {
  addEventListener("visibilitychange", () => { if (document.hidden) flush(); });
  addEventListener("pagehide", flush);
}

async function save(d, as) {
  clearTimeout(d.saveTimer);
  try { return await saveNow(d, as); } finally { if (isDirty(d)) queueSave(d); } // also after Cancel
}
async function saveNow(d, as) {
  if (joins(d) && await ask(`A block in “${d.name}” has no end`, "Or it holds the start of another one. Saving now joins the cells in it to one, and their output is lost.", ["Cancel", "Save Anyway"]) !== 1) return false;
  const doc = text(d), body = content(d, true);
  // Another kind of name writes another kind of file: Markdown as a notebook, or the other way.
  const forms = {}, made = !d.nb && ["markdown", "text"].includes(d.lang.id) && !isJSON(body) ? newNotebook() : null;
  if (made) forms.ipynb = writeNotebook(made, body, true);
  if (d.nb) for (const e of [...byId("markdown").ext, ...byId("text").ext]) forms[e] = doc.toString();
  let r;
  if (as || !d.fid) r = await call("saveDialog", { fid: d.fid, name: /\.[^.]+$/.test(d.name) || d.fid ? d.name : `${d.name}.${d.lang.ext?.[0] || "txt"}`, text: body, forms });
  else {
    r = await call("save", { fid: d.fid, text: body });
    if (r.conflict) {
      const c = r.gone ? await ask(`“${d.name}” is gone`, "It was deleted or renamed somewhere else. Saving creates it again with this name.", ["Cancel", "Create Again"])
        : await ask(`“${d.name}” was changed somewhere else`, "Overwriting it loses those changes.", ["Cancel", "Overwrite"]);
      if (c !== 1) return false;
      r = await call("save", { fid: d.fid, text: body, force: true });
    }
  }
  if (r.cancel) return false;
  if (r.err) { await ask("Could not save the file", r.err, ["OK"]); return false; }
  d.saved = doc;
  d.manual = false;
  if (r.fid) {
    const renamed = r.name !== d.name;
    Object.assign(d, { fid: r.fid, name: r.name, dir: r.dir, via: null });
    const lang = forName(r.name);
    if (lang.id === "notebook" ? made : d.nb && Object.hasOwn(forms, r.name.split(".").pop().toLowerCase())) {
      d.nb = lang.id === "notebook" ? made : null; // the text stays
      setLangOnly(d, lang);
    } else if (renamed && lang !== d.lang) setLang(d, lang);
  }
  notice(r.download ? `Downloading ${d.name}. The opened file itself does not change` : `Saved ${d.name}`);
  follow(d);
  queueDraft(d);
  render();
  return true;
}
async function mayDiscard(d) {
  await d.saving; await null; // its answer decides what counts as saved
  if (!d.discard) await autosave(d, true);
  if (!isDirty(d) || d.discard?.eq(text(d))) return true;
  openInPane(d);
  const c = await ask(`Save the changes to “${d.name}”?`, "If you do not save, the changes are lost.", ["Save", "Cancel", "Don’t Save"]);
  if (c === 0) return await save(d) && mayDiscard(d); // asks again if more was typed while saving
  if (c === 2) d.discard = text(d);
  return c === 2;
}
let busy = false; // one dialog flow at a time
async function guarded(f) { if (busy) return; busy = true; try { return await f(); } catch (e) { notice("Could not finish: " + e.message); } finally { busy = false; } }
const closeDoc = d => guarded(async () => {
  d.discard = null;
  if (!await mayDiscard(d)) return;
  queueDraft(d);
  if (docs.length === 1 && location.search === "?here") { call("quit"); return; } // like leaving vi
  const i = docs.indexOf(d);
  docs.splice(i, 1);
  sendDraft(d); // removes the copy right away
  if (d.fid) call("close", { fid: d.fid });
  if (!docs.length) { untitled = 0; addDoc({}); }
  const next = docs[Math.min(i, docs.length - 1)];
  for (const p of panes) if (!p.preview && p.doc === d) show(p, next);
  render(); schedulePreview(0); editPane().view.focus();
});
const quit = () => guarded(async () => {
  docs.forEach(d => { d.discard = null; });
  await Promise.all(docs.map(d => d.saving)); await null;
  for (let d; d = docs.find(d => isDirty(d) && !d.discard?.eq(text(d)));) if (!await mayDiscard(d)) return;
  call("quit");
});

// ---------- folders ----------
let top = null, drawing = 0; // { id, name, path, picked }
const unfolded = new Set(); // paths
let wantFocus = null, marked = null; // paths
const nodes = () => [...$("tree").querySelectorAll(".node")];
const focusNode = (path, how) => { const b = nodes().find(b => b.path === path); b?.focus(how); return !!b; };
// An entry opened through a link has another path than its file.
const shown = d => d.via || pathOf(d);
const sideOn = () => !document.body.classList.contains("noside");
const pathOf = d => d.fid ? d.dir.replace(/\/$/, "") + "/" + d.name : null;

function setTop(folder, picked) {
  top = { ...folder, picked };
  unfolded.clear();
  drawTree();
}
// Shows the file in the tree. Without a folder that the user picked, the tree moves to the folder of the file.
async function follow(d) {
  if (!d.fid) return;
  const base = top && (top.path === "/" ? "/" : top.path + "/");
  if (top && (d.dir + "/").startsWith(base)) {
    let at = top.path;
    for (const part of d.dir.slice(base.length).split("/").filter(Boolean)) unfolded.add(at = at.replace(/\/$/, "") + "/" + part);
    drawTree();
  } else if (!top?.picked) {
    const folder = await call("folder", { fid: d.fid });
    if (folder.id) setTop(folder, false);
  }
}
const pathIn = (folder, name) => folder.replace(/\/$/, "") + "/" + name;
async function branch(id, path, deep) {
  const r = await call("list", { id }), ul = el("ul");
  if (r.err) ul.append(el("p", "", r.err));
  for (const e of r.entries || []) {
    const li = el("li"), b = el("button", "node");
    b.append(iconFor(e.name, e.dir, e.dir && unfolded.has(pathIn(path, e.name))), el("span", "", e.name));
    b.node = e; b.parentId = id; b.parentPath = path;
    b.title = e.name; b.path = pathIn(path, e.name); b.style.setProperty("--deep", deep);
    li.append(b);
    if (e.dir) {
      const open = unfolded.has(b.path);
      b.setAttribute("aria-expanded", String(open));
      b.addEventListener("click", () => { b.focus(); if (!unfolded.delete(b.path)) unfolded.add(b.path); drawTree(); });
      if (open) li.append(await branch(e.id, b.path, deep + 1));
    } else b.addEventListener("click", ev => guarded(async () => {
      const d = opened(await call("openNode", { id: e.id }));
      if (d) { d.via = b.path; markTree(); }
      if (ev.detail === 1) focusNode(b.path); // one click keeps the keys in the tree; Enter and a double click go to the text
    }));
    ul.append(li);
  }
  if (r.more) ul.append(el("p", "", `${count(r.more, "more item")} not shown`));
  return ul;
}
async function drawTree() {
  try { await redraw(); } catch (e) { notice("Could not show the folder: " + e.message); }
}
async function redraw() {
  const box = $("tree"), run = ++drawing;
  if (!sideOn() || naming) return;
  if (!top) { box.replaceChildren(el("p", "", "Open a file or folder to see its folder here.")); return; }
  const list = await branch(top.id, top.path, 0);
  if (run !== drawing || naming) return; // a newer one is on its way
  const head = el("header"), name = el("h2", "", top.name), at = document.activeElement, free = at === document.body || box.contains(at), // else the user has moved on to the text
    want = free && wantFocus, stay = free && at.path, y = box.scrollTop;
  name.title = top.path;
  head.append(name);
  for (const [label, icon, dir] of [["New File", newFile, false], ["New Folder", newFolder, true]]) {
    const b = el("button"); b.title = label; b.setAttribute("aria-label", label); b.append(icon());
    b.addEventListener("click", () => addNode(top.id, top.path, dir));
    head.append(b);
  }
  box.replaceChildren(head, list);
  box.scrollTop = y;
  wantFocus = null;
  if (want) { if (!focusNode(want)) editPane().view.focus(); }
  else if (stay) focusNode(stay, { preventScroll: true });
  markTree();
}
// ---------- new, rename, trash ----------
let naming = false; // a name is being typed, so the tree must stay as it is
function typeName(put, value, label, done, back, after) { // done(name) returns an error text, or nothing when it worked
  const box = el("div", "naming"), input = el("input");
  input.value = value; input.setAttribute("aria-label", label); input.spellcheck = false;
  box.append(input);
  naming = true;
  put(box);
  if (!input.isConnected) { naming = false; return; }
  input.focus();
  const dot = value.lastIndexOf(".");
  input.setSelectionRange(0, dot > 0 ? dot : value.length);
  let over = false, working = false;
  const end = focus => { if (over) return; over = true; naming = false; if (focus) wantFocus = focus; drawTree(); };
  input.addEventListener("keydown", async e => {
    e.stopPropagation();
    if (e.isComposing || e.keyCode === 229 || working) return; // Enter that only finishes a Korean letter
    if (e.key === "Escape") end(back);
    if (e.key !== "Enter") return;
    e.preventDefault();
    const name = input.value.trim();
    if (!name || name === value) { end(back); return; }
    working = true;
    const err = await done(name).catch(e => e.message);
    working = false;
    if (err) { notice(err); input.classList.add("wrong"); input.focus(); if (document.activeElement !== input) end(); } else end(after?.(name));
  });
  input.addEventListener("blur", () => { if (!working) end(); });
}
let adding = false;
async function addNode(id, path, dir) {
  if (naming || adding) return;
  adding = true;
  if (path !== top.path) unfolded.add(path);
  await drawTree();
  adding = false;
  const home = path === top.path ? $("tree") : [...$("tree").querySelectorAll(".node")].find(b => b.path === path)?.parentElement;
  const list = home?.querySelector("ul");
  if (!list) return;
  typeName(box => { const li = el("li"); box.style.setProperty("--deep", list.querySelector(".node")?.style.getPropertyValue("--deep") || (home.querySelector(".node")?.style.getPropertyValue("--deep") ?? -1) - -1); li.append(box); list.prepend(li); box.scrollIntoView({ block: "nearest" }); },
    "", dir ? "New folder name" : "New file name", async name => {
      const r = await call("create", { id, name, dir });
      if (r.err) return r.err;
      if (dir) unfolded.add(pathIn(path, name));
      else setTimeout(async () => opened(await call("openNode", { id: r.id })));
    }, path, name => dir ? pathIn(path, name) : null);
}
const inPath = (path, folder) => path === folder || !!path?.startsWith(folder + "/");
function renameNode(b) {
  b = !naming && nodes().find(n => n.path === b.path); // the tree may have been drawn again since
  if (!b) return;
  const from = b.path, to = name => pathIn(b.parentPath, name);
  typeName(box => { box.style.setProperty("--deep", b.style.getPropertyValue("--deep")); b.replaceWith(box); }, b.node.name, "New name", async name => {
    const r = await call("rename", { id: b.node.id, name });
    if (r.err) return r.err;
    for (const m of r.moved || []) {
      const d = docs.find(d => d.fid === m.fid);
      if (!d) continue;
      const old = forName(d.name);
      d.dir = m.dir; d.name = m.name;
      if (forName(d.name) !== old) setLang(d, forName(d.name));
    }
    for (const d of docs) if (inPath(d.via, from)) d.via = to(name) + d.via.slice(from.length);
    for (const p of [...unfolded]) if (inPath(p, from)) { unfolded.delete(p); unfolded.add(to(name) + p.slice(from.length)); }
    render();
  }, from, to);
}
const trashNode = b => guarded(async () => {
  const has = await call("inside", { id: b.node.id });
  if (has.err) { notice(has.err); drawTree(); return; }
  const gone = docs.filter(d => has.fids?.includes(d.fid)), before = new Map(gone.map(d => [d, text(d)]));
  const all = nodes(), at = all.findIndex(n => n.path === b.path); // while the entry is still there
  const next = (all.slice(at + 1).find(n => !inPath(n.path, b.path)) || all[at - 1])?.path;
  const r = await call("trash", { id: b.node.id, unsaved: gone.filter(isDirty).length });
  if (r.cancel) { focusNode(b.path); return; }
  if (r.err) { await ask("Could not move it", r.err, ["OK"]); return; }
  let kept = 0;
  for (const d of gone) {
    if (!docs.includes(d)) continue;
    call("close", { fid: d.fid });
    if (!text(d).eq(before.get(d))) { // typed while the file was on its way
      Object.assign(d, { fid: 0, dir: "", saved: Text.empty, via: null });
      sendDraft(d);
      kept++;
      continue;
    }
    clearTimeout(d.draftTimer);
    call("draft", { key: d.key, clean: true });
    docs.splice(docs.indexOf(d), 1);
  }
  if (!docs.length) { untitled = 0; addDoc({}); }
  for (const p of panes) if (!p.preview && !docs.includes(p.doc)) show(p, docs[0]);
  unfolded.delete(b.path);
  notice(kept ? `Moved ${b.node.name} to the Trash. What you typed meanwhile is in a new document` : `Moved ${b.node.name} to the Trash`);
  wantFocus = next || top.path; // the top has no entry, so that means the text
  render(); schedulePreview(0); drawTree();
});
function nodeMenu(x, y, b) {
  closeMenu();
  const menu = el("div", "menu"), folder = b?.node.dir ? [b.node.id, b.path] : b ? [b.parentId, b.parentPath] : [top.id, top.path];
  menu.id = "menu"; menu.setAttribute("role", "menu");
  const add = (label, key, run) => { const i = el("button", "", label); i.setAttribute("role", "menuitem"); if (key) i.append(el("kbd", "", key)); i.addEventListener("click", () => { closeMenu(); run(); }); menu.append(i); };
  add("New File", "", () => addNode(...folder, false));
  add("New Folder", "", () => addNode(...folder, true));
  if (b && !bridge.call) { menu.append(el("hr")); add("Rename", "F2", () => renameNode(b)); add("Move to Trash", "⌘⌫", () => trashNode(b)); }
  document.body.append(menu);
  menu.style.left = Math.min(x, innerWidth - menu.offsetWidth - 8) + "px";
  menu.style.top = Math.min(y, innerHeight - menu.offsetHeight - 8) + "px";
  menu.querySelector("button").focus();
  menu.addEventListener("keydown", e => {
    const all = [...menu.querySelectorAll("button")], i = all.indexOf(document.activeElement);
    if (e.key === "Escape") { closeMenu(); (b || editPane().view).focus(); }
    else if (e.key === "ArrowDown") all[(i + 1) % all.length].focus();
    else if (e.key === "ArrowUp") all[(i + all.length - 1) % all.length].focus();
    else return;
    e.preventDefault();
  });
}
const closeMenu = () => $("menu")?.remove();
addEventListener("mousedown", e => { if (!e.target.closest("#menu")) closeMenu(); }, true);
addEventListener("blur", closeMenu);
$("tree").addEventListener("contextmenu", e => {
  if (e.target.closest("input")) return;
  e.preventDefault();
  if (top && !naming) nodeMenu(e.clientX, e.clientY, e.target.closest(".node"));
});

function markTree() {
  const path = shown(current()), fresh = path !== marked;
  for (const b of $("tree").querySelectorAll(".node")) {
    const on = b.path === path;
    if (on && fresh) { b.scrollIntoView({ block: "nearest" }); marked = path; } // otherwise leave the scroll position alone
    b.classList.toggle("on", on);
    if (on) b.setAttribute("aria-current", "true"); else b.removeAttribute("aria-current");
  }
}
function showSide(on) {
  if (!on && $("tree").contains(document.activeElement)) editPane().view.focus();
  document.body.classList.toggle("noside", !on);
  $("side").setAttribute("aria-pressed", String(on));
  drawTree();
  panes.forEach(p => p.view?.requestMeasure());
}
$("tree").addEventListener("keydown", e => {
  const all = [...$("tree").querySelectorAll(".node")], b = e.target.closest(".node"), fold = b?.getAttribute("aria-expanded");
  if (!b) return;
  if ((e.key.length === 1 && e.key !== " " || e.keyCode === 229) && !e.metaKey && !e.ctrlKey) { // typing belongs in the text
    if (shown(current()) === b.path) editPane().view.focus();
    return;
  }
  if (e.key === "F2" && !bridge.call) renameNode(b); // browsers can neither rename nor use the Trash
  else if (e.key === "Backspace" && e.metaKey && !bridge.call) trashNode(b);
  else if (e.key === "ArrowDown") all[all.indexOf(b) + 1]?.focus();
  else if (e.key === "ArrowUp") all[all.indexOf(b) - 1]?.focus();
  else if (e.key === "ArrowRight" && fold === "false" || e.key === "ArrowLeft" && fold === "true") b.click();
  else if (e.key === "ArrowLeft") b.closest("ul").parentElement.querySelector(".node")?.focus();
  else return;
  e.preventDefault();
});
const sideWidth = px => { const w = Math.min(480, Math.max(120, px)); document.documentElement.style.setProperty("--side", w + "px"); try { localStorage.setItem("sideWidth", w); } catch {} };
$("edge").addEventListener("pointerdown", e => { e.target.setPointerCapture(e.pointerId); e.preventDefault(); });
$("edge").addEventListener("pointermove", e => { if (e.target.hasPointerCapture(e.pointerId)) sideWidth(e.clientX); });
addEventListener("focus", () => drawTree()); // files may have come or gone meanwhile

// ---------- finder ----------
// One small list for files (⌘P) and languages (⌘L): type a few letters, Enter picks.
let finder = null;
const plain = s => s.normalize("NFC").toLowerCase();
// Smaller is better; null when the letters do not appear in this order.
function score(want, { name, path, exact }) {
  if (exact?.includes(want)) return -1;
  const n = plain(name), at = n.indexOf(want);
  if (at >= 0) return (at ? 100 : 0) + n.length / 100;
  const p = plain(path), in_ = p.indexOf(want);
  if (in_ >= 0) return 200 + p.length / 100;
  let i = -1, gaps = 0;
  for (const c of want) { const j = p.indexOf(c, i + 1); if (j < 0) return null; if (i >= 0) gaps += j - i - 1; i = j; }
  return 300 + gaps + p.length / 100;
}
// The places in the path that score() matched, to show why an entry is in the list.
const nameAt = ({ name, path }) => plain(path).endsWith(plain(name)) ? plain(path).length - plain(name).length : 0; // languages start with the name
function places(want, f) {
  const p = plain(f.path), n = plain(f.name), start = nameAt(f);
  if (!want || !p.startsWith(n, start)) return [];
  let at = n.indexOf(want);
  at = at >= 0 ? start + at : p.indexOf(want);
  if (at >= 0) return Array.from({ length: want.length }, (_, i) => at + i);
  const out = []; let i = -1;
  for (const c of want) { i = p.indexOf(c, i + 1); if (i < 0) return []; for (let k = 0; k < c.length; k++) out.push(i + k); }
  return out;
}
function showMatch(box, text, from, hits) { // text stands at from in the path
  const t = text.normalize("NFC");
  if (t.toLowerCase().length !== t.length) { box.textContent = text; return box; } // the places would not fit
  let at = 0;
  for (let i = 0; i < t.length; i++) {
    if (!hits.includes(from + i)) continue;
    let end = i + 1;
    while (end < t.length && hits.includes(from + end)) end++;
    box.append(t.slice(at, i), el("mark", "", t.slice(i, end)));
    at = end; i = end - 1;
  }
  box.append(t.slice(at));
  return box;
}
function closeFinder(back = true) {
  if (!finder) return;
  const box = finder;
  finder = null;
  box.remove();
  if (back) editPane().view.focus();
}
function openFinder(kind, label, items) { // items: { name, path (searched), key, exact, note, icon, run }
  const again = finder?.kind === kind;
  closeFinder();
  if (again) return;
  closeMenu();
  const box = el("div"), input = el("input"), list = el("div");
  let found = [], at = 0, moved = false, filled = null;
  box.id = "finder"; box.kind = kind; list.id = "found";
  input.placeholder = label; input.spellcheck = false;
  for (const [k, v] of Object.entries({ role: "combobox", "aria-label": label, "aria-expanded": "true", "aria-controls": "found", autocomplete: "off" })) input.setAttribute(k, v);
  list.setAttribute("role", "listbox"); list.setAttribute("aria-label", label);
  const mark = to => {
    at = to;
    [...list.children].forEach((r, i) => { r.classList.toggle("on", i === at); r.setAttribute?.("aria-selected", String(i === at)); });
    if (found[at]) { input.setAttribute("aria-activedescendant", "found" + at); list.children[at].scrollIntoView({ block: "nearest" }); }
    else input.removeAttribute("aria-activedescendant");
  };
  const fill = () => {
    const want = plain(input.value.trim());
    filled = input.value; moved = false;
    found = want ? items.map(i => [score(want, i), i]).filter(x => x[0] != null).sort((a, b) => a[0] - b[0]).map(x => x[1]) : items;
    found = found.slice(0, 100);
    list.replaceChildren(...found.map((f, i) => {
      const row = el("div", "row"); row.id = "found" + i; row.setAttribute("role", "option");
      if (f.icon) row.append(f.icon());
      const hits = places(want, f), note = f.note || "";
      row.append(showMatch(el("span"), f.name, nameAt(f), hits),
        showMatch(el("small"), note, 0, plain(f.path).startsWith(plain(note) + "/") ? hits : []));
      row.addEventListener("mousedown", e => { e.preventDefault(); pick(i); });
      return row;
    }));
    if (!found.length) list.append(el("p", "", box.busy ? "Searching" : "Nothing found"));
    mark(0);
  };
  const pick = i => { const f = found[i]; if (f) { closeFinder(); trying(f.run); } };
  const typed = () => { if (input.value !== filled) fill(); };
  input.addEventListener("input", typed); input.addEventListener("change", typed); // change comes from undo
  input.addEventListener("keydown", e => {
    if (e.isComposing || e.keyCode === 229) return; // still writing a Korean letter
    if (e.key === "Escape") closeFinder();
    else if (e.key === "Enter") pick(at);
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { if (found.length) { moved = true; mark((at + (e.key === "ArrowDown" ? 1 : found.length - 1)) % found.length); } }
    else if (e.key !== "Tab") return;
    e.preventDefault(); e.stopPropagation();
  });
  input.addEventListener("blur", () => { if (document.hasFocus() && finder === box) closeFinder(false); });
  box.append(input, list);
  document.body.append(box);
  finder = box;
  fill();
  input.focus();
  return { box, set: more => { if (finder !== box) return; items = more; const keep = moved && found[at]?.key; fill(); const i = keep ? found.findIndex(f => f.key === keep) : -1; if (i > 0) { moved = true; mark(i); } } };
}
// Not "guarded": a slow folder must not hold up saving.
const trying = async f => { try { await f(); } catch (e) { notice("Could not finish: " + e.message); } };
function findFile() {
  const base = top?.path, relative = p => top && inPath(p, base === "/" ? "" : base) ? p.slice(base === "/" ? 1 : base.length + 1) : "";
  const cur = current(), tabs = [...docs].sort((a, b) => (a === cur) - (b === cur) || (b.used || 0) - (a.used || 0)) // the file used before this one comes first
    .map(d => ({ name: d.name, path: relative(shown(d)) || d.name, key: d, note: "Open", icon: () => iconFor(d.name, false), run: () => { if (docs.includes(d)) { openInPane(d); follow(d); } else notice(`${d.name} is already closed`); } }));
  const f = openFinder("file", "File name", tabs);
  if (!f || !top) return;
  const { id, picked } = top;
  f.box.busy = true;
  trying(async () => {
    let r = {};
    try { r = await call("files", { id, force: picked }); } catch (e) { r.err = e.message; }
    f.box.busy = false;
    if (r.err && finder === f.box) notice("Could not search the folder: " + r.err);
    const have = new Set(docs.flatMap(d => [shown(d), pathOf(d)]));
    f.set([...tabs, ...(r.entries || []).map(e => ({ ...e, key: pathIn(base, e.rel) })).filter(e => !have.has(e.key)).map(e => ({
      name: e.name, path: e.rel, key: e.key, note: e.rel.slice(0, -e.name.length - 1), icon: () => iconFor(e.name, false),
      run: async () => { const d = opened(await call("openNode", { id: e.id })); if (d) { d.via = e.key; markTree(); } },
    }))]);
    if (finder !== f.box) return;
    if (r.flat) notice("Folders inside your home folder are not searched. Press ⌘O to open one");
    else if (r.more) notice("The folder is large, so only some files are searched");
  });
}
function findLang() {
  const d = current();
  openFinder("lang", "Language name or extension", [d.lang, ...LANGS.filter(l => l !== d.lang)].map(l => ({ name: l.name, path: [l.name, l.id, ...l.ext].join(" "), key: l, exact: [l.id, ...l.ext], note: l === d.lang ? "Current" : "." + l.ext[0], run: () => setLang(d, l) })));
}
addEventListener("keydown", e => { // ⌘1 to ⌘8 go to that tab, ⌘9 to the last one
  if (!e.metaKey || e.shiftKey || e.altKey || e.ctrlKey || !/^Digit[1-9]$/.test(e.code)) return;
  const d = e.code === "Digit9" ? docs.at(-1) : docs[e.code.at(-1) - 1];
  e.preventDefault();
  if (d) { closeFinder(false); openInPane(d); }
}, true);

let size = 14;
try { size = Number(localStorage.getItem("size")) || 14; } catch {}
function zoom(to) {
  size = Math.min(32, Math.max(10, to));
  document.documentElement.style.setProperty("--size", size + "px");
  try { localStorage.setItem("size", size); } catch {}
  panes.forEach(p => p.view?.requestMeasure());
}

// WebKit keeps one undo history for the whole page, the text included. So the name
// and search fields have their own, and undo in a field never reaches the text.
const fields = new WeakMap();
const field = e => e?.matches?.("input:not([type=checkbox])") ? e : null;
addEventListener("focusin", e => { const f = field(e.target); if (f && fields.get(f)?.now !== f.value) fields.set(f, { past: [], next: [], now: f.value }); });
addEventListener("input", e => { const h = fields.get(e.target); if (h) { h.past.push(h.now); h.next = []; h.now = e.target.value; } }, true);
function undoField(f, from, to) {
  const h = fields.get(f);
  if (!h?.[from].length) return;
  h[to].push(h.now);
  f.value = h.now = h[from].pop();
  f.dispatchEvent(new Event("change", { bubbles: true })); // the search panel listens to this
}
const undoIn = (from, to, run) => () => { const f = field(document.activeElement); if (f) undoField(f, from, to); else run(current().views[0]); };
const commands = {
  new: () => openInPane(addDoc({})),
  open: () => guarded(async () => opened(await call("openDialog"))),
  save: () => guarded(() => save(current())),
  saveAs: () => guarded(() => save(current(), true)),
  close: () => closeDoc(current()),
  quit,
  undo: undoIn("past", "next", undo),
  redo: undoIn("next", "past", redo),
  format: formatCode,
  find: () => openSearchPanel(editPane().view),
  preview: () => setSecond("preview"),
  split: () => setSecond("edit"),
  side: () => showSide(!sideOn()),
  findFile, findLang,
  other: () => { if (panes[1]) { activate(active === panes[0] ? panes[1] : panes[0]); (active.view || active.md).focus(); } },
  next: () => openInPane(docs[(docs.indexOf(current()) + 1) % docs.length]),
  prev: () => openInPane(docs[(docs.indexOf(current()) + docs.length - 1) % docs.length]),
  bigger: () => zoom(size + 1), smaller: () => zoom(size - 1), actual: () => zoom(14),
};
window.LE = { run: name => commands[name]?.(), opened };

$("bar").addEventListener("mousedown", e => {
  if (e.button === 0 && !e.target.closest("button, .tab")) { e.preventDefault(); call("grab"); }
});
for (const id of ["new", "open", "save", "preview", "split", "side", "format"]) $(id).addEventListener("click", commands[id]);
$("problems").addEventListener("click", () => { const v = editPane().view; v.focus(); nextDiagnostic(v); });
for (const l of LANGS) { const o = el("option", "", l.name); o.value = l.id; $("lang").append(o); }
call("theme", {}).then(r => { $("theme").value = r.mode || ""; });
$("theme").addEventListener("change", e => { call("theme", { mode: e.target.value }); editPane().view.focus(); });
$("lang").addEventListener("change", e => { setLang(current(), byId(e.target.value)); editPane().view.focus(); });
addEventListener("dragover", e => e.preventDefault());
addEventListener("drop", e => { if (e.dataTransfer?.files.length) e.preventDefault(); });

$("tabs").addEventListener("scroll", edges, { passive: true });
addEventListener("resize", edges);
zoom(size);
panes.push(makePane());
active = panes[0];
$("panes").append(panes[0].root);
openInPane(addDoc({}));
try { const w = Number(localStorage.getItem("sideWidth")); if (w) sideWidth(w); } catch {}
showSide(true); // every window starts with it
call("ready").then(list => { opened(list); call("restored"); });
