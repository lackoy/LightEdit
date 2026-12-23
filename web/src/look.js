// What the editor and the viewer share: the bridge to Go, colours and math.
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { HighlightStyle } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import temml from "temml";

export const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export const cmd = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘" : "Ctrl+"; // the web version also runs elsewhere

// The web version (web.js) answers the requests itself and sets "call" here.
// Files are saved while the user types. The page tests turn that off with ?manual.
export const bridge = { call: null, autosave: location.search !== "?manual" };
export async function call(method, params = {}) {
  if (bridge.call) return bridge.call(method, params);
  const body = JSON.stringify(params);
  const native = window.webkit?.messageHandlers?.le;
  const raw = native ? await native.postMessage({ m: method, p: body })
    : await (await fetch("/call/" + method, { method: "POST", body })).text();
  return JSON.parse(raw);
}

export const style = HighlightStyle.define([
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
export const theme = EditorView.theme({
  "&": { color: "var(--ink)", backgroundColor: "transparent" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--mono)", lineHeight: "1.6" },
  ".cm-content": { padding: "8px 0 40vh", caretColor: "var(--ink)" },
  ".cm-line": { padding: "0 16px 0 6px" },
  ".cm-cursor": { borderLeft: "2px solid var(--ink)" },
  ".cm-gutters": { backgroundColor: "transparent", color: "var(--soft)", border: "0" },
  ".cm-activeLine": { backgroundColor: "transparent" },
  "&.cm-focused .cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--row) 70%, transparent)" },
  "&.selecting .cm-activeLine": { backgroundColor: "transparent !important" }, // it lies over the selection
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
  ".cm-panels-top": { borderBottom: "1px solid var(--line)" },
  ".cm-panel.cm-search": { display: "grid", gridTemplateColumns: "minmax(120px, 240px) repeat(6, max-content)", position: "relative", alignItems: "center", gap: "6px 8px", padding: "8px 38px 8px 12px", fontFamily: "var(--ui)", fontSize: "13px" },
  ".cm-panel.cm-search br": { display: "none" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": { margin: "0" },
  ".cm-panel.cm-search .cm-textfield": { minWidth: "0", width: "100%" },
  ".cm-panel.cm-search label": { display: "flex", alignItems: "center", gap: "4px", height: "28px", fontSize: "13px" },
  ".cm-panel.cm-search .cm-textfield[name=replace]": { gridArea: "2 / 1" },
  ".cm-panel.cm-search button[name=replace]": { gridArea: "2 / 2 / auto / span 2", justifySelf: "start" },
  ".cm-panel.cm-search button[name=replaceAll]": { gridArea: "2 / 2 / auto / span 6", justifySelf: "start", marginLeft: "76px" },
  ".cm-panel.cm-search [name=close]": { fontSize: "18px", width: "28px", height: "28px", right: "8px", top: "8px" },
  ".cm-textfield": { backgroundColor: "var(--lit)", border: "1px solid var(--line)", borderRadius: "6px", fontSize: "13px", padding: "4px 8px" },
  ".cm-button": { backgroundImage: "none", backgroundColor: "var(--lit)", border: "1px solid var(--line)", borderRadius: "6px", fontSize: "13px", padding: "4px 10px" },
});
export const phrases = EditorState.phrases.of({
  "next": "Next", "previous": "Previous", "all": "Select All", "match case": "Aa", "regexp": ".*", "by word": "Word",
  "replace": "Replace", "replace all": "Replace All", "close": "Close", "Diagnostics": "Syntax errors", "No diagnostics": "No syntax errors",
});
export const count = (n, word) => `${n.toLocaleString("en")} ${word}${n === 1 ? "" : "s"}`;

// Pictures on other servers wait for a click, because loading one tells that server who
// reads the file. allowed holds the servers the user said yes to in this document.
export function remoteImages(root, allowed) {
  const host = i => { try { return new URL(i.dataset.src).host; } catch { return ""; } };
  const load = i => { if (i.getAttribute("src") !== i.dataset.src) i.src = i.dataset.src; };
  const all = [...root.querySelectorAll("img[data-src]")], rest = all.filter(i => !allowed.has(host(i)));
  all.filter(i => allowed.has(host(i))).forEach(load);
  if (!rest.length) return;
  const hosts = [...new Set(rest.map(host))], more = hosts.length - 3;
  const b = el("button", "remote", `Load ${count(rest.length, "image")} from ${hosts.slice(0, 3).join(", ")}${more > 0 ? ` and ${count(more, "other server")}` : ""}`);
  b.title = hosts.join("\n");
  b.addEventListener("click", () => { hosts.forEach(h => allowed.add(h)); rest.forEach(load); b.remove(); });
  root.prepend(b);
}

const MAX_MATH = 3000; // new formulas in one go; the others stay as text
const MAX_TEX = 5000, MAX_GRID = 10000, MAX_GRIDS = 100000; // characters and cells of one formula, cells of all new ones
let mathCache = new Map(); // so typing does not typeset every formula again
const MACROS = /\\(?:[egx]?def|(?:future)?let|global|long|(?:re|provide)?(?:new)?command|DeclareMathOperator)(?![a-zA-Z])/;
// A table is filled up to a full grid, so a few "&" and "\\\\" can make millions of cells.
const grid = tex => (tex.split("&").length) * (tex.split(/\\\\|\\cr/).length);
// keep: root is only a part of the page, so the other formulas stay in the cache.
export function renderMath(root, keep) {
  const used = new Map(keep && mathCache.size < MAX_MATH ? mathCache : []);
  let fresh = 0, cells = 0;
  for (const box of root.querySelectorAll(".math")) {
    const tex = box.textContent, display = box.classList.contains("display"), key = display + tex;
    let done = used.get(key) || mathCache.get(key);
    if (!done) {
      const size = grid(tex);
      if (tex.length > MAX_TEX || size > MAX_GRID || (cells += size) > MAX_GRIDS || ++fresh > MAX_MATH) { box.title = "This formula is too large to show"; continue; }
    }
    if (!done) {
      done = el("span");
      // A few short macros can grow into megabytes, so formulas that define any stay as text.
      try { if (MACROS.test(tex)) throw new Error("custom macros are not supported"); temml.render(tex, done, { displayMode: display, trust: false, throwOnError: true, errorColor: "#e5534b", maxExpand: 500, maxSize: [20, 200] }); }
      catch (e) { done.className = "bad"; done.textContent = tex.trim(); done.title = "Math error: " + e.message; }
      done.querySelectorAll("[id]").forEach(e => e.removeAttribute("id")); // \\label must not take the ids of the app
    }
    used.set(key, done);
    box.replaceChildren(done.cloneNode(true));
  }
  mathCache = used;
}
