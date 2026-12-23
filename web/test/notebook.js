// Tests of notebook.js without a window: node, after bundling. Run by test.sh.
import { halfOpen, remember, readNotebook, writeNotebook, newNotebook, cellsOf, plainPython } from "../src/notebook.js";
import { format } from "../src/format.js";
import { byId } from "../src/langs.js";
import { EditorState } from "@codemirror/state";
import { readFileSync } from "node:fs";

let bad = 0;
const is = (what, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) bad++; console.log((ok ? "ok    " : "FAIL  ") + "notebook: " + what + (ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`)); };
const T = "```";
const md = (source, more) => ({ cell_type: "markdown", metadata: {}, source, ...more }), code = (source, more) => ({ cell_type: "code", execution_count: 1, metadata: {}, outputs: [], source, ...more });
const file = (cells, step = 1, more) => JSON.stringify({ cells, metadata: { language_info: { name: "python" } }, nbformat: 4, nbformat_minor: 5, ...more }, null, step);
const out = t => [{ output_type: "stream", name: "stdout", text: [t] }];
const cells = s => JSON.parse(s).cells;

const base = [md(["# T\n", "a"]), code(["a = 1\n", "b"], { id: "aa", outputs: out("one") }), md("x"), md("y", { attachments: { p: { "image/png": "iVBO" } } }), code("c = 1.0", { id: "bb", outputs: out("two"), metadata: { n: 1 } })];
for (const [name, step] of [["indented", 1], ["on one line", 0], ["with tabs", "\t"], ["with two spaces", 2]]) {
  const src = file(base, step), nb = readNotebook(src);
  is(`${name}: the text`, nb?.text, `# T\na\n\n${T}python\na = 1\nb\n${T}\n\nx\n\n<!-- cell -->\n\ny\n\n${T}python\nc = 1.0\n${T}\n`);
  is(`${name}: unchanged is the same file`, writeNotebook(nb, nb.text, true) === src);
  const next = writeNotebook(nb, nb.text.replace("a = 1\nb", "a = 2\nb\nc"), true);
  is(`${name}: a change stays in its cell`, next, step === 0 ? src.replace('"a = 1\\n","b"', '"a = 2\\n", "b\\n", "c"') : src.replace("a = 1", "a = 2").replace(/^(\s*)"b"$/m, '$1"b\\n",\n$1"c"'));
  is(`${name}: undo gives the same file`, writeNotebook(nb, readNotebook(src).text, true) === src);
}
const open = () => readNotebook(file(base));
const go = (nb, f) => cells(writeNotebook(nb, f(nb.now ?? nb.text), true));
{
  const nb = open(), [first, one, , , two] = cellsOf(nb.text, "python").cells;
  let c = go(nb, t => t.replace("x\n\n", `x\n\n${T}\nnew = 1\n${T}\n\n`));
  is("a bare block becomes a code cell", [c.length, c[3].cell_type, c[3].source, c[3].outputs, /^[0-9a-f]{8}$/.test(c[3].id), c[1].id, c[5].id], [6, "code", ["new = 1"], [], true, "aa", "bb"]);
  is("and one empty line makes no text cell", c[4].source, "y");
  c = go(open(), t => t.replace(`${T}python\na = 1\nb\n${T}\n\n`, ""));
  is("a removed block removes its cell", c.map(x => x.id).filter(Boolean), ["bb"]);
  const back = open(); go(back, t => t.replace(`${T}python\na = 1\nb\n${T}\n\n`, ""));
  is("undo brings the output back", go(back, t => t)[1].outputs, out("one"));
  const swapped = open(), A = `${T}python\na = 1\nb\n${T}`, C = `${T}python\nc = 1.0\n${T}`;
  is("moved cells keep their output", go(swapped, t => t.replace(A, "@").replace(C, A).replace("@", C)).filter(x => x.id).map(x => [x.id, x.outputs[0].text[0]]), [["bb", "two"], ["aa", "one"]]);
  const twice = open();
  is("a copied cell gets its own id", new Set(go(twice, t => t + "\n" + A + "\n").map(x => x.id).filter(Boolean)).size, 3);
  // Opening a block swallows the next one until it is closed.
  const half = open(), text = half.text.replace("# T", `${T}python\nq\n# T`);
  is("an open block is noticed", cellsOf(text, "python").open >= 0);
  go(half, () => text);
  const done = go(half, t => t.replace("# T", `${T}python\nq\n${T}\n\n# T`));
  is("and costs no output", done.filter(x => x.cell_type === "code").map(x => [x.source, x.outputs.length]), [[["q"], 0], [["a = 1\n", "b"], 1], ["c = 1.0", 1]]);
}
{ // blocks that swallow what is behind them
  const nb = open(), half = f => halfOpen(nb, f(nb.text)) >= 0, A = `${T}python\na = 1\nb\n${T}`;
  is("half open blocks are noticed", ["~~~\n", `${T}bash\nls\n`, `${T}\nq\n`, `${T}python\nq\n`, `${T}raw\nq\n`, "~~~\nq\n~~~\n~~~\n"].map(s => half(t => s + t)), Array(6).fill(true));
  is("also at other places", [half(t => t.replace("b\n" + T, "b")), half(t => t.replace(T + "python\na", "a")), half(t => t + "~~~\n"), half(t => t.replace("x\n", `x\n${T}\nq\n${T}bash\nz\n${T}\n`))], [true, true, true, true]);
  is("whole ones are fine", [half(t => t), half(t => `~~~\nq\n~~~\n${T}bash\nls\n${T}\n` + t), half(t => t.replace(A, "")), half(t => "\`\`\`\`md\n" + A + "\n\`\`\`\`\n" + t)], [false, false, false, false]);
  const about = readNotebook(file([md(`~~~\n${T}python\n~~~`), code("1")]));
  is("a text about Markdown is meant so", [halfOpen(about, about.text), halfOpen(about, about.text + "more\n"), halfOpen(about, "~~~\n" + about.text) >= 0], [-1, -1, true]);
}
is("attached pictures stay", go(open(), t => t.replace("\ny\n", "\nyy\n"))[3].attachments, { p: { "image/png": "iVBO" } });
for (const [name, list] of Object.entries({
  "an empty notebook": [], "empty cells": [md(""), code(""), md([]), md("\n\n"), code("\n"), code("\n\n")],
  "blocks in a text cell": [md(`a\n${T}python\nx\n${T}\n${T}\ny\n${T}\n${T}bash\nz\n${T}\n~~~\n${T}python\n~~~`), code("1"), md(`- a\n  ${T}\n  b\n  ${T}`)],
  "blocks in a code cell": [code(`"""\n${T}python\nx\n${T}\n\`\`\`\`\n"""`), code(`  ${T}`)], "the mark itself": [md("<!-- cell -->\na\n<!-- \\cell -->"), md("b")],
  "{text}": [md(`${T}python {text}\na\n${T}\n${T} {text}\nb\n${T}`)], "raw cells": [{ cell_type: "raw", metadata: {}, source: ["a\n", "b"] }, md(`${T}raw\nx\n${T}`)],
  "Windows line ends": [md("a\r\nb\r\n"), code("a\r\nb")], "quotes and escapes": [code('"\\"\\\\" # \u2028 한글 "source": ["'), md('"cells": [] }]')],
})) for (const step of [0, 1]) {
  const src = file(list, step), nb = readNotebook(src);
  is(`${name} (${step})`, nb && writeNotebook(nb, nb.text, true) === src);
  if (!nb) continue;
  const more = cells(writeNotebook(nb, nb.text + `\n${T}\nend\n${T}\n`, true));
  is(`${name} (${step}), one more`, [more.length, more.at(-1).source, more.slice(0, -1)], [list.length + 1, ["end"], list]);
}
is("other languages", readNotebook(file([code("x <- 1"), md(`${T}python\n1\n${T}`)], 1, { metadata: { language_info: { name: "R" } } }))?.text, `${T}r\nx <- 1\n${T}\n\n${T}python\n1\n${T}\n`);
for (const [name, s] of Object.entries({ "broken JSON": '{"cells":[', "version 3": '{"nbformat":3,"worksheets":[]}', "an old version": '{"nbformat":3,"cells":[]}', "a strange cell": file([{ cell_type: "x", source: "" }]), "a strange source": file([md(5)]), "a block without an end": file([md(`${T}python\nx`), code("y")]) })) is(name + " stays JSON", readNotebook(s), null);
{
  const nb = newNotebook(), c = JSON.parse(writeNotebook(nb, `# 새 노트\n\n${T}\nprint(1)\n${T}`, true));
  is("a new notebook", [c.nbformat, c.cells.map(x => [x.cell_type, x.source]), c.cells[1].outputs], [4, [["markdown", ["# 새 노트"]], ["code", ["print(1)"]]], []]);
}
{ // random changes: the file always says what the text says, and nobody loses or doubles an output
  let seed = 7; const rnd = n => (seed = seed * 1103515245 + 12345 & 0x7fffffff) % n;
  const pool = ["a", "", `${T}`, `${T}python`, "<!-- cell -->", "# h", "x = 1", `${T}bash`, "~~~", "<!-- \\cell -->", `${T} {text}`, "  "];
  let wrong = 0, doubled = 0;
  for (let run = 0; run < 300; run++) {
    const nb = open(); let lines = nb.text.split("\n");
    for (let k = 0; k < 15; k++) {
      const at = rnd(lines.length + 1); lines.splice(at, rnd(3), ...Array.from({ length: rnd(3) }, () => pool[rnd(pool.length)]));
      const got = cells(writeNotebook(nb, lines.join("\n"), true)), want = cellsOf(lines.join("\n"), "python").cells;
      if (got.length !== want.length || got.some((c, i) => c.cell_type !== want[i].type)) wrong++;
      const ids = got.map(c => c.id).filter(Boolean); if (new Set(ids).size !== ids.length) doubled++;
    }
    if (writeNotebook(nb, readNotebook(nb.src)?.text ?? nb.text, true) == null) wrong++;
  }
  is("random changes", [wrong, doubled], [0, 0]);
}
is("commands of Jupyter are no errors", ["%time f(x)", "  !ls -l", "f??", "x = !ls", "%%bash\nls |", "%%time\nx", "a % b"].map(plainPython), ["0         ", "  0     ", "0  ", "x = 0  ", "", "0     \nx", "a % b"]);
{
  const src = `t  text\n\n${T}\na=1;b=2\nif a:print(b)\n${T}\n\n${T}\n%time a=1\n${T}\n\n${T}bash\na=1;b=2\n${T}\n`, f = s => format(byId("notebook"), EditorState.create({ doc: s }));
  const got = await f(src);
  is("formatting", got, src.replace("a=1;b=2\nif a:print(b)", "a = 1\nb = 2\nif a:\n    print(b)"));
  is("formatting again", await f(got) === got);
}
{ // which old cell a changed one comes from
  const B = (...l) => l.map(x => `${T}python\n${x}\n${T}\n`).join("\n"), nbOf = l => readNotebook(file(l.map((x, i) => code(x, { id: "c" + i, outputs: out(x) }))));
  const got = (l, ...next) => cells(writeNotebook(nbOf(l), B(...next), true)).map(c => c.outputs[0]?.text[0] ?? null);
  is("deleted, changed and added at once", got(["load()", "plot(x)"], "plot(x, y)", "brand_new()"), ["plot(x)", null]);
  is("one cell written anew", got(["a", "load()", "b"], "a", "xyz", "b"), ["a", "load()", "b"]);
  is("two cells written anew", got(["load()", "plot"], "11111", "22222"), ["load()", "plot"]);
  is("moved and changed", got(["value = 10", "k", "z"], "k", "z", "value = 100"), ["k", "z", "value = 10"]);
  is("the old form above the changed one", got(["value = 10", "k"], "value = 10", "value = 11", "k"), ["value = 10", null, "k"]);
  const many = Array.from({ length: 150 }, (_, i) => `value_${i} = compute(${i})`);
  is("150 changed and one added", got(many, "new()", ...many.map(x => x + " # changed")), [null, ...many]);
  const big = Array.from({ length: 1200 }, (_, i) => "x" + i), nb = nbOf(big), text = nb.text;
  writeNotebook(nb, "", true); is("undo of 1200 removed cells", cells(writeNotebook(nb, text, true)).filter(c => c.outputs.length).length, 1200);
  const again = nbOf(["a", "b"]); remember(again, nbOf(["a", "b"]));
  const c = cells(writeNotebook(again, B("a", "b", "b"), true)); is("a copy after a restart", [new Set(c.map(x => x.id)).size, c[2].outputs.length], [3, 0]);
}
for (const step of [0, 1]) { // pictures go along with their text
  const pic = (n, d) => ({ attachments: { [n]: { "image/png": d } } }), nb = readNotebook(file([md("![](attachment:q.png)", pic("q.png", "QQ")), code("1"), md("![](attachment:p%201.png)", pic("p 1.png", "PP")), md("x")], step));
  const c = cells(writeNotebook(nb, nb.text.replace(`${T}python\n1\n${T}\n\n`, "").replace("\nx\n", "\nx ![](attachment:q.png)\n"), true));
  is(`joined text cells keep their pictures (${step})`, [c.length, Object.keys(c[0].attachments).sort(), c[0].attachments["p 1.png"], c[1].attachments], [2, ["p 1.png", "q.png"], { "image/png": "PP" }, { "q.png": { "image/png": "QQ" } }]);
}
{
  const f = async s => (await format(byId("notebook"), EditorState.create({ doc: `${T}\n${s}\n${T}\n` }))).slice(4, -5);
  is("; at the end of a cell stays", [await f("a=1;df.plot();"), await f("fig;  # show"), await f("a=1 # b;"), await f("x='a;'")], ["a = 1\ndf.plot();", "fig;  # show", "a = 1 # b;", "x = 'a;'"]);
  is("more commands of Jupyter", ["d['a'] = !ls", "df.head()?", "if a: !ls", "x = (y\n  %width)", 'def f():\n  """\n  !a\\\n  """', "print('a?')", "f(a, '= !b')"].map(plainPython), ["d['a'] = 0  ", "0         ", "if a: 0  ", "x = (y\n  %width)", 'def f():\n  """\n  !a\\\n  """', "print('a?')", "f(a, '= !b')"]);
  is("the kernel names the language", [[{ name: "text" }, { name: "python3" }], [{ name: "markdown" }], [{ name: "text" }, { language: "R" }]].map(([language_info, kernelspec]) => readNotebook(file([code("1")], 1, { metadata: { language_info, kernelspec } })).lang), ["python", "python", "r"]);
}
{ // files made to be slow or to grow
  const fast = (what, f, most = 1500) => { const t = performance.now(), r = f(), ms = performance.now() - t; is(what, ms < most ? r : `${Math.round(ms)} ms`); };
  const wide = file(Array(1500).fill(code("a")), 0).replace("},{", "}," + " ".repeat(100000) + "{");
  fast("a long gap is not repeated", () => { const nb = readNotebook(wide); return writeNotebook(nb, nb.text + "b", true).length < wide.length * 2; });
  const far = file([code(["a"])], 1).replace('"source"', " ".repeat(200000) + '"source"');
  fast("a deep start is not repeated", () => { const nb = readNotebook(far); return writeNotebook(nb, nb.text.replace("\na\n", "\n" + "b\n".repeat(3000)), true).length < 1e6; });
  fast("spaces in a text cell", () => { const nb = readNotebook(file([md("a" + " ".repeat(300000) + "b")])); return writeNotebook(nb, nb.text + "c", true).length > 300000; });
  fast("spaces in a code cell", () => plainPython(" ".repeat(600000) + "y").length === 600001 && plainPython("a ".repeat(300000) + "!").length === 600001 && plainPython("a:" + ": ".repeat(300000)).length === 600002 && plainPython("if a" + ": ".repeat(300000)).length === 600004);
  fast("a million marks", () => !!readNotebook(file([code((T + "\n").repeat(1e6))])), 4000);
  fast("50,000 equal cells changed", () => { const nb = readNotebook(file(Array(50000).fill(code("a", { outputs: out("z") })))); return JSON.parse(writeNotebook(nb, nb.text.replaceAll("\na\n", "\nb\n"), true)).cells.every(c => c.outputs.length); }, 4000);
}
for (const f of process.argv.slice(2)) { const s = readFileSync(f, "utf8"), nb = readNotebook(s); is(f.split("/").pop(), !nb ? "JSON" : writeNotebook(nb, nb.text, true) === s); }
{
  const big = file(Array.from({ length: 1000 }, (_, i) => i % 2 ? code(`x${i} = 1\n`.repeat(20), { outputs: out("z".repeat(20000)) }) : md(`text ${i}\n`.repeat(10)))), t0 = performance.now(), nb = readNotebook(big), t1 = performance.now();
  writeNotebook(nb, nb.text.replace("x501 = 1", "x501 = 2")); const t2 = performance.now();
  is("10 MB and 1000 cells are fast", [t1 - t0 < 1500, t2 - t1 < 300], [true, true]); console.log(`      read ${Math.round(t1 - t0)} ms, change ${Math.round(t2 - t1)} ms`);
}
process.exit(bad ? 1 : 0);
