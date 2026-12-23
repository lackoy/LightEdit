// The web version. It answers the requests that the app sends to Go: files through the
// browser, Markdown and syntax checks through the same Go code in a worker (engine.js).
// Nothing is uploaded. Chrome and Edge save to the opened file and can open folders;
// other browsers open files and save them as downloads.
import { el, bridge } from "./look.js";

const MAX_FILE = 20 << 20, MAX_IMAGE = 30 << 20, MAX_ENTRIES = 2000, MAX_FILES = 10000, MAX_SEARCH = 3000, MAX_PREVIEW = 2e6, MAX_WAIT = 20000;
const IMAGES = /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i;
const canPick = !!window.showOpenFilePicker, canPickFolder = !!window.showDirectoryPicker;
const mac = /Mac|iPhone|iPad/.test(navigator.platform);

// ---------- Go ----------
let worker = null, up = false, asked = 0;
const waiting = new Map();
function restart(why) { // the next request starts a new one
  worker?.terminate(); worker = null; up = false;
  for (const w of waiting.values()) { clearTimeout(w.timer); w.reject(new Error(why)); }
  waiting.clear();
}
const limit = w => { w.timer = setTimeout(restart, MAX_WAIT, "This file takes too long to check"); };
function engine(...args) {
  if (!worker) {
    worker = new Worker("engine.js");
    worker.onmessage = ({ data }) => {
      if (data.ready) { up = true; waiting.forEach(limit); return; }
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      clearTimeout(w?.timer);
      if (data.error) w?.reject(new Error(data.error)); else w?.resolve(data.value);
      if (data.fatal) restart(data.error);
    };
    worker.onerror = () => restart("The checker stopped");
  }
  return new Promise((resolve, reject) => { const w = { resolve, reject }; waiting.set(++asked, w); if (up) limit(w); worker.postMessage({ id: asked, args }); });
}

// ---------- files ----------
// As in the app, the page knows only numbers. folder: { root, handle, path }
let last = 0;
const files = new Map(); // fid: { handle, name, dir, folder, mod, size, eol, bom, linked }
const nodes = new Map(); // id: { handle, name, path, folder } of the side bar
const ids = new Map(); // path to id
const roots = []; // every folder that was opened: { handle, path }
let loose = 0; // files opened without a folder get a made-up one, so that equal names stay apart

const failed = (name, e) => name + ": " + (e.name === "NotFoundError" ? "no such file or folder." : e.name === "NotAllowedError" || e.name === "SecurityError" ? "the browser did not allow this." : e.message);
const stopped = e => e.name === "AbortError";
const WRITE = { mode: "readwrite" };
// Asks the user when needed; once for a whole folder. Without a recent key or click the
// browser would refuse to ask, so saving by itself then waits ("later").
async function allow(root, handle, auto) {
  if (!handle.queryPermission || await handle.queryPermission(WRITE) === "granted") return "yes";
  const h = root?.handle || handle;
  if (await h.queryPermission(WRITE) === "granted") return "yes";
  if (auto && !navigator.userActivation?.isActive) return "later";
  return await h.requestPermission(WRITE) === "granted" ? "yes" : "no";
}
const refused = () => new DOMException("", "NotAllowedError");

function node(handle, path, root) {
  let id = ids.get(path);
  if (!id) { id = ++last; ids.set(path, id); }
  nodes.set(id, { handle, path, root });
  return { id, name: handle.name, ...(handle.kind === "directory" && { dir: true }) };
}
async function topFolder(handle) {
  let root;
  for (const r of roots) if (await r.handle.isSameEntry(handle)) root = r;
  if (!root) {
    let path = "/" + handle.name;
    for (let n = 2; roots.some(r => r.path === path); n++) path = `/${handle.name} (${n})`;
    roots.push(root = { handle, path });
  }
  return { ...node(handle, root.path, root), path: root.path };
}
// Where a picked file is: in an opened folder, at the place of the same file opened before, or nowhere.
async function place(handle) {
  for (const root of roots) {
    const way = await root.handle.resolve?.(handle);
    if (way) return { root, dir: [root.path, ...way.slice(0, -1)].join("/") };
  }
  for (const f of files.values()) if (f.handle && await f.handle.isSameEntry(handle)) return { dir: f.dir };
  return { dir: `/Opened file ${++loose}` };
}

async function read(blob) {
  if (blob.size > MAX_FILE) throw new Error("files over 20 MB cannot be opened.");
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text;
  try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { text = "\0"; }
  if (text.includes("\0")) throw new Error("not a UTF-8 text file.");
  let crlf = 0, lf = 0, cr = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 10) lf++;
    else if (bytes[i] === 13) { if (bytes[i + 1] === 10) { crlf++; i++; } else cr++; }
  }
  return {
    text, mixed: Math.max(crlf, lf, cr) !== crlf + lf + cr,
    eol: crlf > 0 && crlf >= lf + cr ? "\r\n" : cr > lf ? "\r" : "\n",
    bom: bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf,
  };
}
async function load(file, handle, at) { // at: { root, dir }
  try {
    file ||= await handle.getFile();
    const { text, mixed, eol, bom } = await read(file), fid = ++last;
    files.set(fid, { handle, name: file.name, ...at, mod: file.lastModified, size: file.size, eol, bom });
    return { fid, name: file.name, dir: at.dir, text, mixed };
  } catch (e) { return { err: failed(file?.name || handle.name, e) }; }
}
async function openHandle(h) { return h.kind === "directory" ? { top: await topFolder(h) } : load(null, h, await place(h)); }
const openBlobs = list => Promise.all([...list].map(f => load(f, null, { dir: `/Opened file ${++loose}` })));

const bytesOf = (f, text) => new Blob([f?.bom ? "\ufeff" : "", f && f.eol !== "\n" ? text.replaceAll("\n", f.eol) : text], { type: "application/octet-stream" });
function download(name, blob) {
  const a = el("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function write(f, text) { // the browser swaps the finished file in, so a failure leaves the old one
  const out = await f.handle.createWritable();
  try { await out.write(bytesOf(f, text)); await out.close(); } catch (e) { await out.abort?.().catch(() => {}); throw e; }
  const now = await f.handle.getFile();
  f.mod = now.lastModified; f.size = now.size;
}
// One after the other for each file, so that a save never sees the change of another as foreign.
function save(p) {
  const f = files.get(p.fid);
  if (!f) return { err: "This file is not open." };
  return f.busy = Promise.resolve(f.busy).then(() => saveNow(p));
}
async function saveNow({ fid, text, force, auto }) {
  const f = files.get(fid);
  if (!f) return { err: "This file is not open." };
  if (!f.handle) {
    if (auto) return { skip: true };
    download(f.name, bytesOf(f, text));
    return { download: true };
  }
  try {
    // Before the comparison: the file may change while the question is on screen.
    const may = await allow(f.root, f.handle, auto);
    if (may === "later") return { skip: true };
    if (may === "no") throw refused();
    let now = null;
    try { now = await (f.root ? await (await folderOf(f)).getFileHandle(f.name) : f.handle).getFile(); } catch (e) { if (e.name !== "NotFoundError") throw e; }
    if (!force && !now) return { conflict: true, gone: true };
    if (!force && (now.lastModified !== f.mod || now.size !== f.size)) return { conflict: true };
    if (!now) {
      if (!f.root) return { err: `${f.name} is gone. Use Save As (${mac ? "⇧⌘S" : "Ctrl+Shift+S"}) to save it again.` };
      f.handle = await (await folderOf(f)).getFileHandle(f.name, { create: true });
    }
    await write(f, text);
    return {};
  } catch (e) { return stopped(e) ? { cancel: true } : { err: failed(f.name, e) }; }
}
async function folderOf(f, more = []) { // follows names from the opened folder, never out of it
  let h = f.root.handle;
  for (const part of [...f.dir.slice(f.root.path.length).split("/").filter(Boolean), ...more]) h = await h.getDirectoryHandle(part);
  return h;
}
const formOf = (name, text, forms = {}) => { const e = name.split(".").pop().toLowerCase(); return Object.hasOwn(forms, e) ? forms[e] : text; };
async function saveDialog({ fid, name, text, forms }) {
  const old = files.get(fid), keep = { eol: old?.eol || "\n", bom: !!old?.bom };
  if (!canPick) {
    const to = (await dialog("Save as a download", "Your browser puts it in the downloads folder.", ["Download", "Cancel"], name)).trim?.();
    if (!to) return { cancel: true };
    const id = fid || ++last, f = { ...keep, name: to, dir: old?.dir || `/Opened file ${++loose}`, handle: null };
    download(to, bytesOf(f, formOf(to, text, forms)));
    files.set(id, f);
    return { fid: id, name: to, dir: f.dir, download: true };
  }
  try {
    const handle = await showSaveFilePicker({ suggestedName: name });
    for (const [id, f] of files) if (id !== fid && f.handle && await f.handle.isSameEntry(handle)) return { err: `${handle.name}: this file is open in another tab. Use another name or close that tab first.` };
    const f = { ...keep, handle, name: handle.name, ...await place(handle) };
    await write(f, formOf(f.name, text, forms));
    const id = fid || ++last;
    files.set(id, f);
    return { fid: id, name: f.name, dir: f.dir };
  } catch (e) { return stopped(e) ? { cancel: true } : { err: failed(name, e) }; }
}
async function openDialog() {
  try {
    if (!canPick) return await new Promise(done => {
      const i = el("input");
      i.type = "file"; i.multiple = true;
      i.addEventListener("change", () => done(openBlobs(i.files)));
      i.addEventListener("cancel", () => done([]));
      i.click();
    });
    const what = canPickFolder ? await dialog("Open", "Files stay on your computer. Nothing is uploaded.", ["Open Files", "Open Folder", "Cancel"]) : 0;
    if (what === 2) return [];
    const out = [];
    for (const h of what === 1 ? [await showDirectoryPicker()] : await showOpenFilePicker({ multiple: true })) out.push(await openHandle(h));
    return out;
  } catch (e) { if (stopped(e)) return []; throw e; }
}

// ---------- side bar ----------
const order = (a, b) => (b.kind === "directory") - (a.kind === "directory") || (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1);
async function entries(handle) {
  const all = [];
  for await (const h of handle.values()) if (h.name !== ".git" && h.name !== ".DS_Store") all.push(h);
  return all.sort(order);
}
async function list({ id }) {
  const n = nodes.get(id);
  if (!n) return { err: "The folder was not found." };
  try {
    const all = await entries(n.handle);
    return { entries: all.slice(0, MAX_ENTRIES).map(h => node(h, n.path + "/" + h.name, n.root)), more: Math.max(0, all.length - MAX_ENTRIES) };
  } catch (e) { return { err: failed(n.handle.name, e) }; }
}
async function allFiles({ id }) {
  const top = nodes.get(id);
  if (!top) return { err: "The folder was not found." };
  const out = [], end = Date.now() + MAX_SEARCH;
  let more = 0;
  for (const dirs = [[top.handle, ""]]; dirs.length && !more;) {
    const [dir, rel] = dirs.shift();
    let all = [];
    try { all = await entries(dir); } catch {}
    for (const h of all) {
      if (h.kind === "file") out.push({ ...node(h, `${top.path}/${rel}${h.name}`, top.root), rel: rel + h.name });
      else if (!h.name.startsWith(".") && h.name !== "node_modules") dirs.push([h, rel + h.name + "/"]);
    }
    if (out.length > MAX_FILES || Date.now() > end) more = 1;
  }
  return { entries: out.slice(0, MAX_FILES), more };
}
async function create({ id, name, dir }) {
  const n = nodes.get(id);
  if (!n) return { err: "The folder was not found." };
  if (!name || name === "." || name === ".." || /[/\\\0]/.test(name)) return { err: "This name cannot be used." };
  try {
    if (await allow(null, n.root.handle) !== "yes") throw refused();
    for await (const k of n.handle.keys()) if (k.normalize("NFC").toLowerCase() === name.normalize("NFC").toLowerCase()) return { err: name + ": this name is already taken." };
    const h = await n.handle[dir ? "getDirectoryHandle" : "getFileHandle"](name, { create: true });
    return { id: node(h, n.path + "/" + name, n.root).id, name };
  } catch (e) { return { err: failed(name, e) }; }
}
function openNode({ id }) {
  const n = nodes.get(id);
  if (!n) return [{ err: "The file was not found." }];
  return load(null, n.handle, { root: n.root, dir: n.path.slice(0, n.path.lastIndexOf("/")) }).then(r => [r]);
}

// ---------- preview ----------
const pictures = new Map(); // file number and place of the picture to { mod, url }
function forget(fid) { for (const [k, p] of pictures) if (k.startsWith(fid + ":")) { URL.revokeObjectURL(p.url); pictures.delete(k); } }
// An SVG opened in a tab of its own could show a false page under this address or load
// things from other servers. As a PNG it is only a picture.
async function drawn(svg) {
  const url = URL.createObjectURL(svg), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const w = img.naturalWidth || 300, h = img.naturalHeight || 150, k = Math.min(2, 4096 / Math.max(w, h)), c = el("canvas");
    c.width = Math.max(1, w * k); c.height = Math.max(1, h * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    return { blob: await new Promise(done => c.toBlob(done, "image/png")), width: Math.round(w) };
  } finally { URL.revokeObjectURL(url); }
}
async function render({ fid, text, lang }) {
  if (text.length > MAX_PREVIEW && lang !== "notebook") // most of a large notebook is pictures
    return { html: '<p class="none">This file is too large for the preview.</p>' };
  const { html } = await engine("render", fid, text, lang), f = files.get(fid);
  if (!html.includes('src="/local/')) return { html };
  const page = new DOMParser().parseFromString(html, "text/html"); // loads and runs nothing
  await Promise.all([...page.querySelectorAll('img[src^="/local/"]')].map(async img => {
    const way = img.getAttribute("src").split("/").slice(3);
    img.removeAttribute("src");
    if (!f?.root) return; // pictures are only within reach in an opened folder
    try {
      const parts = way.map(decodeURIComponent), name = parts.pop();
      if (!IMAGES.test(name)) return;
      const file = await (await (await folderOf(f, parts)).getFileHandle(name)).getFile(), key = `${fid}:${[...parts, name].join("/")}`;
      let p = pictures.get(key);
      if (p?.mod !== file.lastModified) {
        if (file.size > MAX_IMAGE) return;
        if (p) URL.revokeObjectURL(p.url);
        const svg = /\.svg$/i.test(name) && await drawn(file);
        pictures.set(key, p = { mod: file.lastModified, url: URL.createObjectURL(svg ? svg.blob : file), width: svg?.width });
      }
      img.setAttribute("src", p.url);
      if (p.width) img.setAttribute("width", p.width);
    } catch {}
  }));
  return { html: page.body.innerHTML };
}

// ---------- window ----------
// Resolves to the number of the button, or with a text field to the text (Cancel: -1).
function dialog(title, detail, buttons, value) {
  return new Promise(done => {
    const box = el("dialog", "ask"), row = el("div"), input = value != null && el("input"), cancel = buttons.indexOf("Cancel");
    let picked = cancel < 0 ? 0 : cancel;
    box.setAttribute("aria-label", title);
    box.append(el("h2", "", title), el("p", "", detail));
    if (input) { input.value = value; input.setAttribute("aria-label", "File name"); input.spellcheck = false; box.append(input); }
    buttons.forEach((b, i) => { const x = el("button", "", b); x.addEventListener("click", () => { picked = i; box.close(); }); row.append(x); });
    input && input.addEventListener("keydown", e => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); picked = 0; box.close(); } });
    box.addEventListener("close", () => { box.remove(); done(!input ? picked : picked === cancel ? -1 : input.value); });
    box.append(row);
    document.body.append(box);
    box.showModal();
    if (input) { input.focus(); const dot = value.lastIndexOf("."); input.setSelectionRange(0, dot > 0 ? dot : value.length); }
    else row.firstChild.focus();
  });
}
let dark = null; // the rule with the dark colours, and what it says for the system setting
function theme({ mode }) {
  try { if (mode != null) localStorage.setItem("theme", mode); mode = localStorage.getItem("theme") || ""; } catch { mode ||= ""; }
  dark ||= [...document.styleSheets].flatMap(s => [...s.cssRules]).filter(r => r.media?.mediaText.includes("prefers-color-scheme")).map(r => [r, r.media.mediaText]);
  for (const [r, system] of dark) r.media.mediaText = mode === "dark" ? "all" : mode === "light" ? "not all" : system;
  document.documentElement.style.colorScheme = mode;
  return { mode };
}
let dirty = false;
addEventListener("beforeunload", e => { if (dirty) e.preventDefault(); });

// Unsaved text stays in this browser tab, so a crash or a reload does not lose it.
const mine = `draft:${Date.now()}:`;
// A tab that was closed and opened again starts empty, so that the next person at this
// computer does not see the text. After a reload or a crash it comes back.
try {
  if (sessionStorage.closed && performance.getEntriesByType("navigation")[0]?.type !== "reload") sessionStorage.clear();
  sessionStorage.removeItem("closed");
} catch {}
addEventListener("pagehide", () => { try { sessionStorage.closed = 1; } catch {} });
addEventListener("pageshow", e => { if (e.persisted) try { sessionStorage.removeItem("closed"); } catch {} });
let found = []; // the drafts that could be read
const drafts = () => Object.keys(sessionStorage).filter(k => k.startsWith("draft:") && !k.startsWith(mine)).sort((a, b) => a.localeCompare(b, "en", { numeric: true })); // in the order of the tabs
function draft({ key, clean, name, lang, text }) {
  try { if (clean) sessionStorage.removeItem(mine + key); else sessionStorage.setItem(mine + key, JSON.stringify({ name, lang, draft: text, text: "" })); return {}; }
  catch { try { sessionStorage.removeItem(mine + key); } catch {} return { full: true }; } // an old copy would be misleading
}
function ready() {
  const out = [];
  try { for (const k of drafts()) try { out.push(JSON.parse(sessionStorage.getItem(k))); found.push(k); } catch {} } catch {}
  return out;
}
function restored() { try { found.forEach(k => sessionStorage.removeItem(k)); } catch {} return {}; }

function browse({ url }) {
  let u; try { u = new URL(url); } catch { return {}; }
  if (["http:", "https:", "mailto:"].includes(u.protocol)) window.open(u.href, "_blank", "noopener,noreferrer");
  return {};
}

const answers = {
  ready, restored, draft, theme, browse, save, saveDialog, openDialog, list, create, openNode, render,
  files: allFiles,
  lint: ({ lang, text }) => engine("lint", lang, text),
  format: ({ lang, text }) => engine("format", lang, text),
  confirm: ({ title, detail, buttons }) => dialog(title, detail, buttons),
  close: ({ fid }) => { files.delete(fid); forget(fid); return {}; },
  dirty: ({ on }) => { dirty = on; return {}; },
  folder: ({ fid }) => { const r = files.get(fid)?.root; return r ? topFolder(r.handle) : {}; },
  grab: () => ({}), quit: () => ({}),
};
bridge.call = async (method, params) => {
  if (!Object.hasOwn(answers, method)) throw new Error("Unknown request: " + method);
  return answers[method](params);
};

// ---------- keys and drops ----------
// The app has these in its menus. ⌘N, ⌘T and ⌘W belong to the browser.
const KEYS = { s: "save", S: "saveAs", o: "open", p: "findFile", P: "preview", b: "side", l: "findLang", f: "find", "\\": "split" };
addEventListener("keydown", e => {
  if (e.code === "KeyF" && e.shiftKey && e.altKey && !e.metaKey && !e.ctrlKey && !document.querySelector("dialog[open]")) { e.preventDefault(); e.stopPropagation(); LE.run("format"); return; }
  if (!(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey || document.querySelector("dialog[open]")) return;
  const k = /^Key[A-Z]$/.test(e.code) && !/^[a-z]$/i.test(e.key) ? e.code.slice(3) : e.key; // a Korean keyboard gives ㄴ for S
  const run = KEYS[e.shiftKey ? k.toUpperCase() : k.toLowerCase()];
  if (!run) return;
  e.preventDefault(); e.stopPropagation();
  if (!e.repeat) LE.run(run);
}, true);
addEventListener("drop", async e => {
  const items = [...e.dataTransfer?.items || []].filter(i => i.kind === "file");
  if (!items.length) return;
  e.preventDefault(); e.stopPropagation();
  const plain = [...e.dataTransfer.files];
  const handles = items[0].getAsFileSystemHandle ? await Promise.all(items.map(i => i.getAsFileSystemHandle())) : null; // has to be asked for right away
  if (!handles) { LE.opened(await openBlobs(plain)); return; }
  const out = [];
  for (const h of handles) if (h) out.push(await openHandle(h));
  LE.opened(out);
}, true);

// What the buttons say.
{
  for (const b of document.querySelectorAll("[title]")) if (!mac) b.title = b.title.replace("⇧⌥", "Shift+Alt+").replace("⇧⌘", "Ctrl+Shift+").replace("⌘", "Ctrl+");
  document.getElementById("new").title = "New File";
  if (!canPickFolder) document.getElementById("open").title = document.getElementById("open").title.replace("a File or Folder", "Files");
}
import("./main.js").then(() => { if (innerWidth <= 560) LE.run("side"); }); // phones need the room for the text
