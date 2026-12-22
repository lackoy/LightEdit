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
  const dock = async () => { if (document.body.classList.contains("noside")) { LE.run("side"); await wait(250); } }; // typing hid the side bar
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
  await click("outfolder"); is("a folder link that leads out stays shut", tree.innerText.includes("폴더 밖을 가리키는 링크"));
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
  $('#tree header button[title="새 파일"]').click(); await wait(250); is("name field", act().tagName, "INPUT");
  key("Escape"); await wait(250); is("Escape at the top goes to the text", act().classList.contains("cm-content"));
  const add = $('#tree header button[title="새 파일"]'); add.click(); add.click(); await wait(300);
  is("two quick clicks give one field", all(".naming input").length, 1);
  act().value = "f002.md"; key("Enter"); await wait(250); is("a used name is refused", $("#notice").innerText.includes("이미 있습니다") && act().tagName === "INPUT");
  act().value = "한글.md"; key("Enter", { isComposing: true }); is("Enter that ends a Korean letter does not submit", act().tagName, "INPUT");
  key("Enter"); await wait(450); is("a new file opens", tab(), "한글.md");
  await type("내용"); await menu("한글.md"); await back(); await pick("이름 바꾸기"); is("rename works after a redraw", act().tagName, "INPUT");
  act().value = "x.js"; key("Enter"); await wait(300);
  is("rename keeps the tab and its text", [tab(), text(), $("#lang").value], ["x.js*", "내용", "javascript"]);
  is("rename keeps focus", act() === node("x.js"));
  LE.run("save"); await wait(250); is("saved under the new name", tab(), "x.js");

  // Trash; the test server takes 600 ms for it
  await click("f050.md"); key("Backspace", { metaKey: true }); await wait(120); editor(); await type("late "); await until(() => !node("f050.md")); await until(() => $("#notice").innerText.includes("새 문서")); await wait(200);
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
  await slash("> ", "/수식", "Tab", "> $$\n> 수식\n> $$\n> ");
  await fresh("> | a | b |\n> | --- | --- |\n> | c | d |"); key("Tab"); await wait(50); await type("X");
  is("Tab at the end of a table adds a row", text().split("\n").at(-1), "> | X      |       |");
  await fresh("$\\def\\a#1{#1#1}\\a{x}$ $\\label{notice}x$"); LE.run("preview"); await wait(400);
  is("math: macros stay as text, no ids", [all(".md .bad").length, all(".md math").length, all(".md .math [id]").length], [1, 1, 0]);

  // Side bar while editing
  const hidden = () => getComputedStyle(tree).visibility === "hidden";
  const mouse = async (x, y, o = {}) => { document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, movementX: 1, bubbles: true, ...o })); await wait(450); };
  await click("f003.md"); is("the side bar shows", hidden(), false);
  editor(); await type("a"); await wait(150); is("typing hides the side bar", [hidden(), $("#panes").getBoundingClientRect().left], [true, 0]);
  is("the choice to show it stays", localStorage.getItem("side"), "1");
  await mouse(3, 300, { buttons: 1 }); is("selecting text up to the edge does not open it", hidden());
  await mouse(3, 300); is("the mouse at the edge shows it over the text", [hidden(), $("#panes").getBoundingClientRect().left], [false, 0]);
  await mouse(100, 300); is("it stays under the mouse", hidden(), false);
  node("f004.md").click(); await until(() => tab() === "f004.md"); is("a file opens from it", tab(), "f004.md");
  await mouse(500, 300); is("it goes when the mouse leaves", [hidden(), act().classList.contains("cm-content")], [true, true]);
  await mouse(3, 300); editor(); await type("b"); await wait(150); is("typing hides it at once", hidden());

  // Finder
  const rows = () => all("#found .row span:not(.icon)").map(r => r.textContent);
  const ask = async t => { act().value = t; act().dispatchEvent(new Event("input", { bubbles: true })); await wait(80); };
  LE.run("findFile"); await wait(300); is("the file used before comes first", rows()[0], "f003.md");
  await ask("in.md"); is("finds a file in a closed folder", rows()[0], "in.md");
  key("Enter", { isComposing: true }); is("Enter that ends a Korean letter does not pick", !!$("#finder"));
  key("Enter"); await until(() => tab() === "in.md"); is("Enter opens it", [tab(), !!$("#finder"), act().classList.contains("cm-content")], ["in.md", false, true]);
  LE.run("findFile"); await wait(100); await ask("zzzz"); is("says when nothing is found", $("#found").innerText, "찾는 항목이 없습니다");
  key("Escape"); is("Escape closes it", [!!$("#finder"), act().classList.contains("cm-content")], [false, true]);
  LE.run("findLang"); await wait(60); await ask("py"); key("Enter"); await wait(60); is("picks a language", $("#lang").value, "python");
  key("1", { code: "Digit1", metaKey: true }); await wait(60); is("⌘1 goes to the first tab", all(".tab")[0].classList.contains("on"));

  const far = () => Number(tree.style.getPropertyValue("--out")), at = x => $("#panes").dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: 300, movementX: 1, bubbles: true }));
  await click("f003.md"); editor(); await type("m"); await wait(200);
  at(60); const seen = [far()]; for (const x of [32, 24, 16, 24]) { at(x); seen.push(far()); } is("it follows the mouse near the edge", seen, [0, .25, .5, .75, .5]);
  at(32); await wait(500); is("a mouse that rests far from the edge closes it", [far(), hidden()], [0, true]);
  at(16); await wait(500); is("a mouse that rests close to the edge opens it", [far(), hidden()], [1, false]);
  const wide = tree.offsetWidth; at(wide + 40); const half = far(); at(wide - 20); is("it follows the mouse away and back", [half, far()], [.5, 1]);
  at(wide + 80); await wait(250); is("it closes when the mouse is away", [far(), hidden()], [0, true]);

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
  await dock(); slow.rename = 500; node("f080.md").focus(); key("F2"); await wait(50); act().value = "f081.md"; key("Enter"); await wait(50); editor(); await type("c"); await wait(600);
  await mouse(3, 300); is("a refused name does not block the side bar", hidden(), false); slow.rename = 0; await mouse(500, 300);

  // Finder results
  fake.files = { entries: [], err: "없음" }; LE.run("findFile"); await wait(150); is("an error is shown", $("#notice").innerText.includes("찾지 못했습니다: 없음")); key("Escape"); delete fake.files;
  const first = async t => { await ask(t); return rows()[0]; };
  LE.run("findFile"); await wait(200); await ask("folders"); is("the path above the folder is not searched", rows(), []); // it is in the name of the temporary folder
  await ask("f1"); key("ArrowDown"); const second = $("#found .row.on").id; act().dispatchEvent(new Event("change")); is("the selection stays when nothing was typed", $("#found .row.on").id, second);
  key("Escape"); LE.run("findLang"); await wait(60);
  is("an exact extension comes first", [await first("js"), await first("ts"), await first("h"), await first("yml")], ["JavaScript", "TypeScript", "C", "YAML"]); key("Escape");
  await click("inlink.md"); LE.run("findFile"); await wait(200); await ask("in.md"); is("a file opened through a link is listed once", all("#found .row").filter(r => r.innerText.includes("in.md")).length <= 1 && all("#found .row").filter(r => r.innerText.includes("aa")).length === 0);
  LE.opened([]); LE.run("new"); await wait(60); is("opening a file closes the finder", !!$("#finder"), false);

  // Mouse at the edge
  await type("e"); const move = (x, y) => document.elementFromPoint(x, y).dispatchEvent(new PointerEvent("pointermove", { clientX: x, clientY: y, movementX: 1, bubbles: true }));
  move(3, 300); document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { clientX: -2 })); await wait(350); is("passing over the edge does not open the side bar", hidden());
  move(3, 300); document.body.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })); await wait(350); is("a click at the edge does not open it", hidden());
  await mouse(3, 300); is("open", hidden(), false); $('#tree header button[title="새 파일"]').click(); move(500, 300); await wait(600);
  is("a name can be typed after the mouse left", [hidden(), act().closest(".naming") !== null], [false, true]); key("Escape"); await wait(250);

  await click("f001.md"); LE.run("side"); await wait(50); is("hiding the side bar moves the keys to the text", act().classList.contains("cm-content"));
  await dock(); LE.run("side"); await wait(250); is("⌘B hides the side bar", [hidden(), localStorage.getItem("side")], [true, "0"]);
  post({ end: failed });
})();
