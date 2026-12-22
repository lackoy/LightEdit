// Small pictures in front of the names in the side bar.
const SVG = "http://www.w3.org/2000/svg";
function svg(...parts) {
  const s = document.createElementNS(SVG, "svg");
  s.setAttribute("viewBox", "0 0 20 16"); s.setAttribute("aria-hidden", "true"); s.setAttribute("class", "icon");
  for (const [tag, attrs, text] of parts) {
    const e = document.createElementNS(SVG, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    if (text) e.textContent = text;
    s.append(e);
  }
  return s;
}
const LINE = { fill: "none", stroke: "currentColor", "stroke-width": 1.3, "stroke-linejoin": "round", "stroke-linecap": "round" };
const PAGE = ["path", { ...LINE, d: "M5.5 1.7h6l3.500 3.500v9.100h-9.500zM11.500 1.700v3.500h3.500" }];
const SHUT = ["path", { fill: "#7f95ae", d: "M1.500 3.500q0-1.200 1.200-1.200h4.300l1.800 1.900h8.500q1.200 0 1.200 1.200v7.300q0 1.200-1.200 1.200H2.700q-1.200 0-1.200-1.200z" }];
const OPEN = [["path", { fill: "#637a93", d: "M1.500 3.500q0-1.200 1.200-1.200h4.300l1.800 1.900h6.700q1.200 0 1.200 1.200v2H1.500z" }], ["path", { fill: "#8ea5be", d: "M4.200 6.800h14q1 0 .7.900l-1.700 5.300q-.3.900-1.200.9H2.300q-1 0-.7-.9l1.600-5.300q.2-.9 1-.9z" }]];
const PLUS = ["path", { ...LINE, "stroke-width": 1.6, d: "M10.200 7.200v4.600M7.900 9.500h4.600" }];
const PICTURE = [["rect", { x: 2, y: 2, width: 16, height: 12, rx: 2, fill: "#3b8a5a" }], ["circle", { cx: 6.5, cy: 5.800, r: 1.400, fill: "#fff" }], ["path", { fill: "#fff", d: "M4 12l3.500-3.500 2 2 3-3.700 3.700 5.200z" }]];

// ending: letters, colour, colour of the letters
const KINDS = new Map();
const kind = (names, letters, back, ink = "#fff") => { for (const n of names.split(" ")) KINDS.set(n, [letters, back, ink]); };
kind("js mjs cjs jsx", "JS", "#bd9f45", "#1e1e1e"); kind("ts tsx cts mts", "TS", "#3174c0"); kind("go mod sum", "GO", "#007d9c");
kind("py pyw pyi ipynb", "PY", "#3a6ea5"); kind("md markdown", "M↓", "#5c6675"); kind("json jsonc json5", "{ }", "#86690a");
kind("html htm xml svelte plist", "<>", "#c9471d"); kind("vue", "V", "#2f7d5b"); kind("css scss sass less", "#", "#7443b0"); kind("sh bash zsh fish command", ">_", "#4a7a35");
kind("rs", "RS", "#a2512c"); kind("java jar", "JV", "#a9621a"); kind("c h", "C", "#546a8c"); kind("cpp cc cxx hpp hh", "C+", "#546a8c"); kind("cs", "C#", "#68378f");
kind("swift", "SW", "#d1481f"); kind("kt kts", "KT", "#7650e0"); kind("rb", "RB", "#a8281c"); kind("php", "PH", "#5b609c"); kind("lua", "LU", "#2c4a9a");
kind("sql db sqlite", "DB", "#7a5c12"); kind("yml yaml toml ini conf cfg env properties lock gitignore", "≡", "#6a6a6a"); kind("csv tsv xlsx", "▦", "#2d7a4c");
kind("diff patch", "±", "#6a6a6a"); kind("pdf", "PDF", "#b3261e"); kind("zip gz tar tgz 7z dmg", "ZIP", "#7d6a55");
const PICTURES = /\.(png|jpe?g|gif|webp|svg|ico|icns|heic|bmp|tiff?)$/i;
const NAMES = new Map([["dockerfile", "sh"], ["makefile", "sh"]]);

export function iconFor(name, dir, open) {
  if (dir) return svg(...(open ? OPEN : [SHUT]));
  if (PICTURES.test(name)) return svg(...PICTURE);
  const low = name.toLowerCase(), k = KINDS.get(NAMES.get(low) || low.split(".").pop());
  if (!k || !low.includes(".") && !NAMES.has(low)) return svg(PAGE);
  const [letters, back, ink] = k;
  return svg(["rect", { x: 1, y: 1.500, width: 18, height: 13, rx: 3, fill: back }],
    ["text", { x: 10, y: 11.400, fill: ink, "text-anchor": "middle", "font-size": letters.length > 2 ? 7.500 : 9.500, "font-weight": 700 }, letters]);
}
export const newFile = () => svg(PAGE, PLUS);
export const newFolder = () => svg(["path", { ...LINE, d: SHUT[1].d }], ["path", { ...PLUS[1], d: "M10 6.700v4.600M7.700 9h4.600" }]);
