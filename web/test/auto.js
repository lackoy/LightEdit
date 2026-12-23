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
  await wait(300); post({ end: failed });
})();
