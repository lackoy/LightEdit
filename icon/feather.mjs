// node icon/feather.mjs   draws icon.svg. Then run: swift icon/make.swift
// A feather built the way one grows: barbs leave the shaft, lean toward the tip,
// hold on to their neighbours, and come apart only near the edge.
import { writeFileSync } from "fs";
const LOOK = { tile: "#1e1e1e", a: [236, 233, 226], dark: [176, 171, 162], shaft: ["#cfc6b4", "#f6f1e6"], down: "#d9d5cc" };
const MOVE = "-32 -32";
let seed = 11;
const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const wob = n => (rnd() + rnd() - 1) * n;
const P = [[262, 826], [372, 668], [612, 500], [742, 206]];
const at = u => [0, 1].map(k => (1-u)**3*P[0][k] + 3*(1-u)**2*u*P[1][k] + 3*(1-u)*u*u*P[2][k] + u**3*P[3][k]);
const dir = u => { const d = [0, 1].map(k => 3*(1-u)**2*(P[1][k]-P[0][k]) + 6*(1-u)*u*(P[2][k]-P[1][k]) + 3*u*u*(P[3][k]-P[2][k])), l = Math.hypot(...d); return d.map(x => x / l); };
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t), rgb = c => "#" + c.map(x => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("");
const smooth = (a, b, x) => { x = Math.max(0, Math.min(1, (x - a) / (b - a))); return x * x * (3 - 2 * x); };
const f = x => x.toFixed(1);
const START = 0.2, N = 460, parts = [], over = [];
// A thin tapered shape from b to e, pulled toward c.
function strand(b, c, e, w, color, opacity = 1) {
  const nrm = (p, q) => { const x = [p[1] - q[1], q[0] - p[0]], l = Math.hypot(...x) || 1; return x.map(k => k / l * w / 2); };
  const g = nrm(b, c), h = nrm(c, e);
  return `<path fill="${color}"${opacity < 1 ? ` opacity="${opacity.toFixed(2)}"` : ""} d="M${f(b[0]+g[0])} ${f(b[1]+g[1])}Q${f(c[0]+h[0])} ${f(c[1]+h[1])} ${f(e[0]+h[0]*.22)} ${f(e[1]+h[1]*.22)}L${f(e[0]-h[0]*.22)} ${f(e[1]-h[1]*.22)}Q${f(c[0]-h[0])} ${f(c[1]-h[1])} ${f(b[0]-g[0])} ${f(b[1]-g[1])}Z"/>`;
}
const vane = v => START + (1 - START) * v;
const off = (v, side, w) => { const u = vane(v), p = at(u), t = dir(u); return [p[0] - t[1] * side * w, p[1] + t[0] * side * w]; };
const turn = (p, o, a) => { const x = p[0] - o[0], y = p[1] - o[1]; return [o[0] + x * Math.cos(a) - y * Math.sin(a), o[1] + x * Math.sin(a) + y * Math.cos(a)]; };
for (const side of [-1, 1]) {
  const wide = side > 0 ? 150 : 88; // the trailing vane is wider
  // The outline of the vane: full early, narrowing slowly, round at the tip.
  const outline = v => wide * (.3 + .7 * smooth(-.05, .36, v)) * Math.sqrt(Math.max(0, 1 - v ** 4.2)) * (1 - .16 * v);
  const splits = side > 0 ? [[.27, .085, 12], [.62, .05, 9]] : [[.49, .055, 9]];
  let tone = 0, clump = 0, left = 0, short = 0;
  for (let i = 0; i < N; i++) {
    const v = i / (N - 1) * .995;
    if (!left--) { left = 5 + rnd() * 16; clump = wob(.03); tone = wob(.2); short = wob(.04); }
    let bend = clump;
    for (const [s, size, reach] of splits) { const d = (v - s) * N; if (Math.abs(d) < reach * 2.4) bend += (d < 0 ? 1 : -1) * size * Math.exp(-Math.abs(d) / reach) * (d < 0 ? .8 : .45); }
    const ahead = Math.min((side > 0 ? .19 : .17) * (.62 + .38 * smooth(0, .3, v)), (1 - v) * .72), ve = v + ahead;
    const b = at(vane(v)), w = outline(ve) * (1 + short * .7 + wob(.03) + wob(.12) * (1 - smooth(0, .12, v)));
    const c = off(v + ahead * .36, side, w * .58), e = turn(off(ve, side, w), c, side * bend * 1.7);
    let col = mix(LOOK.a, LOOK.dark, Math.max(0, .14 + tone * .8 + wob(.3) + (side > 0 ? .16 : 0)));
    parts.push(strand(b, c, e, 3.6 + 1 * (1 - v), rgb(col)));
    // The barbs are thicker and shaded where they join the shaft.
    const k = .06 + rnd() ** 2 * .3, m = b.map((x, j) => x + (c[j] - x) * k), z = b.map((x, j) => x + (c[j] - x) * k * 2);
    over.push(strand(b, m, z, 1.5, rgb(mix(col, LOOK.dark, 1.1)), .3));
    // Fine lines between barbs, strongest toward the edge.
    if (rnd() < .45) { const h = .35 + rnd() * .3, y = [0, 1].map(j => (1-h)**2 * b[j] + 2*(1-h)*h * c[j] + h*h * e[j]); over.push(strand(y, y.map((x, j) => (x + e[j]) / 2 + (c[j] - (b[j] + e[j]) / 2) * .22), e, 1.1, rgb(mix(col, LOOK.dark, 1.3)), .45)); }
  }
  // Loose down below the vane.
  for (let i = 0; i < 64; i++) {
    const u = START - .05 + i / 64 * .1, b = at(u), t = dir(u), a = (96 - rnd() * 50) * Math.PI / 180, l = (30 + rnd() * 62) * (.5 + i / 96);
    const go = (a, l) => [0, 1].map(k => b[k] + l * (Math.cos(a) * t[k] + Math.sin(a) * (k ? t[0] : -t[1]) * side));
    parts.unshift(strand(b, go(a + .25, l * .55), go(a + wob(1.5), l), 1, LOOK.down, .3 + rnd() * .4));
  }
}
function shaft(w0, shift, color, end = 1) {
  const L = [], R = [];
  for (let k = 0; k <= 40; k++) { const u = k / 40 * end, p = at(u), t = dir(u), w = w0 * (1 - u) ** .8 * (u < .06 ? .45 + u * 9 : 1) * (u > end - .12 ? .3 + .7 * (end - u) / .12 : 1) + .5; L.push([p[0] - t[1]*(w+shift), p[1] + t[0]*(w+shift)]); R.unshift([p[0] + t[1]*(w-shift), p[1] - t[0]*(w-shift)]); }
  return `<path fill="${color}" d="M${[...L, ...R].map(p => p.map(f).join(" ")).join("L")}Z"/>`;
}
writeFileSync(new URL("icon.svg", import.meta.url), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect x="100" y="100" width="824" height="824" rx="185" fill="${LOOK.tile}"/><g transform="translate(${MOVE}) scale(1.05)">${parts.join("")}${over.join("")}${shaft(9.5, 0, LOOK.shaft[0], .97)}${shaft(3.4, -2.2, LOOK.shaft[1], .9)}</g></svg>`);
