// Tests of the web version, run by test.sh: at / as in Safari, at /pick as in Chrome.
(async () => {
  const post = m => webkit.messageHandlers.m.postMessage(m), wait = ms => new Promise(r => setTimeout(r, ms));
  let failed = 0;
  const is = (what, got, want = true) => { const ok = JSON.stringify(got) === JSON.stringify(want); if (!ok) failed++; post({ log: (ok ? "ok    web: " : "FAIL  web: ") + what + (ok ? "" : `: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`) }); };
  onerror = (m, f, l) => { failed++; post({ log: "FAIL  web: error in the page: " + m + " " + l }); };
  onunhandledrejection = e => { failed++; post({ log: "FAIL  web: " + e.reason + " " + e.reason?.stack }); post({ end: failed }); };
  addEventListener("securitypolicyviolation", e => { if (!e.blockedURI.includes("evil") && e.blockedURI !== "inline") { failed++; post({ log: "FAIL  web: CSP " + e.violatedDirective + " " + e.blockedURI }); } });
  const $ = s => document.querySelector(s), all = s => [...document.querySelectorAll(s)];
  const until = async f => { for (let i = 0; i < 400 && !f(); i++) await wait(20); await wait(80); };
  const tab = () => { const t = $(".tab.on"); return t.firstChild.textContent + (t.classList.contains("dirty") ? "*" : ""); };
  const text = () => all(".pane.lit .cm-line").map(l => l.innerText.replace(/\n/g, "")).join("\n");
  const type = async t => { $(".pane.lit .cm-content").focus(); document.execCommand("insertText", false, t); await wait(150); };
  const answer = async label => { await until(() => $("dialog")); const b = all("dialog button").find(b => b.textContent === label); if (!b) throw new Error(`no button ${label} in: ${$("dialog")?.innerText}`); b.click(); await wait(150); };
  const press = (key, o = {}) => document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true, ...o }));
  const node = name => all(".node").find(b => b.title === name);
  await until(() => window.LE && $(".tab"));

  if (sessionStorage.again) {
    await until(() => all(".tab").length > 1);
    is("unsaved text survives a reload", [text(), tab().endsWith("*")], ["keep me", true]);
    localStorage.again = failed + Number(sessionStorage.again); sessionStorage.removeItem("again");
    location.href = "/pick?closed"; return; // like opening a closed tab again
  }
  if (location.search === "?closed") {
    is("a closed tab leaves no text behind", [all(".tab").length, tab(), Object.keys(sessionStorage).length], [1, "Untitled", 0]);
    failed += Number(localStorage.again); localStorage.clear();
    post({ end: failed }); return;
  }
  is("starts empty", tab(), "Untitled");
  $("#theme").value = "dark"; $("#theme").dispatchEvent(new Event("change")); await wait(60);
  const dark = getComputedStyle(document.body).backgroundColor;
  $("#theme").value = "light"; $("#theme").dispatchEvent(new Event("change")); await wait(60);
  is("dark and white mode", [dark, getComputedStyle(document.body).backgroundColor], ["rgb(17, 17, 17)", "rgb(228, 228, 228)"]);
  LE.run("preview");
  if (window.picks) {
    await type("\n"); await until(() => $("#notice").textContent.startsWith("No preview"));
    is("a failed start is told", $("#notice").textContent, "No preview: The checker could not start"); // and the next try works
  }
  await type("# Hello\n\n<script>window.evil = 1</script>\n\n$x^2$ [a](javascript:alert(1))\n\n![p](p.png)\n");
  await until(() => $(".md h1"));
  is("Go renders the preview", [$(".md h1").textContent, $(".md h1").id], ["Hello", "md-hello"]);
  is("math", !!$(".md math"));
  is("HTML in a document does nothing", [!!$(".md script"), window.evil, $(".md a").getAttribute("href")], [false, undefined, ""]);
  const inline = document.createElement("script"); inline.textContent = "window.evil = 2"; document.body.append(inline);
  is("the CSP stops inline script", window.evil === undefined);
  is("the CSP stops other servers", await fetch("https://evil.example/").then(() => "sent", () => "blocked"), "blocked");
  await type("![](https://a.example/1.png) ![](https://b.example/2.png)\n"); await until(() => $(".md .remote"));
  is("other servers are named", $(".md .remote").textContent, "Load 2 images from a.example, b.example");
  LE.run("preview");

  if (!window.picks) { // files come in as copies and go out as downloads
    const out = [], blobs = [], make = URL.createObjectURL; URL.createObjectURL = b => { blobs.push(b); return make(b); }; HTMLAnchorElement.prototype.click = function () { out.push([this.download, this.href]); };
    press("s"); await until(() => $("dialog input"));
    is("a name is asked for", $("dialog input").value, "Untitled.md");
    $("dialog input").value = "note.md"; await answer("Download"); await until(() => tab() === "note.md");
    is("saved as a download", [tab(), out[0][0]], ["note.md", "note.md"]);
    const data = new DataTransfer(); data.items.add(new File(["package main\r\n\r\nfunc main( {\r\n"], "a.go"));
    document.body.dispatchEvent(new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }));
    await until(() => tab() === "a.go");
    is("a dropped file opens", [tab(), text().split("\n")[0]], ["a.go", "package main"]);
    await until(() => /error/.test($("#problems").textContent));
    is("Go checks Go", /^\D*\d+ .*error/.test($("#problems").textContent));
    await type("//x\n"); press("ㄴ", { code: "KeyS" }); await until(() => out.length > 1);
    is("a Korean keyboard saves too", [out[1][0], tab()], ["a.go", "a.go"]);
    is("a download keeps line endings", await blobs[1].text(), "//x\r\npackage main\r\n\r\nfunc main( {\r\n");
    LE.opened([{ err: "x: broken" }]); await answer("OK");
    post({ end: failed }); return;
  }

  // As in Chrome. The folder is made in the private file system.
  const disk = await navigator.storage.getDirectory();
  for await (const k of disk.keys()) await disk.removeEntry(k, { recursive: true });
  const put = async (dir, name, s) => { const h = await dir.getFileHandle(name, { create: true }), w = await h.createWritable(); await w.write(s); await w.close(); return h; };
  const get = async h => (await h.getFile()).text();
  const dir = await disk.getDirectoryHandle("Notes", { create: true }), sub = await dir.getDirectoryHandle("sub", { create: true });
  const a = await put(dir, "a.md", "\ufeff# A\r\n\r\n![](pic.png) ![](../../out.png) ![](v.svg)\r\n"), b = await put(sub, "b.json", '{"a": }');
  await put(dir, "pic.png", new Uint8Array([1, 2, 3]));
  await put(dir, "v.svg", '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="20"><script>1</script><rect width="40" height="20"/></svg>');
  await put(dir, "n.ipynb", JSON.stringify({ cells: [{ cell_type: "code", source: "def f(): pass", outputs: [{ output_type: "display_data", data: { "image/png": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } }] }] }));
  await put(dir, "bin.dat", new Uint8Array([0, 255, 3]));
  picks.push(dir); $("#open").click(); await answer("Open Folder"); await until(() => node("a.md"));
  is("the folder is shown", all(".node").map(n => n.title), ["sub", "a.md", "bin.dat", "n.ipynb", "pic.png", "v.svg"]);
  node("a.md").click(); await until(() => tab() === "a.md");
  LE.run("preview"); await until(() => $(".md img"));
  is("pictures of the folder, none from outside", all(".md img").map(i => (i.getAttribute("src") || "").split(":")[0]), ["blob", "", "blob"]);
  const svg = all(".md img")[2]; await until(() => svg.complete);
  is("an SVG becomes a plain picture", [svg.width, svg.naturalWidth], [40, 80]);
  LE.run("preview");
  await type("X"); press("s"); await until(() => tab() === "a.md");
  is("saving keeps BOM and line endings", [...new Uint8Array(await (await a.getFile()).arrayBuffer())].slice(0, 9), [239, 187, 191, 88, 35, 32, 65, 13, 10]);
  await type("auto"); await wait(1500);
  is("a file saves itself", [(await get(a)).includes("autoX") || (await get(a)).includes("Xauto"), tab()], [true, "a.md"]);
  await wait(1100); await put(dir, "a.md", "elsewhere"); await type("Q"); await wait(1500);
  is("but not over a change from elsewhere", [await get(a), tab(), $("#notice").textContent.includes("changed somewhere else")], ["elsewhere", "a.md*", true]);
  press("s"); await answer("Overwrite"); await until(() => tab() === "a.md");
  await wait(1100); await put(dir, "a.md", "other"); await type("Y"); press("s"); await answer("Cancel");
  is("a change from elsewhere is not overwritten", [await get(a), tab()], ["other", "a.md*"]);
  press("s"); await answer("Overwrite"); await until(() => tab() === "a.md");
  is("unless the user says so", (await get(a)).includes("Y"));
  node("n.ipynb").click(); await until(() => $(".cell .out img")); await until(() => $(".cell .out img").complete);
  is("a notebook shows its page", [tab(), $(".cell .out img").naturalWidth > 0, all(".cell code span").length > 0], ["n.ipynb", true, true]);
  await until(() => $(".pane.lit .cm-content")); $(".pane.lit .cm-content").focus(); await type("# Top\n\n"); await until(() => tab() === "n.ipynb*"); press("s"); await until(() => tab() === "n.ipynb");
  { const c = JSON.parse(await get(await dir.getFileHandle("n.ipynb"))).cells; is("and stays a notebook when it is edited", [c.length, c[0].cell_type, c[1].source, c[1].outputs.length], [2, "markdown", "def f(): pass", 1]); }
  LE.run("preview"); LE.run("close"); await until(() => tab() === "a.md");
  await dir.removeEntry("a.md"); await type("Z"); press("s"); await answer("Create Again"); await until(() => tab() === "a.md");
  is("a file that is gone is made again", (await get(await dir.getFileHandle("a.md"))).includes("Z"));
  const again = await dir.getFileHandle("a.md");
  perm = "prompt"; window.onask = async () => "denied"; await type("N"); press("s"); await until(() => $("dialog"));
  is("without permission nothing is saved", [$("dialog p").textContent, tab()], ["a.md: the browser did not allow this.", "a.md*"]); await answer("OK");
  perm = "prompt"; window.onask = async () => { await wait(1100); await put(dir, "a.md", "meanwhile"); return "granted"; };
  press("s"); await answer("Cancel"); is("a change during the question is not overwritten", [await get(again), tab()], ["meanwhile", "a.md*"]);
  press("s"); await answer("Overwrite"); await until(() => tab() === "a.md");
  node("sub").click(); await until(() => node("b.json")); node("b.json").click(); await until(() => tab() === "b.json");
  await until(() => /error/.test($("#problems").textContent)); is("Go checks JSON", /1 /.test($("#problems").textContent));
  node("bin.dat").click(); await until(() => $("dialog")); is("no binary files", $("dialog p").textContent, "bin.dat: not a UTF-8 text file."); await answer("OK");
  picks.push(b); $("#open").click(); await answer("Open Files"); await wait(400);
  is("the same file opens once", all(".tab").filter(t => t.firstChild.textContent === "b.json").length, 1);
  node("a.md").dispatchEvent(new MouseEvent("contextmenu", { clientX: 50, clientY: 100, bubbles: true, cancelable: true }));
  is("no rename and no Trash", all("#menu button").map(b => b.textContent), ["New File", "New Folder"]);
  all("#menu button")[0].click(); await until(() => $(".naming input"));
  const enter = () => $(".naming input").dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  $(".naming input").value = "A.MD"; enter(); await wait(300); is("a taken name is refused", $("#notice").textContent, "A.MD: this name is already taken.");
  $(".naming input").value = "new.md"; enter(); await until(() => tab() === "new.md"); is("a new file", [tab(), !!node("new.md")], ["new.md", true]);
  LE.run("new"); await type("draft text"); const c = await put(disk, "saved.md", "");
  press("s"); await wait(300); is("a cancelled save changes nothing", tab().endsWith("*"));
  picks.push(c); press("S", { shiftKey: true }); await until(() => tab() === "saved.md"); is("save as", [await get(c), suggested.endsWith(".md")], ["draft text", true]);
  press("p"); await until(() => all(".row").some(r => r.textContent.includes("pic.png"))); is("the finder searches the folder", true); press("Escape", { metaKey: false }); LE.run("findFile");
  LE.run("new"); await type("keep me"); await wait(50); sessionStorage["draft:0:1"] = "{broken";
  sessionStorage.again = failed; location.reload(); // this script runs again in the new page
})();
