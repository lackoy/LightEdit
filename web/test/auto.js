// Saving while typing, run by test.sh on a folder with a.md ("one") and b.md ("two").
(async () => {
  const post = m => webkit.messageHandlers.m.postMessage(m), wait = ms => new Promise(r => setTimeout(r, ms));
  let failed = 0;
  const is = (what, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; post({ log: (ok ? "ok    autosave: " : "FAIL  autosave: ") + what + (ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }); };
  onerror = m => { failed++; post({ log: "FAIL  autosave: error in the page: " + m }); };
  onunhandledrejection = e => { post({ log: "FAIL  autosave: " + e.reason }); post({ end: failed + 1 }); };
  const $ = s => document.querySelector(s), node = name => [...document.querySelectorAll(".node")].find(b => b.title === name);
  const until = async f => { for (let i = 0; i < 200 && !f(); i++) await wait(20); await wait(60); };
  const tab = () => { const t = $(".tab.on"); return t.firstChild.textContent + (t.classList.contains("dirty") ? "*" : ""); };
  const type = t => { $(".pane.lit .cm-content").focus(); document.execCommand("insertText", false, t); };
  await until(() => window.LE && tab().startsWith("new.md"));
  type("made"); await wait(100); is("typing marks the file", tab(), "new.md*");
  await until(() => tab() === "new.md"); is("a new file is made", tab(), "new.md");
  await until(() => node("a.md")); node("a.md").click(); await until(() => tab() === "a.md");
  type("A1"); await until(() => tab() === "a.md"); await wait(100); await until(() => tab() === "a.md");
  is("saved without asking", tab(), "a.md");
  const real = window.fetch, soon = async ms => { for (let i = 0; i < ms / 20; i++) await wait(20); };
  window.fetch = (u, o) => String(u).endsWith("/saveDialog") ? Promise.resolve(new Response('{"cancel":true}', { headers: { "Content-Type": "application/json" } })) : real(u, o);
  type("C"); await until(() => tab() === "a.md*"); LE.run("saveAs"); await wait(50); await until(() => tab() === "a.md"); is("a cancelled Save As does not stop the saving", tab(), "a.md");
  // The answer of a save is slow, and the text is undone before it comes.
  window.fetch = async (u, o) => { const r = await real(u, o); if (String(u).endsWith("/save")) await wait(700); return r; };
  await soon(700); type("D"); await until(() => tab() === "a.md*"); await wait(1150); LE.run("undo"); await wait(50); LE.run("close"); await until(() => !tab().startsWith("a.md")); window.fetch = real;
  node("b.md").click(); await until(() => tab() === "b.md"); type("B2"); await wait(50); LE.run("close");
  await until(() => !tab().startsWith("b.md")); is("closing right after typing saves too", tab().startsWith("b.md"), false);
  // Notebooks are written as Markdown and saved as notebooks.
  const all = s => [...document.querySelectorAll(s)];
  const lines = () => all(".pane.lit .cm-line").map(l => l.innerText.replace(/\n/g, "")).join("\n");
  const paste = t => { const c = new DataTransfer(); c.setData("text/plain", t); $(".pane.lit .cm-content").dispatchEvent(new ClipboardEvent("paste", { clipboardData: c, bubbles: true, cancelable: true })); };
  const all_ = () => $(".pane.lit .cm-content").dispatchEvent(new KeyboardEvent("keydown", { key: "a", code: "KeyA", keyCode: 65, metaKey: true, bubbles: true, cancelable: true }));
  node("n.ipynb").click(); await until(() => tab() === "n.ipynb" && $(".cell .out"));
  is("a notebook is text with blocks", [lines(), $(".cell .out").textContent, $("#lang").value], ["```python\na=1;b=2\n```\n", "kept", "notebook"]);
  LE.run("format"); await until(() => lines().includes("a = 1")); is("its cells are put in order", lines(), "```python\na = 1\nb = 2\n```\n");
  await until(() => tab() === "n.ipynb"); $(".pane.lit .cm-content").focus(); all_(); await wait(60); paste("```python\na = 1\nb = 2\n```\n\ndone\n\n```python\nopen"); await wait(1600);
  is("half a block is not saved yet", [tab(), /no end/.test($("#problems").textContent)], ["n.ipynb*", true]);
  all_(); await wait(60); paste("~~~\n```python\na = 1\nb = 2\n```\n\ndone\n"); await wait(1600);
  is("nor half a block of text", tab(), "n.ipynb*");
  $("#lang").value = "source"; $("#lang").dispatchEvent(new Event("change")); await wait(50); is("and it does not become JSON", [lines().slice(0, 3), $("#lang").value], ["~~~", "notebook"]);
  { const asked = [], pressed = [0, 0]; window.fetch = (u, o) => String(u).endsWith("/confirm") ? (asked.push(JSON.parse(o.body).title), Promise.resolve(new Response(String(pressed.shift() ?? 1)))) : real(u, o);
    LE.run("close"); await wait(600); is("closing asks before it joins cells", [tab(), asked.map(t => t.slice(0, 9))], ["n.ipynb*", ["Save the ", "A block i"]]); window.fetch = real; }
  all_(); await wait(60); paste("```python\na = 1\nb = 2\n```\n\ndone\n"); await until(() => tab() === "n.ipynb"); is("a whole one is", tab(), "n.ipynb");
  const pickLang = v => { $("#lang").value = v; $("#lang").dispatchEvent(new Event("change")); };
  pickLang("source"); await wait(100); is("the file itself can be shown", [lines().startsWith('{"cells":[{"cell_type":"code","metadata":{"k":1.0}'), tab()], [true, "n.ipynb"]);
  pickLang("notebook"); await wait(100); is("and the text again", [lines(), tab()], ["```python\na = 1\nb = 2\n```\n\ndone\n", "n.ipynb"]);
  node("o.ipynb").click(); await until(() => tab() === "o.ipynb"); await wait(100); $(".pane.lit .cm-content").focus(); paste("# new\n\n```\nx = 1\n```\n"); await until(() => tab() === "o.ipynb*"); await until(() => tab() === "o.ipynb");
  is("an empty file becomes a notebook", [tab(), all(".cell").length], ["o.ipynb", 2]);
  await wait(300); post({ end: failed });
})();
