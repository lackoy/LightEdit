// Colours a code block in a page.
import { highlightTree } from "@lezer/highlight";
import { LANGS, tooLong } from "./langs.js";
import { el, style } from "./look.js";

export function paintAll(root) { root.querySelectorAll("pre > code[class*=language-]").forEach(b => { try { paint(b); } catch {} }); } // without colours it is still readable
function paint(box) {
  const want = (/language-(\S+)/.exec(box.className)?.[1] || "").toLowerCase(), src = box.textContent;
  const lang = LANGS.find(l => l.id === want || l.ext.includes(want)), made = lang?.make?.();
  if (!made || src.length > 200000 || tooLong(lang, src)) return;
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
