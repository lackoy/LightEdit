// A Jupyter notebook as Markdown text: ``` with the language of the notebook is a code
// cell, everything else is text. The file stays a notebook. What the text cannot hold
// (output, numbers, ids, attached pictures) stays in the cells kept here, and a cell that
// was not changed is written back letter by letter.
//
// <!-- cell --> starts a new text cell; it is needed between two of them and for an empty
// one. A ``` block inside a text cell has {text} behind it when it would look like a cell.
const MARK = /^<!-- (\\*)cell -->\s*$/;
const FENCE = /^(`{3,})([^`]*)$|^(~{3,})/;
const TEXT = / ?\{text\}\s*$/;

const kindOf = (info, lang) => {
  const name = info.trim().toLowerCase();
  if (name === "raw") return "raw";
  return !name || name === lang || lang === "python" && /^(py|python3|ipython3?)$/.test(name) ? "code" : null;
};
const closes = (line, fence) => { const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line); return !!m && m[1][0] === fence[0] && m[1].length >= fence.length; };
const lf = s => s.replace(/\r\n?/g, "\n");
// Empty lines around a text cell mean nothing, so they do not count as a change.
const bare = (type, s) => type === "markdown" ? lf(s).replace(/^(?:[ \t]*\n)+/, "").replace(/\s+$/, "") : lf(s);
const keyOf = (type, source) => type + "\n" + bare(type, source);

// ---------- text to cells ----------
// Gives { cells: [{ type, source, from, to }], open, doubts }. from and to are the place of the
// source in the text. open is where a code cell starts that has no end, or that has
// swallowed the start of another block: then the user is still writing. doubts are the
// places of the same in text cells. There it can be meant so, as in a text about Markdown.
export function cellsOf(text, lang) {
  const cells = [], lines = text.split("\n");
  const doubts = [];
  let open = -1, at = 0, md = [], made = false, from = 0, code = null, inner = null, innerAt = 0;
  const flush = () => {
    const source = bare("markdown", md.join("\n"));
    if (source || made) cells.push({ type: "markdown", source, from, to: at });
    md = []; made = false; from = at;
  };
  const end = to => { cells.push({ type: code.type, source: code.lines.join("\n"), from: code.from, to: Math.max(code.from, to) }); code = null; };
  for (const line of lines) {
    const next = at + line.length + 1;
    if (code) {
      if (closes(line, code.fence)) { end(at - 1); from = next; }
      else {
        const m = FENCE.exec(line);
        if (open < 0 && m?.[1]?.length >= code.fence.length && m[2].trim()) open = code.at;
        code.lines.push(line);
      }
    } else if (inner) {
      const m = FENCE.exec(line);
      if (closes(line, inner)) inner = null;
      else if (m?.[1] && m[2].trim() && (inner[0] === "~" || m[1].length >= inner.length)) doubts.push(innerAt);
      md.push(line);
    } else {
      const m = FENCE.exec(line), type = m?.[1] && kindOf(m[2], lang), mark = !m && MARK.exec(line);
      if (type) { flush(); code = { type, fence: m[1], lines: [], from: next, at }; }
      else if (m) { inner = m[1] || m[3]; innerAt = at; md.push(m[1] ? line.replace(TEXT, "") : line); }
      else if (mark && !mark[1]) { flush(); made = true; from = next; }
      else md.push(mark ? line.replace("\\", "") : line);
    }
    at = next;
  }
  at = text.length;
  if (code) { if (open < 0) open = code.at; end(at); } else flush();
  if (inner) doubts.push(innerAt);
  return { cells, open, doubts };
}

// ---------- cells to text ----------
function textOf(cells, lang) {
  const out = [];
  cells.forEach(({ type, source }, i) => {
    if (type !== "markdown") {
      const s = lf(source), most = Math.max(2, ...(s.match(/^[ \t]*`{3,}/gm) || []).map(m => m.trim().length));
      const fence = "`".repeat(most + 1);
      out.push(fence + (type === "raw" ? "raw" : lang) + "\n" + (s ? s + "\n" : "") + fence);
      return;
    }
    const s = bare(type, source);
    if (!s || cells[i - 1]?.type === "markdown") out.push("<!-- cell -->");
    let inner = null;
    if (s) out.push(s.split("\n").map(line => {
      if (inner) { if (closes(line, inner)) inner = null; return line; }
      const m = FENCE.exec(line);
      if (m) { inner = m[1] || m[3]; return m[1] && (kindOf(m[2], lang) || TEXT.test(line)) ? line + " {text}" : line; }
      return MARK.test(line) ? line.replace("<!-- ", "<!-- \\") : line;
    }).join("\n"));
  });
  return out.length ? out.join("\n\n") + "\n" : "";
}

// ---------- JSON: only the places of the values, so that the rest stays as it was written ----------
const blank = c => c === " " || c === "\n" || c === "\r" || c === "\t";
const skip = (s, i) => { while (blank(s[i])) i++; return i; };
function afterString(s, i) { for (i++; s[i] !== '"'; i++) if (s[i] === "\\") i++; return i + 1; }
function after(s, i) { // the value that starts at i
  if (s[i] === '"') return afterString(s, i);
  if (s[i] !== "{" && s[i] !== "[") { while (i < s.length && !blank(s[i]) && !",]}".includes(s[i])) i++; return i; }
  for (let deep = 0; ;) {
    const c = s[i];
    if (c === '"') { i = afterString(s, i); continue; }
    if (c === "{" || c === "[") deep++;
    else if ((c === "}" || c === "]") && !--deep) return i + 1;
    i++;
  }
}
function member(s, i, name) { // the last one with this name counts, as in JSON.parse
  let found = null;
  for (i = skip(s, i + 1); s[i] !== "}";) {
    const at = i, end = afterString(s, i), key = JSON.parse(s.slice(i, end)), from = skip(s, skip(s, end) + 1), to = after(s, from);
    if (key === name) found = { at, from, to };
    i = skip(s, to);
    if (s[i] === ",") i = skip(s, i + 1);
  }
  return found;
}
function elements(s, i) {
  const out = [];
  for (i = skip(s, i + 1); s[i] !== "]";) {
    const to = after(s, i);
    out.push({ from: i, to });
    i = skip(s, to);
    if (s[i] === ",") i = skip(s, i + 1);
  }
  return out;
}
const leadOf = (s, i) => { const lead = s.slice(s.lastIndexOf("\n", i - 1) + 1, i); return s.lastIndexOf("\n", i - 1) >= 0 && !lead.trim() ? lead : null; };

const TYPES = ["markdown", "code", "raw"];
const EMPTY = `{
 "cells": [],
 "metadata": {
  "kernelspec": {
   "display_name": "Python 3",
   "language": "python",
   "name": "python3"
  },
  "language_info": {
   "name": "python"
  }
 },
 "nbformat": 4,
 "nbformat_minor": 5
}
`;
export const newNotebook = () => readNotebook(EMPTY);

// Gives a notebook with its text, or null when the file has to be edited as JSON: it is
// broken, older than version 4, or something in it would not come back the same.
export function readNotebook(src) {
  let data;
  try { data = JSON.parse(src); } catch { return null; }
  if (!Array.isArray(data?.cells) || data.nbformat < 4) return null;
  const all = [];
  for (const c of data.cells) {
    const source = c && (Array.isArray(c.source) ? c.source.every(l => typeof l === "string") && c.source.join("") : c.source);
    if (typeof source !== "string" || !TYPES.includes(c.cell_type)) return null;
    all.push({ type: c.cell_type, source, id: c.id, key: keyOf(c.cell_type, source) });
  }
  const named = String(data.metadata?.language_info?.name || data.metadata?.kernelspec?.language || "python").toLowerCase();
  const lang = !/^[\w+#-]+$/.test(named) || named === "raw" || /^i?python\d?$/.test(named) ? "python" : named;
  const list = member(src, skip(src, 0), "cells"), spots = elements(src, list.from);
  all.forEach((c, i) => { c.raw = src.slice(spots[i].from, spots[i].to); c.first = c; });
  const lines = src.trim().includes("\n"), lead = spots.length ? leadOf(src, spots[0].from) : lines ? "  " : null;
  const nb = {
    lang, src, cells: all, gone: [], ids: data.nbformat > 4 || data.nbformat_minor >= 5,
    lead, step: lead?.[0] === "\t" ? "\t" : " ".repeat(Math.max(1, Math.floor((lead || "").length / 2))),
    head: src.slice(0, spots.length ? spots[0].from : list.from + 1) + (spots.length || lead == null ? "" : "\n" + lead),
    tail: (spots.length || lead == null ? "" : "\n" + lead.slice(lead.length / 2)) + src.slice(spots.length ? spots.at(-1).to : list.to - 1),
  };
  nb.gap = spots.length > 1 ? src.slice(spots[0].to, spots[1].from) : lead == null ? ", " : ",\n" + lead;
  nb.text = textOf(all, lang);
  const again = cellsOf(nb.text, lang);
  nb.doubts = again.doubts.length;
  return again.open < 0 && again.cells.length === all.length && again.cells.every((c, i) => keyOf(c.type, c.source) === all[i].key) ? nb : null;
}

const rows = source => source.match(/[^\n]*\n|[^\n]+$/g) || [];
function withSource(nb, old, source) {
  const { raw } = old, at = member(raw, 0, "source"), was = raw.slice(at.from, at.to);
  let value = JSON.stringify(source);
  if (was[0] === "[") {
    const lead = leadOf(raw, at.at), list = rows(source).map(l => JSON.stringify(l));
    value = !list.length ? "[]" : lead != null && (was.includes("\n") || was.length < 3) ? `[\n${lead + nb.step}${list.join(",\n" + lead + nb.step)}\n${lead}]` : `[${list.join(", ")}]`;
  }
  return raw.slice(0, at.from) + value + raw.slice(at.to);
}
function newCell(nb, type, source) {
  const id = nb.ids ? Array.from(crypto.getRandomValues(new Uint8Array(4)), b => b.toString(16).padStart(2, "0")).join("") : undefined;
  const cell = { cell_type: type, ...(type === "code" ? { execution_count: null } : {}), ...(id ? { id } : {}), metadata: {}, ...(type === "code" ? { outputs: [] } : {}), source: rows(source) };
  const raw = nb.lead == null ? JSON.stringify(cell) : JSON.stringify(cell, null, nb.step).replaceAll("\n", "\n" + nb.lead);
  return { id, raw };
}

const alike = (a, b) => { // 0 to 1
  const most = Math.max(a.length, b.length), least = Math.min(a.length, b.length);
  let i = 0, j = 0;
  while (i < least && a[i] === b[i]) i++;
  while (j < least - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return most ? (i + j) / most : 1;
};
// Finds for every new cell the old one that it comes from.
function pair(nb, now) {
  const old = nb.cells, from = new Array(now.length), used = new Set(), firsts = new Set();
  const take = (i, c) => { from[i] = c; used.add(c); firsts.add(c.first); };
  let a = 0, z = 0;
  while (a < now.length && a < old.length && now[a].key === old[a].key) { take(a, old[a]); a++; }
  while (z < now.length - a && z < old.length - a && now[now.length - 1 - z].key === old[old.length - 1 - z].key) { take(now.length - 1 - z, old[old.length - 1 - z]); z++; }
  // The same source somewhere else: moved, or removed before and now back.
  const known = new Map();
  for (const c of [...old.slice(a, old.length - z), ...nb.gone]) { const l = known.get(c.key); if (l) l.push(c); else known.set(c.key, [c]); }
  for (let i = a; i < now.length - z; i++) {
    const l = known.get(now[i].key), c = l?.find(c => !used.has(c) && !firsts.has(c.first));
    if (c) take(i, c);
  }
  // The rest was changed. Between two known cells the order tells which is which, or the likeness when the numbers differ.
  const place = new Map(old.map((c, i) => [c, i]));
  for (let i = a, left = a; i < now.length - z;) {
    if (from[i]) { left = Math.max(left, (place.get(from[i]) ?? -1) + 1); i++; continue; }
    let end = i;
    while (end < now.length - z && !from[end]) end++;
    const stop = from[end] && place.has(from[end]) ? place.get(from[end]) : old.length - z;
    for (const type of TYPES) {
      const fresh = [], rest = old.slice(left, Math.max(left, stop)).filter(c => c.type === type && !used.has(c) && !firsts.has(c.first));
      for (let k = i; k < end; k++) if (now[k].type === type) fresh.push(k);
      if (fresh.length === rest.length) fresh.forEach((k, j) => take(k, rest[j]));
      else if (fresh.length < 100 && rest.length < 100) {
        const all = fresh.flatMap(k => rest.map(c => ({ k, c, like: alike(now[k].source, c.source) }))).filter(x => x.like > 0.3).sort((x, y) => y.like - x.like);
        for (const { k, c } of all) if (!from[k] && !used.has(c)) take(k, c);
      }
    }
    i = end;
  }
  return { from, used };
}

// Where a block starts that may have swallowed cells, or -1. Saving now would join them.
export function halfOpen(nb, text) {
  const { open, doubts } = cellsOf(text, nb.lang);
  return open >= 0 ? open : doubts.length > nb.doubts ? doubts.at(-1) : -1;
}

// The file for this text. With keep, these cells are what the next change is compared with.
export function writeNotebook(nb, text, keep) {
  const now = cellsOf(text, nb.lang).cells.map(c => ({ ...c, key: keyOf(c.type, c.source) }));
  if (now.length === nb.cells.length && now.every((c, i) => c.key === nb.cells[i].key)) return nb.src;
  const { from, used } = pair(nb, now);
  const cells = now.map((c, i) => {
    const was = from[i];
    if (was?.key === c.key) return was;
    const cell = { type: c.type, source: c.source, key: c.key };
    if (was) Object.assign(cell, { id: was.id, raw: withSource(nb, was, c.source), first: was.first });
    else Object.assign(cell, newCell(nb, c.type, c.source), { first: cell });
    return cell;
  });
  const src = nb.head + cells.map(c => c.raw).join(nb.gap) + nb.tail;
  if (keep) {
    const back = JSON.parse(src).cells; // never write a file that cannot be read again
    if (back.length !== cells.length || back.some((c, i) => keyOf(c.cell_type, [].concat(c.source).join("")) !== cells[i].key)) throw new Error("The notebook could not be put together");
    // Undo brings removed cells back with their output. Of a changed cell only the first form is kept.
    nb.gone = [...nb.gone.filter(c => !used.has(c)), ...nb.cells.filter((c, i) => !cells.includes(c) && (!used.has(c) || c.first === c))].slice(-500);
    nb.cells = cells; nb.src = src; nb.doubts = cellsOf(text, nb.lang).doubts.length;
  }
  return src;
}
// After a restart: cells of the file on the disk that the copy no longer has.
export function remember(nb, other) { nb.gone.push(...other.cells); }

// Python with the commands of Jupyter (%time, !ls, name?) made harmless, at the same length. "" when it is another language.
export function plainPython(source) {
  if (/^\s*%%(?!time\b|timeit\b|capture\b|prun\b)/.test(source)) return "";
  let on = false;
  return source.split("\n").map(line => {
    const m = on ? ["", ""] : /^(\s*)(?:%{1,2}[A-Za-z]|!|\?)/.exec(line) || /^(\s*)[\w.]+\?{1,2}\s*$/.exec(line) || /^(\s*[\w., ]+=\s*)(?:%[A-Za-z]|!)/.exec(line);
    if (!m) return line;
    const first = !on;
    on = line.endsWith("\\");
    return first ? m[1] + "0" + " ".repeat(line.length - m[1].length - 1) : " ".repeat(line.length);
  }).join("\n");
}
