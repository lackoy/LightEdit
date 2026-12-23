// Page tests, run by test.sh against the folder it makes.
(async () => {
  const post = m => webkit.messageHandlers.m.postMessage(m), wait = ms => new Promise(r => setTimeout(r, ms));
  let failed = 0;
  const is = (what, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; post({ log: (ok ? "ok    " : "FAIL  ") + what + (ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }); };
  onerror = (m, f, l) => { failed++; post({ log: "FAIL  error in the page: " + m + " " + l }); };
  onunhandledrejection = e => { failed++; post({ log: "FAIL  " + e.reason }); post({ end: failed }); };

  const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)], act = () => document.activeElement;
  const until = async f => { for (let i = 0; i < 150 && !f(); i++) await wait(20); await wait(60); }; // at most three seconds
  const node = name => all(".node").find(b => b.title === name), tree = $("#tree");
  const tab = () => { const t = $(".tab.on"); return t.firstChild.textContent + (t.classList.contains("dirty") ? "*" : ""); };
  const text = () => all(".pane.lit .cm-line").map(l => l.innerText.replace(/\n/g, "")).join("\n");
  const key = (k, o = {}) => act().dispatchEvent(new KeyboardEvent("keydown", { key: k, code: k, keyCode: { Tab: 9, Enter: 13, ArrowDown: 40 }[k] || 0, bubbles: true, cancelable: true, ...o }));
  const type = async t => { for (const c of t) { document.execCommand("insertText", false, c); await wait(8); } await wait(120); };
  const dock = async () => { if (document.body.classList.contains("noside")) { LE.run("side"); await wait(250); } };
  const click = async (name, detail = 1) => { await dock(); node(name).dispatchEvent(new MouseEvent("click", { detail, bubbles: true })); if (node(name).hasAttribute("aria-expanded")) await wait(250); else await until(() => tab().startsWith(name)); };
  const menu = async name => { await dock(); node(name).dispatchEvent(new MouseEvent("contextmenu", { clientX: 60, clientY: 200, bubbles: true, cancelable: true })); };
  const pick = async label => { all("#menu button").find(b => b.innerText.startsWith(label)).click(); await wait(250); };
  const back = async () => { dispatchEvent(new Event("focus")); await wait(250); }; // as when the window becomes active
  const editor = () => $(".pane.lit .cm-content").focus();
  await wait(600);

  // Tree
  is("odd file names do not break the tree", !!node("x.constructor") && !!node("y.__proto__"));
  await click("f001.md");
  is("a click opens the file", tab(), "f001.md");
  is("a click keeps focus in the tree", act() === node("f001.md"));
  key("a"); is("typing goes to the text", act().classList.contains("cm-content"));
  await type("HELLO "); is("typed", tab(), "f001.md*");
  await dock(); node("f002.md").focus(); key("F2"); await wait(50); LE.run("undo"); await wait(50); // f001.md stays on screen
  is("undo in a name leaves the last typed text alone", all(".tab").find(t => t.firstChild.textContent === "f001.md").classList.contains("dirty")); key("Escape"); await wait(250);
  await click("link.md"); is("a link opens", text().startsWith("outside"));
  key("a"); is("typing goes to the text of a link too", act().classList.contains("cm-content"));
  await click("outfolder"); is("a folder link that leads out stays shut", tree.innerText.includes("leads out of the folder"));
  await click("outfolder");
  await click("f002.md", 2); is("a double click goes to the text", act().classList.contains("cm-content"));

  // Scroll position
  await click("f010.md"); tree.scrollTop = 1500; await back(); is("coming back keeps the scroll position", tree.scrollTop, 1500);
  tree.scrollTop = 0; await click("aa"); is("opening a folder keeps the scroll position", tree.scrollTop, 0);

  // Undo stays in the field
  await click("f001.md"); key("F2"); await wait(50);
  LE.run("undo"); is("undo in an untouched name leaves the text alone", tab(), "f001.md*");
  document.execCommand("insertText", false, "QQ"); LE.run("undo"); is("undo in a name", act().value, "f001.md");
  LE.run("redo"); is("redo in a name", act().value, "QQ.md"); LE.run("undo"); LE.run("undo"); LE.run("undo");
  is("more undo changes nothing", [act().value, tab()], ["f001.md", "f001.md*"]);
  key("Escape"); await wait(250); is("Escape goes back to the entry", act() === node("f001.md"));
  editor(); LE.run("find"); await wait(100); LE.run("undo"); is("undo in the search field leaves the text alone", tab(), "f001.md*"); key("Escape");
  editor(); LE.run("undo"); await wait(50); is("undo in the text still works", tab(), "f001.md");

  // New, rename
  $('#tree header button[title="New File"]').click(); await wait(250); is("name field", act().tagName, "INPUT");
  key("Escape"); await wait(250); is("Escape at the top goes to the text", act().classList.contains("cm-content"));
  const add = $('#tree header button[title="New File"]'); add.click(); add.click(); await wait(300);
  is("two quick clicks give one field", all(".naming input").length, 1);
  act().value = "f002.md"; key("Enter"); await wait(250); is("a used name is refused", $("#notice").innerText.includes("already taken") && act().tagName === "INPUT");
  act().value = "한글.md"; key("Enter", { isComposing: true }); is("Enter that ends a Korean letter does not submit", act().tagName, "INPUT");
  key("Enter"); await wait(450); is("a new file opens", tab(), "한글.md");
  await type("내용"); await menu("한글.md"); await back(); await pick("Rename"); is("rename works after a redraw", act().tagName, "INPUT");
  act().value = "x.js"; key("Enter"); await wait(300);
  is("rename keeps the tab and its text", [tab(), text(), $("#lang").value], ["x.js*", "내용", "javascript"]);
  is("rename keeps focus", act() === node("x.js"));
  LE.run("save"); await wait(250); is("saved under the new name", tab(), "x.js");

  // Trash; the test server takes 600 ms for it
  await click("f050.md"); key("Backspace", { metaKey: true }); await wait(120); editor(); await type("late "); await until(() => !node("f050.md")); await until(() => $("#notice").innerText.includes("new document")); await wait(200);
  is("text typed during the move is kept", [tab(), text().startsWith("late ")], ["f050.md*", true]);
  is("focus stays in the text", act().classList.contains("cm-content"));
  await click("f060.md"); key("Backspace", { metaKey: true });
  for (let i = 0; i < 40; i++) { dispatchEvent(new Event("focus")); await wait(20); } // redraws around the end of the move
  await until(() => !node("f060.md")); await wait(300);
  is("trash moves on to the next entry", [!!node("f060.md"), act() === node("f061.md")], [false, true]);
  is("the tab is gone", all(".tab").some(t => t.firstChild.textContent === "f060.md"), false);

  // Slash commands, tables, math
  const fresh = async t => { LE.run("new"); await wait(60); const d = new DataTransfer(); d.setData("text/plain", t); if (t) act().dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); await wait(100); };
  const slash = async (before, cmd, k, want) => { await fresh(before); await type(cmd); key(k); await wait(100); is(`${JSON.stringify(before + cmd)} ${k}`, text(), want); };
  await slash("run ", "/list", "Enter", "run /list\n");
  await slash("- ", "/할일", "Tab", "- [ ] ");
  await slash("", "/numbered", "Enter", "1. ");
  await slash("", "/table 1x1", "Enter", "| Heading 1 |\n| ----- |\n|       |");
  await slash("> ", "/수식", "Tab", "> $$\n> formula\n> $$\n> ");
  await fresh("> | a | b |\n> | --- | --- |\n> | c | d |"); key("Tab"); await wait(50); await type("X");
  is("Tab at the end of a table adds a row", text().split("\n").at(-1), "> | X      |       |");
  await fresh("$\\def\\a#1{#1#1}\\a{x}$ $\\label{notice}x$"); LE.run("preview"); await wait(400);
  is("math: macros stay as text, no ids", [all(".md .bad").length, all(".md math").length, all(".md .math [id]").length], [1, 1, 0]);

  // Vue
  const vue = async t => { await fresh(t); $("#lang").value = "vue"; $("#lang").dispatchEvent(new Event("change")); await until(() => /syntax error/.test($("#problems").textContent)); return $("#problems").textContent; };
  is("Vue: its own syntax is not an error", await vue(`<template>\n<li v-for="a of b" @click="c = 1; d()" :[k]="v" #x="{ y }">{{ a.b }}</li>\n<Link to="/">x</Link><My />\n</template>\n<script setup lang="tsx">\nconst a: X = <b>x</b>\n</script>\n<style lang="scss">\n$a: 1; .b { .c { d: $a } }\n</style>\n`), "No syntax errors");
  is("Vue: an error in the script", (await vue("<template>\n<b/>\n</template>\n<script>\nlet a = (1\n</script>\n")).startsWith("1 syntax error. Line 5:"), true);
  is("Vue: an error in the template", (await vue("<template>\n<b>{{ a + }}</b>\n</template>\n")).startsWith("1 syntax error. Line 2:"), true);
  is("Vue: a tag without an end", (await vue("<template>\n<b>x\n</template>\n")).startsWith("1 syntax error. Line 2:"), true);
  const vueTab = async t => { await fresh(""); $("#lang").value = "vue"; $("#lang").dispatchEvent(new Event("change")); await wait(100); await type(t); await wait(300); key("Tab"); await wait(100); return text(); };
  is("Vue: Tab completes a directive", [await vueTab("<b v-mo"), await vueTab("<b @cl"), await vueTab("<b v-els")], ['<b v-model=""', '<b @click=""', "<b v-else"]);

  // Indentation
  const steps = () => [$(".pane.lit .cm-content").className.match(/step-(\d)/)?.[1], all(".pane.lit .cm-line").map(l => Number(l.className.match(/ind-(\d+)/)?.[1] || 0)).join("")];
  await fresh("a\n  b\n    c\n\n    d\n  e\n\nf"); is("indentation by two spaces", steps(), ["2", "01222100"]);
  await fresh("a\n    b\n        c\n    d"); is("by four spaces", steps(), ["4", "0121"]);
  await fresh("a\n\tb\n\t\tc"); is("by tabs", steps(), ["4", "012"]);
  await fresh("/*\n * a\n * b\n * c\n * d\n */\n\tx\n\t\ty"); is("comments do not hide the tabs", steps(), ["4", "00000012"]);
  await fresh("* a\n  * b\n    * c\n  * b\n    * c"); is("a list with stars", steps(), ["2", "01212"]);
  await fresh("a\n\u3000\u3000b"); is("wide spaces are text", steps()[1], "00");
  await fresh("a\n\tb\n\t\tc");
  const c = $(".pane.lit .ind-2"), size = parseFloat(getComputedStyle(c).backgroundSize), range = document.createRange(), t = document.createTreeWalker(c, 4);
  let at0; while (t.nextNode()) if (t.currentNode.data.includes("c")) { range.setStart(t.currentNode, t.currentNode.data.indexOf("c")); range.setEnd(t.currentNode, t.currentNode.data.indexOf("c") + 1); at0 = range.getBoundingClientRect().left; }
  is("the colours end where the text starts", Math.abs(c.getBoundingClientRect().left + 6 + size - at0) < 1);

  const began = performance.now(); LE.opened([{ fid: 9999, name: "long.md", dir: "/x", text: "# a" + " ".repeat(100000) + "b\n" }]); await wait(300);
  is("a very long line does not stop the window", [tab(), performance.now() - began < 3000], ["long.md", true]); LE.run("close"); await wait(100);

  // Format
  const tidy = async (name, src) => {
    LE.opened([{ fid: 9000 + Math.random(), name, dir: "/x", text: src }]); await wait(80); $("#format").click();
    for (let i = 0; i < 150 && !/^(Formatted|Fix|This|.* is already)/.test($("#notice").textContent); i++) await wait(20);
    await wait(40); const out = $(".pane.lit .cm-content").cmTile?.view?.state.doc.toString() ?? all(".pane.lit .cm-line").map(l => l.textContent).join("\n");
    return out;
  };
  const closeIt = async () => { LE.run("undo"); await wait(40); LE.run("close"); await wait(120); };
  for (const [name, src, want] of [
    ["f.js", 'const a=1;if(a){b("x;{y")}else{c()}for(let i=0;i<3;i++)d(i);', 'const a = 1;\nif (a) {\n  b("x;{y")\n} else {\n  c()\n}\nfor (let i = 0; i < 3; i++) d(i);'],
    ["f.ts", "interface A<T>{a:string;b?:T}let f=<T,>(x:T)=>x;", "interface A<T> {\n  a: string;\n  b?: T\n}\n\nlet f = <T,>(x: T) => x;"],
    ["f.css", ".a{color:red;top:0}b{left:0}", ".a {\n  color: red;\n  top: 0\n}\n\nb {\n  left: 0\n}"],
    ["f.html", "<div><p>a <b>b</b></p><script>if(a){b()}</"+"script></div>", "<div>\n  <p>a <b>b</b></p>\n  <script>\n    if (a) {\n      b()\n    }\n  </"+"script>\n</div>"],
    ["f.xml", "<a><b>t <i>x</i></b><c/></a>", "<a>\n  <b>t <i>x</i></b>\n  <c/>\n</a>"],
    ["f.py", "a=1;b=2\nif a:c(a,b);d()\ns='x;y'", "a = 1\nb = 2\nif a:\n    c(a, b)\n    d()\ns = 'x;y'"],
    ["f.c", '#include <a.h>\nint main(){int a=1;if(a>0){b();}else c();switch(a){case 1:d();break;}return 0;}', '#include <a.h>\nint main() {\n    int a = 1;\n    if (a > 0) {\n        b();\n    } else c();\n    switch (a) {\n        case 1:\n            d();\n            break;\n    }\n    return 0;\n}'],
    ["f.java", "class A{int x=1;void f(){try{g();}catch(E e){h();}}}", "class A {\n    int x = 1;\n    void f() {\n        try {\n            g();\n        } catch (E e) {\n            h();\n        }\n    }\n}"],
    ["f.rs", "fn main(){let a=1;match a{1=>b(),_=>{c();}}}", "fn main() {\n    let a = 1;\n    match a {\n        1 => b(),\n        _ => {\n            c();\n        }\n    }\n}"],
    ["f.php", "<?php function f($a){if($a){return 1;}return 2;}", "<?php function f($a) {\n    if ($a) {\n        return 1;\n    }\n    return 2;\n}"],
    ["f.jsonc", '{"a":1,// x\n"b":[1,2]}', '{\n  "a": 1, // x\n  "b": [1, 2]\n}'],
    ["f.go", "package main;func main(){a();b()}", "package main\n\nfunc main() {\n\ta()\n\tb()\n}\n"],
    ["f.json", '{"a":[1]}', '{\n  "a": [\n    1\n  ]\n}'],
    ["h.js", "const x = {\n  list: [\n    {\n      a: 1,\n    },\n  ],\n};\nswitch (a) {\n  case 1: {\n    b();\n  }\n}\n{\n  c();\n}", 0],
    ["h.c", "int f() {\n    switch (a) {\n        case 1: {\n            b();\n        }\n    }\n    {\n        d();\n    }\n}", 0],
    ["h.vue", '<template lang="pug">\nul\n  li a\n    b x\n</template>\n<i18n>\na:\n  b: 1\n</i18n>', 0],
    ["h.html", "<div>\n  <pre>{{ a }}\n   b   c\n      d</pre>\n</div>", 0],
    ["i.html", '<div><div class="mermaid">a\n  b</div></div>', '<div>\n  <div class="mermaid">a\n  b</div>\n</div>'],
    ["h.php", "<?php\na();\n?>\n", 0],
    ["h.xml", '<html xmlns="http://www.w3.org/1999/xhtml"><p><b>H</b><i>W</i></p></html>', '<html xmlns="http://www.w3.org/1999/xhtml">\n  <p><b>H</b><i>W</i></p>\n</html>'],
    ["deep.js", "{".repeat(1500) + "b;".repeat(20000) + "}".repeat(1500), 0],
    ["g.js", "if(", "if("],
  ]) { is("puts in order: " + name, await tidy(name, src), want || src); if (name === "f.js") { LE.run("undo"); await wait(60); is("and one undo takes it back", all(".pane.lit .cm-line").map(l => l.textContent).join("\n"), src); LE.run("redo"); await wait(40); } await closeIt(); }
  LE.opened([{ fid: 8999, name: "z.kt", dir: "/x", text: "val a=1" }]); await wait(80); is("no Format where it does nothing", $("#format").offsetWidth, 0); LE.run("close"); await wait(100);
  LE.opened([{ fid: 8998, name: "z.js", dir: "/x", text: "a();".repeat(100) }]); await wait(80); is("long lines give a hint", $("#notice").textContent, "z.js has very long lines. ⇧⌥F puts it in order"); LE.run("close"); await wait(100);

  LE.opened([{ fid: 9998, name: "n.ipynb", dir: "/x", text: JSON.stringify({ cells: [{ cell_type: "markdown", source: "##Title" }, { cell_type: "code", source: "def f(): pass", outputs: [{ output_type: "stream", text: "done\n" }] }] }) }]);
  for (let i = 0; i < 100 && !$(".cell pre"); i++) await wait(20);
  is("a notebook opens with its page next to it", [tab(), $(".cell h2")?.textContent, all(".cell code span").length > 0, $(".cell .out")?.textContent], ["n.ipynb", "Title", true, "done"]);
  is("and is edited as Markdown", text(), "##Title\n\n```python\ndef f(): pass\n```\n");
  const cells = all(".cell"); $(".pane.lit .cm-content").focus(); await wait(100);
  const src = text(); act().dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", keyCode: 65, metaKey: true, bubbles: true, cancelable: true })); await wait(60);
  { const c = new DataTransfer(); c.setData("text/plain", src.replace("pass", "stop")); act().dispatchEvent(new ClipboardEvent("paste", { clipboardData: c, bubbles: true, cancelable: true })); }
  for (let i = 0; i < 100 && !$(".cell pre code")?.textContent.includes("stop"); i++) await wait(20);
  is("only the changed cell is made again", [$(".cell pre code")?.textContent, all(".cell").length, all(".cell")[0] === cells[0], all(".cell")[1] === cells[1]], ["def f(): stop", 2, true, false]);
  LE.run("undo"); await wait(300); LE.run("preview"); LE.run("close"); await wait(150);
  await fresh("$$\\begin{matrix}" + "&".repeat(2000) + "\\\\".repeat(2000) + "\\end{matrix}$$\n\n$x$\n"); LE.run("preview"); for (let i = 0; i < 100 && !$(".md math"); i++) await wait(20);
  is("a giant formula stays text", [all(".md math").length, $(".md .math").title], [1, "This formula is too large to show"]); LE.run("preview");

// A notebook after the window restarted, and Markdown saved as a notebook and back.
  { const nb = (...cells) => JSON.stringify({ cells, metadata: {}, nbformat: 4, nbformat_minor: 4 }), code = source => ({ cell_type: "code", execution_count: 1, metadata: {}, source: [source], outputs: [{ output_type: "stream", text: ["kept"] }] });
    LE.opened([{ fid: 9997, name: "r.ipynb", dir: "/x", text: nb(code("a")), draft: nb({ cell_type: "markdown", metadata: {}, source: ["typed"] }, code("ab")) }]); await until(() => all(".cell").length === 2);
    is("the copy of a notebook comes back", [text(), $(".cell .out")?.textContent, tab()], ["typed\n\n```python\nab\n```\n", "kept", "r.ipynb*"]);
    LE.opened([{ fid: 9995, name: "h.ipynb", dir: "/x", text: nb(code("a")), draft: "~~~\n\n```python\na\n```\n" }]); await wait(300);
    is("also with a half open block", [text(), tab(), $("#lang").value], ["~~~\n\n```python\na\n```\n", "h.ipynb*", "notebook"]);
    LE.run("preview");
    const real = window.fetch, sent = []; let name = "s.ipynb";
    window.fetch = (u, o) => { const m = String(u).split("/").pop(), answer = r => Promise.resolve(new Response(JSON.stringify(r))); if (m === "saveDialog") { const p = JSON.parse(o.body), e = name.split(".").pop(); sent.push(p.forms[e] ?? p.text); return answer({ fid: 9996, name, dir: "/x" }); } if (m === "save") { sent.push("second"); return answer({}); } return real(u, o); };
    await fresh("# T\n\n```\nx\n```\n"); LE.run("saveAs"); await until(() => tab() === "s.ipynb");
    is("Markdown saved as a notebook", [tab(), text(), JSON.parse(sent[0]).cells.map(c => c.cell_type), $("#lang").value, sent.length], ["s.ipynb", "# T\n\n```\nx\n```\n", ["markdown", "code"], "notebook", 1]);
    name = "s.md"; LE.run("saveAs"); await until(() => tab() === "s.md");
    is("a notebook saved as Markdown", [tab(), sent.at(-1), $("#lang").value, sent.length], ["s.md", "# T\n\n```\nx\n```\n", "markdown", 2]);
    LE.opened([{ fid: 9994, name: "v3.json", dir: "/x", text: '{"nbformat":3,"worksheets":[]}' }]); await until(() => tab() === "v3.json"); name = "v3.ipynb"; LE.run("saveAs"); await until(() => tab() === "v3.ipynb");
    is("other files are not wrapped in a notebook", [sent.at(-1), $("#lang").value], ['{"nbformat":3,"worksheets":[]}', "source"]);
    const pickLang = v => { $("#lang").value = v; $("#lang").dispatchEvent(new Event("change")); };
    await fresh("# keep\n"); pickLang("notebook"); await wait(50); pickLang("markdown"); await wait(50); is("a new text can be a notebook for a while", text(), "# keep\n");
    window.fetch = real; }

  // Side bar
  const hidden = () => !tree.offsetWidth;
  await click("f003.md"); editor(); await type("a"); is("the side bar stays while typing", [hidden(), $("#panes").getBoundingClientRect().left], [false, tree.offsetWidth]);
  await click("f004.md");

  // Finder
  const rows = () => all("#found .row span:not(.icon)").map(r => r.textContent);
  const ask = async t => { act().value = t; act().dispatchEvent(new Event("input", { bubbles: true })); await wait(80); };
  LE.run("findFile"); await wait(300); is("the file used before comes first", rows()[0], "f003.md");
  await ask("in.md"); is("finds a file in a closed folder", rows()[0], "in.md");
  is("shows what matched", all("#found .row")[0].querySelector("mark")?.textContent, "in.md");
  await ask("aain"); is("letters apart are shown in the folder and the name", all("#found .row").find(r => r.textContent.includes("in.md")) && [...all("#found .row").find(r => r.textContent.includes("in.md")).querySelectorAll("mark")].map(m => m.textContent), ["in", "aa"]);
  await ask("in.md");
  key("Enter", { isComposing: true }); is("Enter that ends a Korean letter does not pick", !!$("#finder"));
  key("Enter"); await until(() => tab() === "in.md"); is("Enter opens it", [tab(), !!$("#finder"), act().classList.contains("cm-content")], ["in.md", false, true]);
  LE.run("findFile"); await wait(100); await ask("zzzz"); is("says when nothing is found", $("#found").innerText, "Nothing found");
  key("Escape"); is("Escape closes it", [!!$("#finder"), act().classList.contains("cm-content")], [false, true]);
  LE.run("findLang"); await wait(60); await ask("py"); key("Enter"); await wait(60); is("picks a language", $("#lang").value, "python");
  key("1", { code: "Digit1", metaKey: true }); await wait(60); is("⌘1 goes to the first tab", all(".tab")[0].classList.contains("on"));

  // While an answer is slow
  const real = window.fetch, slow = {}, fake = {};
  window.fetch = async (u, o) => { const m = String(u).split("/").pop(); await wait(slow[m] || 0); return fake[m] ? new Response(JSON.stringify(fake[m])) : real(u, o); };
  slow.files = 700;
  await click("f001.md"); editor(); await type("s"); LE.run("findFile"); await wait(50); key("Escape"); LE.run("save"); await wait(300);
  is("saves while the file list loads", tab(), "f001.md");
  await wait(600); LE.run("findFile"); await wait(50); await ask("f002.md"); key("Enter"); await wait(60); is("goes to an open file while the list loads", tab(), "f002.md");
  await click("link.md"); await wait(600); LE.run("findFile"); await wait(50); await ask("nk.md");
  is("a weak match at first", rows()[0], "k.md"); await until(() => rows().length > 1);
  is("a better match that comes later is selected", $("#found .row.on span:not(.icon)").textContent, "nk.md");
  key("Escape"); slow.files = 0;
  await click("f070.md"); key("Backspace", { metaKey: true }); await wait(80); LE.run("findFile"); await wait(80); await ask("f070.md");
  await until(() => !all(".tab").some(t => t.firstChild.textContent === "f070.md")); key("Enter"); await wait(100);
  is("a file that is gone does not open without a tab", all(".tab.on").length, 1);
  await dock(); slow.rename = 500; node("f080.md").focus(); key("F2"); await wait(50); act().value = "f081.md"; key("Enter"); await wait(50); LE.run("side"); editor(); await wait(600);
  await dock(); is("a refused name does not block the side bar", all(".naming").length, 0); slow.rename = 0;

  // Finder results
  fake.files = { entries: [], err: "none" }; LE.run("findFile"); await wait(150); is("an error is shown", $("#notice").innerText.includes("search the folder: none")); key("Escape"); delete fake.files;
  const first = async t => { await ask(t); return rows()[0]; };
  LE.run("findFile"); await wait(200); await ask("folders"); is("the path above the folder is not searched", rows(), []); // it is in the name of the temporary folder
  await ask("f1"); key("ArrowDown"); const second = $("#found .row.on").id; act().dispatchEvent(new Event("change")); is("the selection stays when nothing was typed", $("#found .row.on").id, second);
  key("Escape"); LE.run("findLang"); await wait(60);
  is("an exact extension comes first", [await first("js"), await first("ts"), await first("h"), await first("yml")], ["JavaScript", "TypeScript", "C", "YAML"]); key("Escape");
  await click("inlink.md"); LE.run("findFile"); await wait(200); await ask("in.md"); is("a file opened through a link is listed once", all("#found .row").filter(r => r.innerText.includes("in.md")).length <= 1 && all("#found .row").filter(r => r.innerText.includes("aa")).length === 0);
  LE.opened([]); LE.run("new"); await wait(60); is("opening a file closes the finder", !!$("#finder"), false);

  await click("f001.md"); LE.run("side"); await wait(50); is("hiding the side bar moves the keys to the text", act().classList.contains("cm-content"));
  await dock(); LE.run("side"); await wait(250); is("⌘B hides the side bar", hidden()); LE.run("side"); await wait(200); is("and shows it again", hidden(), false);
  post({ end: failed });
})();
