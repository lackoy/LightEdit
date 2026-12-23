// The worker of the web version. build-web.sh puts wasm_exec.js of Go before this.
const go = new Go();
let stopped = false;
const ready = (async () => {
  const r = await fetch("engine.wasm");
  if (!r.ok) throw new Error("engine.wasm: " + r.status);
  const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), go.importObject);
  go.run(instance).then(() => { stopped = true; });
  postMessage({ ready: true }); // the time limit of web.js starts here, not with the download
})();
onmessage = async ({ data: { id, args } }) => {
  try { await ready; } catch (e) { stopped = true; }
  // web.js starts a new worker after "fatal", for example when the network is back.
  if (stopped) { postMessage({ id, error: "The checker could not start", fatal: true }); return; }
  try { postMessage({ id, value: JSON.parse(engine(...args)) }); }
  catch (e) { postMessage({ id, error: String(e.message || e), fatal: stopped }); }
};
