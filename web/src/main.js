import { EditorState, Text, Compartment, Annotation, Prec } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine, highlightActiveLineGutter, highlightSpecialChars, placeholder, rectangularSelection } from "@codemirror/view";
import { history, historyKeymap, defaultKeymap, indentWithTab, undo, redo } from "@codemirror/commands";
import { syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching, foldGutter, foldKeymap, indentUnit, syntaxTree, syntaxTreeAvailable, language, DocInput } from "@codemirror/language";
import { autocompletion, acceptCompletion, selectedCompletion, closeBrackets, closeBracketsKeymap, startCompletion, closeCompletion, moveCompletionSelection } from "@codemirror/autocomplete";
import { linter, lintGutter, nextDiagnostic, forEachDiagnostic } from "@codemirror/lint";
import { search, searchKeymap, highlightSelectionMatches, openSearchPanel } from "@codemirror/search";
import { tags as t } from "@lezer/highlight";
import temml from "temml";
import { LANGS, byId, forName, markdownCommands } from "./langs.js";
import { tableMove } from "./slash.js";
import { iconFor, newFile, newFolder } from "./icons.js";

const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

// ---------- bridge to Go ----------
async function call(method, params = {}) {
  const body = JSON.stringify(params);
  const native = window.webkit?.messageHandlers?.le;
  const raw = native ? await native.postMessage({ m: method, p: body })
    : await (await fetch("/call/" + method, { method: "POST", body })).text();
  return JSON.parse(raw);
}

// ---------- documents ----------
// doc: { fid (0 = not on disk), name, dir, lang, state, saved, views[] }
const docs = [];
let untitled = 0, lastKey = 0;
const panes = []; // { root, body, title, preview, doc, view }
let active = null;
const synced = Annotation.define();

const isDirty = d => !text(d).eq(d.saved);
const live = d => d.views[0]?.state || d.state;
const text = d => live(d).doc;

function addDoc({ fid = 0, name, dir = "", text = "" }) {
  const d = { key: ++lastKey, fid, dir, name: name || (++untitled === 1 ? "제목 없음" : `제목 없음 ${untitled}`), views: [], langBox: new Compartment() };
  d.lang = name ? forName(name) : byId("markdown");
  d.state = EditorState.create({ doc: text, extensions: extensions(d) });
  d.saved = d.state.doc;
  docs.push(d);
  return d;
}

// ---------- editor setup ----------
const style = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--kw)" },
  { tag: [t.string, t.special(t.string), t.regexp, t.attributeValue], color: "var(--str)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--num)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.definition(t.propertyName), t.attributeName], color: "var(--fn)" },
  { tag: [t.typeName, t.className, t.tagName, t.namespace], color: "var(--type)" },
  { tag: [t.comment, t.meta, t.processingInstruction], color: "var(--com)" },
  { tag: t.heading, color: "var(--ink)", fontWeight: "700" },
  { tag: t.strong, fontWeight: "700" }, { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.link, t.url], color: "var(--link)" },
  { tag: t.monospace, color: "var(--type)" },
]);
const theme = EditorView.theme({
  "&": { color: "var(--ink)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
  ".cm-content": { padding: "8px 0 40vh", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 16px 0 6px" },
  ".cm-cursor": { borderLeft: "2px solid var(--ink)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--soft)", border: "0" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--row) 70%, transparent)" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ink)" },
  ".cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground": { backgroundColor: "var(--select)" },
  ".cm-selectionMatch, .cm-searchMatch": { backgroundColor: "color-mix(in srgb, var(--lamp) 30%, transparent)" },
  ".cm-searchMatch-selected": { backgroundColor: "color-mix(in srgb, var(--lamp) 70%, transparent)" },
  "&.cm-focused .cm-matchingBracket": { backgroundColor: "color-mix(in srgb, var(--lamp) 45%, transparent)" },
  ".cm-placeholder": { color: "var(--soft)", fontFamily: "var(--ui)", opacity: ".6" },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 1px 0 6px", minWidth: "16px" },
  ".cm-foldGutter .cm-gutterElement": { padding: "0", width: "11px" },
  ".cm-gutter-lint": { width: "10px" },
  ".cm-gutter-lint .cm-gutterElement": { padding: "0", display: "flex", alignItems: "center" },
  ".cm-lint-marker": { width: "8px", height: "8px" },
  ".cm-lint-marker-error": { content: "normal", backgroundColor: "var(--bad)", borderRadius: "50%" },
  ".cm-tooltip": { backgroundColor: "var(--lit)", color: "var(--ink)", border: "1px solid var(--line)", borderRadius: "8px", overflow: "hidden", boxShadow: "0 6px 20px rgb(0 0 0 / .2)" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--ui)", minWidth: "min(290px, 95vw)", maxWidth: "min(340px, 95vw)", maxHeight: "min(440px, 60vh)", padding: "4px" },
  ".cm-tooltip-autocomplete > ul > li": { display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: "16px", padding: "4px 8px !important", lineHeight: "1.4", borderRadius: "5px" },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "color-mix(in srgb, var(--lamp) 28%, var(--lit)) !important", color: "var(--ink) !important" },
  ".cm-completionLabel": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-completionDetail": { flex: "none", marginLeft: "auto", fontFamily: "var(--mono)", fontSize: ".9em", fontStyle: "normal", color: "var(--soft)" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  ".cm-diagnostic": { padding: "8px 12px", borderLeft: "0", fontFamily: "var(--ui)", fontSize: "13px" },
  ".cm-lintRange-error": { backgroundImage: "none", textDecoration: "underline wavy var(--bad) 1.5px", textUnderlineOffset: "3px" },
  ".cm-lintPoint:after": { borderBottomColor: "var(--bad)" },
  ".cm-panels": { backgroundColor: "var(--bar)", color: "var(--ink)", border: "0" },
  ".cm-panel.cm-search": { display: "grid", gridTemplateColumns: "minmax(120px, 240px) repeat(6, max-content)", position: "relative", maxWidth: "680px", alignItems: "center", gap: "6px 8px", padding: "8px 38px 8px 12px", fontFamily: "var(--ui)", fontSize: "13px" },
  ".cm-panel.cm-search br": { display: "none" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "0" },
  ".cm-panel.cm-search .cm-textfield": { minWidth: "0", width: "100%" },
  ".cm-panel.cm-search label": { display: "flex", alignItems: "center", gap: "4px", fontSize: "13px" },
  ".cm-panel.cm-search .cm-textfield[name=replace]": { gridArea: "2 / 1" },
  ".cm-panel.cm-search button[name=replace]": { gridArea: "2 / 2 / auto / span 2", justifySelf: "start" },
  ".cm-panel.cm-search button[name=replaceAll]": { gridArea: "2 / 2 / auto / span 6", justifySelf: "start", marginLeft: "66px" },
  ".cm-panel.cm-search [name=close]": { fontSize: "18px", width: "28px", right: "6px", top: "6px" },
  ".cm-textfield": { backgroundColor: "var(--lit)", border: "1px solid var(--line)", borderRadius: "6px", fontSize: "13px", padding: "4px 8px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--lit)", border: "1px solid var(--line)", borderRadius: "6px", fontSize: "13px", padding: "4px 10px" },
});
const phrases = EditorState.phrases.of({
  "Find": "찾기", "Replace": "바꾸기", "next": "다음", "previous": "이전", "all": "모두 선택", "match case": "Aa", "regexp": ".*", "by word": "단어",
  "replace": "바꾸기", "replace all": "모두 바꾸기", "close": "닫기", "current match": "현재 결과", "on line": "줄", "replaced match on line $": "$줄에서 바꿈", "replaced $ matches": "$개 바꿈",
  "Completions": "자동완성", "Diagnostics": "문법 오류", "No diagnostics": "문법 오류 없음", "Fold line": "접기", "Unfold line": "펼치기", "folded code": "접힌 코드", "unfold": "펼치기",
});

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
  if (!tree) return null;
  const out = [];
  tree.iterate({ enter(n) {
    if (out.length >= 100) return false;
    const missing = n.name === "MissingCloseTag";
    if (!n.type.isError && !missing && n.name !== "MismatchedCloseTag") return;
    if (missing) {
      const tag = n.node.parent?.firstChild, name = tag?.getChild("TagName"), label = name ? state.sliceDoc(name.from, name.to) : "";
      if (!tag || (lang.id !== "xml" && OPTIONAL.has(label.toLowerCase()))) return;
      out.push({ from: tag.from, to: tag.to, severity: "error", message: `<${label}>를 닫는 태그가 없습니다` });
      return;
    }
    let { from, to } = n, message;
    const openTag = n.node.parent?.name === "Element" && n.node.parent.getChild("OpenTag"), tagName = openTag && openTag.getChild("TagName");
    if (tagName && from === to) {
      out.push({ from: openTag.from, to: openTag.to, severity: "error", message: `<${state.sliceDoc(tagName.from, tagName.to)}>를 닫는 태그가 없습니다` });
      return false;
    }
    const got = state.sliceDoc(from, Math.min(to, from + 20)).trim().split("\n")[0];
    const parent = n.node.parent, first = parent?.firstChild, open = first && first.to - first.from === 1 && state.sliceDoc(first.from, first.to);
    if (n.name === "MismatchedCloseTag") message = `짝이 맞지 않는 닫는 태그: ${got}`;
    else if (PAIR[open] && !parent.getChild(PAIR[open])) { message = `'${open}'를 닫는 '${PAIR[open]}'가 없습니다`; from = first.from; to = first.to; }
    else message = got ? `여기에 올 수 없는 코드: ${got}` : "이 위치에 빠진 코드가 있습니다";
    if (from === to) from = Math.max(state.doc.lineAt(from).from, from - 1);
    if (!out.some(o => o.from === from && o.to === to)) out.push({ from, to, severity: "error", message });
    return false;
  } });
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
  const list = big ? [] : lang.check === "native" ? await nativeErrors(state, lang.id) : await treeErrors(view, state, lang);
  if (list && d.views.includes(view)) { d.checked = { doc: state.doc, big }; setTimeout(renderStatus); }
  return list || [];
}, { delay: 350 })];

function langExtensions(lang, d) {
  const support = lang.make ? lang.make() : [];
  return [
    support,
    lang.check ? checker(lang, d) : [],
    lang.words ? EditorState.languageData.of(() => [{ autocomplete: wordSource(lang) }]) : [],
    lang.id === "markdown" ? EditorState.languageData.of(() => [{ autocomplete: markdownCommands }]) : [],
    indentUnit.of(["go", "c", "cpp"].includes(lang.id) ? "\t" : ["python", "java", "rust", "php", "csharp", "kotlin", "swift"].includes(lang.id) ? "    " : "  "),
    ["markdown", "text"].includes(lang.id) ? EditorView.lineWrapping : [],
  ];
}

function extensions(d) {
  return [
    keys, lineNumbers(), foldGutter(), highlightSpecialChars(), history(), drawSelection(), EditorView.cursorScrollMargin.of({ x: 5, y: 60 }), indentOnInput(), bracketMatching(), closeBrackets(),
    rectangularSelection(), highlightActiveLine(), highlightActiveLineGutter(), highlightSelectionMatches(), search({ top: true }),
    autocompletion({ defaultKeymap: false, icons: false, interactionDelay: 0, activateOnTypingDelay: 50 }),
    keymap.of([...closeBracketsKeymap, ...searchKeymap, ...historyKeymap, ...foldKeymap, indentWithTab, ...defaultKeymap]),
    syntaxHighlighting(style), theme, phrases, EditorState.tabSize.of(4),
    placeholder("내용을 쓰거나 ⌘O로 파일을 여세요. ⌘P는 파일 찾기, ⌘L은 언어 선택"),
    EditorView.contentAttributes.of({ "aria-label": "편집기", spellcheck: "false", autocorrect: "off", autocapitalize: "off" }),
    d.langBox.of(langExtensions(d.lang, d)),
    EditorView.updateListener.of(u => {
      const from = u.view;
      for (const tr of u.transactions) {
        if (!tr.docChanged || tr.annotation(synced)) continue;
        for (const v of d.views) if (v !== from) v.dispatch({ changes: tr.changes, annotations: synced.of(true) });
      }
      if (u.transactions.some(t => t.isUserEvent("input") || t.isUserEvent("delete"))) tuck();
      if (u.docChanged) { chosen = false; renderTabs(); schedulePreview(); queueDraft(d); }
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
      p.md = el("article", "md"); p.md.tabIndex = 0; p.md.setAttribute("aria-label", "미리보기");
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
  d.setAttribute("role", "separator"); d.setAttribute("aria-orientation", "vertical"); d.setAttribute("aria-label", "화면 비율 조절");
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
    if (d.lang.id !== "markdown") { p.md.replaceChildren(el("p", "none", "Markdown 파일을 선택하면 여기에 미리보기가 나옵니다.")); return; }
    let html;
    rendering = true;
    try { html = (await call("render", { fid: d.fid, text: text(d).toString() })).html; } finally { rendering = false; }
    if (again) { again = false; schedulePreview(0); }
    if (panes[1] !== p || panes[0].doc !== d) return;
    p.md.innerHTML = html; // goldmark output with raw HTML and script URLs removed; the CSP blocks inline script as well
    renderMath(p.md);
    const remote = [...p.md.querySelectorAll("img[data-src]")], load = () => { d.remote = true; remote.forEach(i => { i.src = i.dataset.src; }); };
    if (d.remote) load();
    else if (remote.length) {
      const b = el("button", "remote", `외부 이미지 ${remote.length}개 불러오기`);
      b.addEventListener("click", () => { load(); b.remove(); });
      p.md.prepend(b);
    }
    syncScroll(panes[0]);
  }, wait);
}
let mathCache = new Map(); // so typing does not typeset every formula again
const MACROS = /\\(?:[egx]?def|(?:future)?let|global|long|(?:re|provide)?(?:new)?command|DeclareMathOperator)(?![a-zA-Z])/;
function renderMath(root) {
  const used = new Map();
  for (const box of root.querySelectorAll(".math")) {
    const tex = box.textContent, display = box.classList.contains("display"), key = display + tex;
    let done = used.get(key) || mathCache.get(key);
    if (!done) {
      done = el("span");
      // A few short macros can grow into megabytes, so formulas that define any stay as text.
      try { if (MACROS.test(tex)) throw new Error("사용자 정의 매크로는 지원하지 않습니다"); temml.render(tex, done, { displayMode: display, trust: false, throwOnError: true, errorColor: "#e5534b", maxExpand: 500, maxSize: [20, 200] }); }
      catch (e) { done.className = "bad"; done.textContent = tex.trim(); done.title = "수식 오류: " + e.message; }
      done.querySelectorAll("[id]").forEach(e => e.removeAttribute("id")); // \\label must not take the ids of the app
    }
    used.set(key, done);
    box.replaceChildren(done.cloneNode(true));
  }
  mathCache = used;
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
  else notice("파일 링크는 ⌘O로 열어 주세요");
}

// ---------- chrome ----------
function render() { renderTabs(); renderPanes(); renderStatus(); }
function renderPanes() {
  $("panes").classList.toggle("two", panes.length > 1);
  for (const p of panes) {
    p.root.classList.toggle("lit", p === active);
    p.title.textContent = p.preview ? "미리보기" : p.doc.name;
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
    tab.title = d.dir ? d.dir + "/" + d.name : "아직 저장하지 않은 파일";
    tab.classList.toggle("on", on); tab.classList.toggle("dirty", dirty);
    tab.setAttribute("aria-selected", String(on));
    tab.firstChild.textContent = d.name;
    tab.lastChild.setAttribute("aria-label", `${d.name} 닫기${dirty ? " (저장 안 됨)" : ""}`);
  });
  markTree();
}
function renderStatus() {
  const d = current(), v = editPane().view, s = v.state, head = s.selection.main.head, line = s.doc.lineAt(head);
  $("pos").textContent = `${line.number}줄 ${head - line.from + 1}칸`;
  $("lang").value = d.lang.id;
  let n = 0, first = null;
  forEachDiagnostic(s, (x, from) => { n++; if (!first || from < first.from) first = { from, msg: x.message }; });
  const b = $("problems");
  b.classList.toggle("bad", n > 0);
  b.disabled = !n;
  b.textContent = n ? `문법 오류 ${n}개: ${s.doc.lineAt(first.from).number}줄, ${first.msg}` : d.lang.check ? (d.checked?.doc !== s.doc ? "문법 검사 중" : d.checked.big ? "파일이 커서 문법 검사를 하지 않음" : "문법 오류 없음") : d.lang.id === "markdown" || d.lang.id === "text" ? "" : "문법 검사를 지원하지 않는 언어";
}
let noticeTimer;
function notice(msg) {
  $("notice").textContent = msg;
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => $("notice").textContent = "", 5000);
}
function setLang(d, lang) {
  d.lang = lang; d.checked = null;
  const effects = d.langBox.reconfigure(langExtensions(lang, d));
  if (d.views.length) d.views.forEach(v => v.dispatch({ effects }));
  else d.state = d.state.update({ effects }).state;
  schedulePreview(0); renderStatus();
}

// ---------- files ----------
const ask = (title, detail, buttons) => call("confirm", { title, detail, buttons });

function opened(list) {
  let last;
  for (const f of list || []) {
    if (f.top) { setTop(f.top, true); continue; }
    if (f.err) { ask("파일을 열지 못했습니다", f.err, ["확인"]); continue; }
    const have = f.fid && docs.find(d => d.fid && d.dir === f.dir && d.name === f.name);
    if (have) { if (have.fid !== f.fid) call("close", { fid: f.fid }); last = have; continue; }
    last = addDoc(f);
    if (f.lang) setLang(last, byId(f.lang));
    if (f.draft != null) {
      last.state = last.state.update({ changes: { from: 0, to: last.state.doc.length, insert: f.draft } }).state;
      sendDraft(last);
      notice("화면이 다시 시작되어 열린 파일과 저장하지 않은 내용을 복원했습니다");
    }
    if (f.new) notice(`새 파일입니다. 저장하면 ${f.dir}/${f.name}에 만들어집니다`);
    if (f.mixed) notice(`${f.name}: 줄바꿈 방식이 섞여 있어 저장하면 하나로 통일됩니다`);
  }
  if (!last) return;
  openInPane(last);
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
  if (docs.includes(d) && isDirty(d)) return call("draft", { key: d.key, fid: d.fid, name: d.name, lang: d.lang.id, text: text(d).toString() });
  return call("draft", { key: d.key, clean: true });
}
async function save(d, as) {
  const doc = text(d), content = doc.toString();
  let r;
  if (as || !d.fid) r = await call("saveDialog", { fid: d.fid, name: /\.[^.]+$/.test(d.name) || d.fid ? d.name : `${d.name}.${d.lang.ext?.[0] || "txt"}`, text: content });
  else {
    r = await call("save", { fid: d.fid, text: content });
    if (r.conflict) {
      const c = r.gone ? await ask(`${d.name} 파일이 없어졌습니다`, "다른 곳에서 지우거나 이름을 바꿨습니다. 저장하면 이 이름으로 다시 만듭니다.", ["취소", "다시 만들기"])
        : await ask(`${d.name} 파일이 다른 곳에서 바뀌었습니다`, "덮어쓰면 다른 곳에서 바뀐 내용이 사라집니다.", ["취소", "덮어쓰기"]);
      if (c !== 1) return false;
      r = await call("save", { fid: d.fid, text: content, force: true });
    }
  }
  if (r.cancel) return false;
  if (r.err) { await ask("저장하지 못했습니다", r.err, ["확인"]); return false; }
  d.saved = doc;
  if (r.fid) {
    const renamed = r.name !== d.name;
    Object.assign(d, { fid: r.fid, name: r.name, dir: r.dir, via: null });
    if (renamed && forName(r.name) !== d.lang) setLang(d, forName(r.name));
  }
  notice(`${d.name} 저장됨`);
  follow(d);
  queueDraft(d);
  render();
  return true;
}
async function mayDiscard(d) {
  if (!isDirty(d) || d.discard?.eq(text(d))) return true;
  openInPane(d);
  const c = await ask(`${d.name}의 변경 내용을 저장할까요?`, "저장하지 않으면 바뀐 내용이 사라집니다.", ["저장", "취소", "저장 안 함"]);
  if (c === 0) return await save(d) && mayDiscard(d); // asks again if more was typed while saving
  if (c === 2) d.discard = text(d);
  return c === 2;
}
let busy = false; // one dialog flow at a time
async function guarded(f) { if (busy) return; busy = true; try { return await f(); } catch (e) { notice("작업을 끝내지 못했습니다: " + e.message); } finally { busy = false; } }
const closeDoc = d => guarded(async () => {
  d.discard = null;
  if (!await mayDiscard(d)) return;
  queueDraft(d);
  if (docs.length === 1 && location.search === "?here") { call("quit"); return; } // like leaving vi
  const i = docs.indexOf(d);
  docs.splice(i, 1);
  if (d.fid) call("close", { fid: d.fid });
  if (!docs.length) { untitled = 0; addDoc({}); }
  const next = docs[Math.min(i, docs.length - 1)];
  for (const p of panes) if (!p.preview && p.doc === d) show(p, next);
  render(); schedulePreview(0); editPane().view.focus();
});
const quit = () => guarded(async () => {
  docs.forEach(d => { d.discard = null; });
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
  if (r.more) ul.append(el("p", "", `항목 ${r.more}개는 표시하지 않음`));
  return ul;
}
async function drawTree() {
  try { await redraw(); } catch (e) { notice("폴더를 표시하지 못했습니다: " + e.message); }
}
async function redraw() {
  const box = $("tree"), run = ++drawing;
  if (!sideOn() && !peeking() || naming) return;
  if (!top) { box.replaceChildren(el("p", "", "파일이나 폴더를 열면 여기에 폴더 구조가 보입니다.")); return; }
  const list = await branch(top.id, top.path, 0);
  if (run !== drawing || naming) return; // a newer one is on its way
  const head = el("header"), name = el("h2", "", top.name), at = document.activeElement, free = at === document.body || box.contains(at), // else the user has moved on to the text
    want = free && wantFocus, stay = free && at.path, y = box.scrollTop;
  name.title = top.path;
  head.append(name);
  for (const [label, icon, dir] of [["새 파일", newFile, false], ["새 폴더", newFolder, true]]) {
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
    if (err) { notice(err); input.classList.add("wrong"); input.focus(); if (!sideOn() && !peeking() || document.activeElement !== input) end(); } else end(after?.(name));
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
    "", dir ? "새 폴더 이름" : "새 파일 이름", async name => {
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
  typeName(box => { box.style.setProperty("--deep", b.style.getPropertyValue("--deep")); b.replaceWith(box); }, b.node.name, "새 이름", async name => {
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
  if (r.err) { await ask("옮기지 못했습니다", r.err, ["확인"]); return; }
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
  notice(kept ? `${b.node.name} 휴지통으로 옮김. 그동안 입력한 내용은 새 문서로 남겨 둠` : `${b.node.name} 휴지통으로 옮김`);
  wantFocus = next || top.path; // the top has no entry, so that means the text
  render(); schedulePreview(0); drawTree();
});
function nodeMenu(x, y, b) {
  closeMenu();
  const menu = el("div", "menu"), folder = b?.node.dir ? [b.node.id, b.path] : b ? [b.parentId, b.parentPath] : [top.id, top.path];
  menu.id = "menu"; menu.setAttribute("role", "menu");
  const add = (label, key, run) => { const i = el("button", "", label); i.setAttribute("role", "menuitem"); if (key) i.append(el("kbd", "", key)); i.addEventListener("click", () => { closeMenu(); run(); }); menu.append(i); };
  add("새 파일", "", () => addNode(...folder, false));
  add("새 폴더", "", () => addNode(...folder, true));
  if (b) { menu.append(el("hr")); add("이름 바꾸기", "F2", () => renameNode(b)); add("휴지통으로 이동", "⌘⌫", () => trashNode(b)); }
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
function showSide(on, keep = true) {
  slide(0);
  if (!on && $("tree").contains(document.activeElement)) editPane().view.focus();
  document.body.classList.toggle("noside", !on);
  $("side").setAttribute("aria-pressed", String(on));
  if (keep) try { localStorage.setItem("side", on ? "1" : "0"); } catch {}
  drawTree();
  panes.forEach(p => p.view?.requestMeasure());
}
// Typing hides the side bar. While it is hidden, it slides over the text as far as the
// mouse nears the left edge of the window. Once out, it stays under the mouse and slides
// back as the mouse moves away from it. A mouse that rests halfway opens or closes it.
const NEAR = 40, EDGE = 8, AWAY = 80; // px: starts to open, fully open, fully closed again
const calm = matchMedia("(prefers-reduced-motion: reduce)");
const peeking = () => document.body.classList.contains("peek");
const inUse = () => naming || adding || !!$("menu"); // the side bar must stay as it is
const tuck = () => { if (sideOn()) showSide(false, false); else slide(0); };
let out = 0, held = false, heldAt = 0, restTimer; // how far out, from 0 to 1; held: it was fully out
function slide(to) {
  clearTimeout(restTimer);
  to = Math.max(0, Math.min(1, calm.matches && to < 1 && !held ? 0 : to));
  const was = out > 0;
  if (to === 1 && !held) { held = true; heldAt = performance.now(); }
  if (!to) held = false;
  if (to === out) return;
  out = to;
  if (!to && $("tree").contains(document.activeElement)) editPane().view.focus();
  document.body.classList.toggle("peek", to > 0);
  document.body.classList.toggle("held", held);
  $("tree").style.setProperty("--out", to);
  if (to && !was) drawTree();
}
const rest = (to, wait) => { clearTimeout(restTimer); restTimer = setTimeout(() => { if (to || !inUse()) slide(to); }, wait); };
const passing = () => !held || performance.now() - heldAt < 100; // the mouse only touched the edge
addEventListener("pointerdown", () => { if (out && passing()) slide(0); }, true);
addEventListener("pointermove", e => {
  if (sideOn() || !e.movementX && !e.movementY || inUse() || !out && e.clientX >= NEAR) return;
  if (e.buttons) { if (!held) slide(0); return; } // selecting text
  const box = $("work").getBoundingClientRect(), x = e.clientX, wide = $("tree").offsetWidth;
  if (e.clientY < box.top || e.clientY > box.bottom) { if (held) rest(0, 300); else slide(0); return; }
  slide(held ? 1 - (x - wide) / AWAY : (NEAR - x) / (NEAR - EDGE));
  if (out && out < 1) rest(!held && out >= 0.5 ? 1 : 0, 250);
});
document.documentElement.addEventListener("mouseleave", () => {
  if (!out || inUse()) return;
  if (passing()) slide(0); else rest(0, 700); // it is easy to slip over the left edge
});
$("tree").addEventListener("keydown", e => {
  const all = [...$("tree").querySelectorAll(".node")], b = e.target.closest(".node"), fold = b?.getAttribute("aria-expanded");
  if (!b) return;
  if ((e.key.length === 1 && e.key !== " " || e.keyCode === 229) && !e.metaKey && !e.ctrlKey) { // typing belongs in the text
    if (shown(current()) === b.path) editPane().view.focus();
    return;
  }
  if (e.key === "F2") renameNode(b);
  else if (e.key === "Backspace" && e.metaKey) trashNode(b);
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
  closeMenu(); slide(0);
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
      row.append(el("span", "", f.name), el("small", "", f.note || ""));
      row.addEventListener("mousedown", e => { e.preventDefault(); pick(i); });
      return row;
    }));
    if (!found.length) list.append(el("p", "", box.busy ? "찾는 중" : "찾는 항목이 없습니다"));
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
const trying = async f => { try { await f(); } catch (e) { notice("작업을 끝내지 못했습니다: " + e.message); } };
function findFile() {
  const base = top?.path, relative = p => top && inPath(p, base === "/" ? "" : base) ? p.slice(base === "/" ? 1 : base.length + 1) : "";
  const cur = current(), tabs = [...docs].sort((a, b) => (a === cur) - (b === cur) || (b.used || 0) - (a.used || 0)) // the file used before this one comes first
    .map(d => ({ name: d.name, path: relative(shown(d)) || d.name, key: d, note: "열린 파일", icon: () => iconFor(d.name, false), run: () => { if (docs.includes(d)) { openInPane(d); follow(d); } else notice(`${d.name} 파일은 이미 닫혔습니다`); } }));
  const f = openFinder("file", "파일 이름", tabs);
  if (!f || !top) return;
  const { id, picked } = top;
  f.box.busy = true;
  trying(async () => {
    let r = {};
    try { r = await call("files", { id, force: picked }); } catch (e) { r.err = e.message; }
    f.box.busy = false;
    if (r.err && finder === f.box) notice("폴더에서 파일을 찾지 못했습니다: " + r.err);
    const have = new Set(docs.flatMap(d => [shown(d), pathOf(d)]));
    f.set([...tabs, ...(r.entries || []).map(e => ({ ...e, key: pathIn(base, e.rel) })).filter(e => !have.has(e.key)).map(e => ({
      name: e.name, path: e.rel, key: e.key, note: e.rel.slice(0, -e.name.length - 1), icon: () => iconFor(e.name, false),
      run: async () => { const d = opened(await call("openNode", { id: e.id })); if (d) { d.via = e.key; markTree(); } },
    }))]);
    if (finder !== f.box) return;
    if (r.flat) notice("홈 폴더에서는 하위 폴더를 찾지 않습니다. ⌘O로 폴더를 여세요");
    else if (r.more) notice("폴더가 커서 일부 파일만 찾습니다");
  });
}
function findLang() {
  const d = current();
  openFinder("lang", "언어 이름이나 확장자", [d.lang, ...LANGS.filter(l => l !== d.lang)].map(l => ({ name: l.name, path: [l.name, l.id, ...l.ext].join(" "), key: l, exact: [l.id, ...l.ext], note: l === d.lang ? "지금 언어" : "." + l.ext[0], run: () => setLang(d, l) })));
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
for (const id of ["new", "open", "save", "preview", "split", "side"]) $(id).addEventListener("click", commands[id]);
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
try { const w = Number(localStorage.getItem("sideWidth")); if (w) sideWidth(w); showSide(localStorage.getItem("side") !== "0"); } catch { showSide(true); }
call("ready").then(list => { opened(list); call("restored"); });
