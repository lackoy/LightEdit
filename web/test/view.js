// Tests of the lcat window, run by test.sh with the files in web/test/files.
(async () => {
  const post = m => webkit.messageHandlers.m.postMessage(m), wait = ms => new Promise(r => setTimeout(r, ms));
  let failed = 0;
  const is = (what, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; post({ log: (ok ? "ok    lcat: " : "FAIL  lcat: ") + what + (ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }); };
  onerror = (m, f, l) => { failed++; post({ log: "FAIL  error in the page: " + m + " " + l }); };
  onunhandledrejection = e => { failed++; post({ log: "FAIL  " + e.reason }); post({ end: failed }); };
  const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
  const asked = [], real = window.fetch; window.fetch = (u, o) => { asked.push(String(u).split("/").pop()); return real(u, o); };
  const key = (code, o = {}) => (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: code, code, bubbles: true, cancelable: true, ...o }));
  const outline = () => all("#outline .mark").map(b => ">".repeat(b.style.getPropertyValue("--deep")) + b.textContent);
  const next = async () => { key("ArrowRight"); await wait(250); return $("#bar h1").textContent; };
  await wait(700);

  is("shows Markdown as a page", [$("#bar h1").textContent, !!$(".md table"), !!$(".md math"), $(".cm-editor")], ["a.md", true, true, null]);
  is("colours code blocks", all(".md pre span").length > 5 && $(".md pre").textContent.includes("total += n"));
  is("scripts in the file do not run", [window.bad === undefined, !!$(".md script")], [true, false]);
  is("outline of headings", outline(), ["여행 계획", ">준비물", ">코드", ">>메모"]);
  all("#outline .mark")[1].click(); await wait(150); is("a click in the outline goes there", [$(".md").scrollTop > 0, $("#outline .mark[aria-current]").textContent], [true, "준비물"]);
  $(".md").scrollTop = 0; key("Space"); is("space scrolls", $(".md").scrollTop > 300);
  key("KeyM"); await wait(250); is("M shows the text", !!$(".cm-editor") && $(".cm-content").innerText.startsWith("# 여행 계획"));
  $(".cm-content").focus(); document.execCommand("insertText", false, "XX"); await wait(80); is("nothing can be typed", $(".cm-content").innerText.includes("XX"), false);
  key("KeyM"); await wait(250); LE.run("find"); await wait(250); is("search opens in the text", !!$(".cm-search input")); $(".cm-search input").focus(); key("KeyQ"); is("Q in the search field does not close the window", asked.includes("quit"), false);
  is("the text has the outline too", outline(), ["여행 계획", ">준비물", ">코드", ">>메모"]);
  key("Escape", { keyCode: 27 }); await wait(150); is("Escape closes only the search", [!!$(".cm-search"), asked.includes("quit")], [false, false]);
  is("Go", [await next(), outline()], ["b.go", ["point", "list", "shape", "move", "main"]]);
  is("Python", [await next(), outline()], ["c.py", ["Cart", ">add", "total"]]);
  is("TypeScript", [await next(), outline()], ["d.ts", ["User", "Id", "Shop", ">open", "buy", "Kind"]]);
  is("C", [await next(), outline()], ["e.c", ["point", "find", "main"]]);
  is("Rust", [await next(), outline()], ["f.rs", ["Car", "Car", ">drive", "main"]]);
  is("Java", [await next(), outline()], ["g.java", ["Main", ">run", ">main"]]);
  is("JSON", [await next(), outline()], ["h.json", ["name", "list", "last"]]);
  await next(); is("a missing file is said", $("#sheet").innerText, "파일이 없습니다.");
  is("goes round", await next(), "a.md");
  key("KeyE"); key("Escape"); await wait(100); is("E and Escape", asked.slice(-2), ["edit", "quit"]);
  is("asks for nothing that writes", asked.filter(a => !["render", "edit", "quit"].includes(a)), []);
  post({ end: failed });
})();
