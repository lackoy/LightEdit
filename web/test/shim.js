// Lets notebook.js run in node: the bundle also holds code that looks at the page.
const any = () => new Proxy(function () {}, { get: (t, k) => k === Symbol.toPrimitive ? () => "" : k === "style" ? {} : k === "length" ? 0 : any(), apply: any, set: () => true });
globalThis.window = globalThis; globalThis.location = { search: "" }; globalThis.document = any();
