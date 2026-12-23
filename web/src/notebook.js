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
const bare = (type, s) => type === "markdown" ? lf(s).replace(/^(?:[ \t]*\n)+/, "").trimEnd() : lf(s);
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
      const s = lf(source), most = (s.match(/^[ \t]*`{3,}/gm) || []).reduce((n, m) => Math.max(n, m.trim().length), 2);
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
// It is repeated for every new line and cell, so a long one could make a huge file of a small one.
const MAX_LEAD = 40;
const leadOf = (s, i) => { const lead = s.slice(s.lastIndexOf("\n", i - 1) + 1, i); return s.lastIndexOf("\n", i - 1) >= 0 && lead.length <= MAX_LEAD && !lead.trim() ? lead : null; };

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
  try { return read(src); } catch { return null; }
}
function read(src) {
  let data;
  try { data = JSON.parse(src); } catch { return null; }
  if (!Array.isArray(data?.cells) || data.nbformat < 4) return null;
  const all = [];
  for (const c of data.cells) {
    const source = c && (Array.isArray(c.source) ? c.source.every(l => typeof l === "string") && c.source.join("") : c.source);
    if (typeof source !== "string" || !TYPES.includes(c.cell_type)) return null;
    all.push({ type: c.cell_type, source, id: c.id, key: keyOf(c.cell_type, source) });
  }
  // The kernel decides what runs. A name that is no programming language would make the cells look like quoted text.
  const { kernelspec: kernel, language_info: info } = data.metadata || {};
  const named = String(kernel?.language || /^python/i.test(kernel?.name) && "python" || info?.name || "python").toLowerCase();
  const lang = !/^[\w+#-]+$/.test(named) || /^(raw|te?xt|plain.*|markdown|md|html|json|i?python\d?)$/.test(named) ? "python" : named;
  const list = member(src, skip(src, 0), "cells"), spots = elements(src, list.from);
  all.forEach((c, i) => { c.raw = src.slice(spots[i].from, spots[i].to); c.first = c; });
  const lines = src.trim().includes("\n"), lead = spots.length ? leadOf(src, spots[0].from) : lines ? "  " : null;
  const nb = {
    lang, src, cells: all, gone: [], ids: data.nbformat > 4 || data.nbformat_minor >= 5,
    lead, step: lead?.[0] === "\t" ? "\t" : " ".repeat(Math.max(1, Math.floor((lead || "").length / 2))),
    head: src.slice(0, spots.length ? spots[0].from : list.from + 1) + (spots.length || lead == null ? "" : "\n" + lead),
    tail: (spots.length || lead == null ? "" : "\n" + lead.slice(lead.length / 2)) + src.slice(spots.length ? spots.at(-1).to : list.to - 1),
  };
  nb.gap = spots.length > 1 && spots[1].from - spots[0].to <= MAX_LEAD + 10 ? src.slice(spots[0].to, spots[1].from) : lead == null ? ", " : ",\n" + lead;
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
const NEAR = 60, FEW = 2000;
function pair(nb, now) {
  const old = nb.cells, from = new Array(now.length), used = new Set(), firsts = new Set(), ids = new Set();
  const free = c => !used.has(c) && !firsts.has(c.first);
  const take = (i, c) => { from[i] = c; used.add(c); firsts.add(c.first); if (c.id != null) ids.add(c.id); };
  let a = 0, z = 0;
  while (a < now.length && a < old.length && now[a].key === old[a].key) { take(a, old[a]); a++; }
  while (z < now.length - a && z < old.length - a && now[now.length - 1 - z].key === old[old.length - 1 - z].key) { take(now.length - 1 - z, old[old.length - 1 - z]); z++; }
  const end = now.length - z, stop = old.length - z;
  // The same source somewhere else: moved, or removed before and now back.
  for (const list of [old.slice(a, stop), nb.gone]) {
    const known = new Map();
    for (const c of list) { const l = known.get(c.key); if (l) l.push(c); else known.set(c.key, [c]); }
    for (const l of known.values()) l.reverse();
    for (let i = a; i < end; i++) {
      const l = !from[i] && known.get(now[i].key);
      while (l?.length) { const c = l.pop(); if (free(c) && !(list === nb.gone && c.id != null && ids.has(c.id))) { take(i, c); break; } }
    }
  }
  // The rest was changed. It is looked for between two known cells: first by likeness, then, when
  // as many are left on both sides, by order. Output on the wrong cell is worse than no output.
  const place = new Map(old.map((c, i) => [c, i]));
  const gaps = f => {
    for (let i = a, left = a; i < end;) {
      if (from[i]) { left = Math.max(left, (place.get(from[i]) ?? -1) + 1); i++; continue; }
      let to = i;
      while (to < end && !from[to]) to++;
      const right = from[to] && place.has(from[to]) ? place.get(from[to]) : stop;
      for (const type of TYPES) {
        const fresh = [], rest = [];
        for (let k = i; k < to; k++) if (now[k].type === type) fresh.push(k);
        if (fresh.length) for (let k = left; k < right; k++) if (old[k].type === type && free(old[k])) rest.push(old[k]);
        if (rest.length) f(fresh, rest);
      }
      i = to;
    }
  };
  const like = (fresh, rest, least, near) => {
    const all = [];
    fresh.forEach((k, x) => rest.forEach((c, y) => {
      if (Math.abs(x - y) > near && Math.abs(fresh.length - x - rest.length + y) > near) return;
      const n = alike(now[k].source, c.source);
      if (n > least) all.push({ k, c, n, off: Math.abs(x - y) });
    }));
    for (const { k, c } of all.sort((p, q) => q.n - p.n || p.off - q.off)) if (!from[k] && free(c)) take(k, c);
  };
  gaps((fresh, rest) => { if (fresh.length <= FEW && rest.length <= FEW && !(fresh.length === 1 && rest.length === 1)) like(fresh, rest, 0.3, NEAR); });
  gaps((fresh, rest) => { if (fresh.length === rest.length || fresh.length > FEW || rest.length > FEW) fresh.forEach((k, i) => { if (rest[i]) take(k, rest[i]); }); });
  // Moved and changed at once.
  for (const type of TYPES) {
    const fresh = [], rest = old.slice(a, stop).filter(c => c.type === type && free(c));
    for (let k = a; k < end; k++) if (!from[k] && now[k].type === type) fresh.push(k);
    if (fresh.length && rest.length && fresh.length * rest.length < 10000) like(fresh, rest, 0.6, Infinity);
  }
  return { from, used };
}

// Pictures pasted into a text cell belong to that cell. When its text moves into another cell they go along.
const picturesOf = c => { // name: the JSON of it
  if (!c.pictures) {
    c.pictures = new Map();
    const at = c.raw.includes("attachments") && member(c.raw, 0, "attachments");
    if (at && c.raw[at.from] === "{") for (const name of Object.keys(JSON.parse(c.raw.slice(at.from, at.to)))) { const m = member(c.raw, at.from, name); c.pictures.set(name, c.raw.slice(m.from, m.to)); }
  }
  return c.pictures;
};
function withPictures(nb, cell) {
  const names = new Set();
  for (const [, n] of cell.source.matchAll(/attachment:([^\s)"'>]+)/g)) { names.add(n); try { names.add(decodeURIComponent(n)); } catch {} }
  const have = picturesOf(cell), more = [];
  for (const name of names) if (!have.has(name)) {
    const c = [...nb.cells, ...nb.gone].find(c => c.type === "markdown" && picturesOf(c).has(name));
    if (c) more.push(`${JSON.stringify(name)}: ${picturesOf(c).get(name)}`);
  }
  if (!more.length) return;
  const { raw } = cell, at = member(raw, 0, "attachments"), old = at && raw[at.from] === "{";
  const put = (i, s, next) => raw.slice(0, i) + s + (raw[skip(raw, i)] === "}" ? "" : ", ") + raw.slice(next);
  cell.raw = old ? put(at.from + 1, more.join(", "), at.from + 1) : at ? raw.slice(0, at.from) + `{${more.join(", ")}}` + raw.slice(at.to) : put(1, `"attachments": {${more.join(", ")}}`, 1);
  cell.pictures = null;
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
    if (c.type === "markdown" && c.source.includes("attachment:")) withPictures(nb, cell);
    return cell;
  });
  const src = nb.head + cells.map(c => c.raw).join(nb.gap) + nb.tail;
  if (keep) {
    if (src.length > 20e6 && src.length > nb.src.length * 2) throw new Error("The notebook would become too large");
    const back = JSON.parse(src).cells; // never write a file that cannot be read again
    if (back.length !== cells.length || back.some((c, i) => keyOf(c.cell_type, [].concat(c.source).join("")) !== cells[i].key)) throw new Error("The notebook could not be put together");
    const stay = new Set(cells);
    // Undo brings removed cells back with their output. Of a changed cell only the first form is kept.
    nb.gone = [...nb.gone.filter(c => !used.has(c)), ...nb.cells.filter(c => !stay.has(c) && (!used.has(c) || c.first === c))];
    let room = 100e6; // letters
    for (let i = nb.gone.length - 1; i >= 0; i--) if ((room -= nb.gone[i].raw.length) < 0) { nb.gone.splice(0, i + 1); break; }
    nb.cells = cells; nb.src = src; nb.doubts = cellsOf(text, nb.lang).doubts.length;
  }
  return src;
}
// After a restart: cells of the file on the disk that the copy no longer has.
export function remember(nb, other) { nb.gone.push(...other.cells); }

// Python with the commands of Jupyter (%time, !ls, name?) made harmless, at the same length. "" when it is another language.
// They only count at the start of a statement: not in brackets or in a string over several lines.
const COMMANDS = [/^(\s*)(?:%{1,2}[A-Za-z]|!|\?)/, /^(\s*)[^\s#'"?][^#'"?]*\?{1,2}\s*$/, /^(\s*[^\s#=(][^#=(]*=\s*)(?:%[A-Za-z]|!)/, /^(\s*(?:if|elif|else|for|while|with|try|except|finally)\b[^#'"]*:\s*)(?:%[A-Za-z]|!)/];
export function plainPython(source) {
  if (/^\s*%%(?!time\b|timeit\b|capture\b|prun\b)/.test(source)) return "";
  let on = false, deep = 0, quote = "", joined = false;
  return source.split("\n").map(line => {
    if (on) { on = line.endsWith("\\"); return " ".repeat(line.length); }
    if (!deep && !quote && !joined && /[%!?]/.test(line)) for (const re of COMMANDS) {
      const m = re.exec(line);
      if (m) { on = line.endsWith("\\"); return m[1] + "0" + " ".repeat(line.length - m[1].length - 1); }
    }
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (quote) {
        if (c === "\\") i++;
        else if (line.startsWith(quote, i)) { i += quote.length - 1; quote = ""; }
      } else if (c === "#") break;
      else if (c === '"' || c === "'") { quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c; i += quote.length - 1; }
      else if ("([{".includes(c)) deep++;
      else if (")]}".includes(c)) deep = Math.max(0, deep - 1);
    }
    joined = line.endsWith("\\");
    if (quote.length === 1 && !joined) quote = "";
    return line;
  }).join("\n");
}
