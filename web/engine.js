// The worker of the web version. build-web.sh puts wasm_exec.js of Go before this.
const go = new Go();
const ready = (async () => {
  const r = await fetch("engine.wasm");
  if (!r.ok) throw new Error("engine.wasm: " + r.status);
  const { instance } = await WebAssembly.instantiate(await r.arrayBuffer(), go.importObject);
  go.run(instance);
})();
onmessage = async ({ data: { id, args } }) => {
  try { await ready; postMessage({ id, value: JSON.parse(engine(...args)) }); }
  catch (e) { postMessage({ id, error: String(e.message || e) }); }
};
