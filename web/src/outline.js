// Finds what a file is made of, for the outline of lcat: headings, functions, types, keys.
const PART = /^(?:Ambient)?(Function|Class|Method|Constructor|Interface|Enum|Struct|Trait|Impl|Mod|Type|TypeAlias|Record|Union|Namespace|AnnotationType)(Declaration|Definition|Decl|Item|Specifier|Spec)$/;
const NAME = /^(VariableDefinition|TypeDefinition|PropertyDefinition|PrivatePropertyDefinition|DefName|VariableName|FieldName|TypeName|Definition|BoundIdentifier|TypeIdentifier|Name|FieldIdentifier|Identifier|ScopedIdentifier|QualifiedIdentifier|DestructorName|OperatorName)$/;
const INNER = /^(FunctionDeclarator|PointerDeclarator|ReferenceDeclarator)$/; // C and C++ keep the name in here
const CODE = /^(?:Ambient)?(Function|Method|Constructor)/; // what is inside is not listed
const VALUE = /^(ArrowFunction|FunctionExpression|ClassExpression)$/;

const children = node => { const out = []; for (let c = node.firstChild; c; c = c.nextSibling) out.push(c); return out; };
function nameOf(node) {
  const all = children(node), inner = all.find(c => INNER.test(c.name));
  return inner ? nameOf(inner) : all.find(c => c.name === "Definition") || all.find(c => NAME.test(c.name)); // Java puts the type before the Definition
}
const declares = node => children(node).some(c => c.name === "FunctionDeclarator" || INNER.test(c.name) && declares(c));

// Languages without a full parser: the first group that matched is the name.
const id = String.raw`[\p{L}_$][\p{L}\p{N}_$]*`;
const SQL = String.raw`"[^"]*"|\[[^\]]*\]|${"`[^`]*`"}|[^\s(.;"]+`;
const LINES = {
  shell: String.raw`^\s*(?:function\s+([\w:-]+)|([\w:-]+)\s*\(\s*\))`,
  ruby: String.raw`^\s*(?:def|class|module)\s+([\w.:]+[?!=]?)`,
  swift: String.raw`^\s*(?:(?:@\w+(?:\([^)]*\))?|public|private|fileprivate|internal|open|package|static|final|override|mutating|nonmutating|nonisolated|distributed|indirect|class)\s+)*(?:func|class|struct|enum|protocol|extension|actor)\s+(?!(?:var|let|func)\s)(${id}(?:\.${id})*)`,
  kotlin: String.raw`^\s*(?:(?:@\w+(?:\([^)]*\))?|public|private|protected|internal|open|abstract|override|suspend|inline|value|inner|data|sealed|enum|annotation|operator|infix|tailrec|external|expect|actual|companion)\s+)*(?:fun\s+interface|fun(?:\s+<[^>]*>)?|class|interface|object)\s+((?:${id}(?:<[^>(]*>)?\??\.)*(?:${id}|${"`[^`]+`"}))`,
  csharp: String.raw`^\s*(?:(?:public|private|protected|internal|file|static|abstract|sealed|partial|readonly|ref|unsafe|new)\s+)*(?:namespace|class|interface|struct|enum|record(?:\s+(?:struct|class))?)\s+([\w.]+)`,
  lua: String.raw`^\s*(?:local\s+)?function\s+([\w.:]+)`,
  toml: String.raw`^\s*\[\[?\s*((?:[\w-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[\w-]+|"[^"]*"|'[^']*'))*)\s*\]\]?\s*(?:#.*)?$`,
  sql: String.raw`^\s*create\s+(?:or\s+replace\s+)?(?:temp(?:orary)?\s+)?(?:unique\s+)?(?:materialized\s+)?(?:table|view|function|procedure|trigger|index|type|schema)\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(?!on\s)((?:${SQL})(?:\.(?:${SQL}))*)`,
};

// JSON with comments has no parser here, so this reads only strings, comments and brackets.
function keysOf(text, add) {
  const token = /\/\/[^\n]*|\/\*[^]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|[{}[\]:,]|[^\s{}[\]:,"'/]+|\//g;
  let depth = 0, key = null;
  for (let m; (m = token.exec(text));) {
    const t = m[0];
    if (t.startsWith("//") || t.startsWith("/*")) continue;
    if (t === ":" && depth === 1 && key) add(key[0].replace(/^["']|["']$/g, "").slice(0, 200), key.index, 0);
    if (t === "{" || t === "[") depth++; else if (t === "}" || t === "]") depth--;
    key = /^[{}[\]:,]$/.test(t) ? null : m;
  }
}

export function outline(state, lang, tree) { // [{ name, from, deep }]
  const out = [], text = (from, to) => state.sliceDoc(from, Math.min(to, from + 200)).replace(/\s+/g, " ").trim();
  const add = (name, from, deep) => { if (name) out.push({ name, from, deep }); };
  const headingAt = from => { // only the start of the line, which may be very long
    const line = state.doc.lineAt(from), t = state.sliceDoc(from, Math.min(line.to, from + 200)).replace(/^#+/, "").trim();
    return t.replace(/(^|\s)#+$/, "").trim();
  };
  if (LINES[lang.id]) {
    const line = new RegExp(LINES[lang.id], "iu");
    let at = 0;
    for (const it = state.doc.iterLines(); !it.next().done; at += it.value.length + 1) {
      const m = it.value.length < 1000 && line.exec(it.value);
      if (m) add(m.slice(1).find(Boolean), at, /^\s/.test(it.value) ? 1 : 0);
    }
    return out;
  }
  if (lang.id === "json") {
    for (let p = tree.topNode.firstChild?.firstChild; p; p = p.nextSibling) {
      const n = p.name === "Property" && p.getChild("PropertyName");
      if (n) add(text(n.from + 1, n.to - 1), p.from, 0);
    }
    return out;
  }
  if (lang.id === "jsonc") { keysOf(state.doc.toString(), add); return out; }
  if (lang.id === "markdown" || lang.id === "notebook") {
    tree.iterate({ enter: n => { const m = /^(?:ATX|Setext)Heading([1-3])$/.exec(n.name); if (m) add(headingAt(n.from), n.from, m[1] - 1); } });
    const least = out.reduce((a, m) => Math.min(a, m.deep), 9);
    out.forEach(m => { m.deep -= least; });
    return out;
  }
  let deep = 0;
  const lost = []; // the parser does not know "export default interface"
  if (/^t/.test(lang.id)) {
    let at = 0;
    for (const it = state.doc.iterLines(); !it.next().done; at += it.value.length + 1) {
      const m = it.value.startsWith("export default interface") && /^export default interface\s+([\w$]+)/.exec(it.value);
      if (m) lost.push({ name: m[1], from: at, deep: 0 });
    }
  }
  const upToBlock = n => { const b = n.node.getChild("Block") || n.node.getChild("DeclarationList") || n.node.getChild("KeyframeList"); return text(n.from, b ? b.from : n.to); };
  const isPart = n => lang.id === "vue" && n.name === "Element" && n.node.parent?.name === "Document"; // <template>, <script>, <style>
  const opens = n => isPart(n) || (lang.id === "css" ? /Statement$|^AtRule$/.test(n.name) && n.node.getChild("Block") : PART.test(n.name) && !CODE.test(n.name)
    && n.name !== "TypeDecl" // Go: the names are inside
    && !(/Specifier$/.test(n.name) && !n.node.getChild("FieldDeclarationList") && !n.node.getChild("EnumeratorList"))); // C: only a use of the type
  tree.iterate({
    enter: n => {
      if (lang.id === "yaml") { if (n.name === "Pair") { const k = n.node.getChild("Key"); if (k) add(text(k.from, k.to), n.from, 0); return false; } return; }
      if (lang.id === "css") { if (n.name === "RuleSet" || n.name === "KeyframesStatement") { add(upToBlock(n), n.from, deep); return false; } if (opens(n)) { add(upToBlock(n), n.from, deep); deep++; } return; }
      if (isPart(n)) { const tag = n.node.firstChild; add(text(tag.from, tag.to), n.from, 0); }
      if (n.name === "VariableDeclaration" || n.name === "PropertyDeclaration") { // const f = () => {}
        let name = null, any = false;
        for (const c of children(n.node)) {
          if (/^(Variable|Property|PrivateProperty)Definition$/.test(c.name)) name = c;
          else if (name && VALUE.test(c.name)) { add(text(name.from, name.to), name.from, deep); any = true; name = null; }
          else if (c.name === ",") name = null;
        }
        return any ? false : undefined;
      }
      if (n.name === "ImplItem") add(upToBlock(n), n.from, deep); // Rust: impl Drive for Car
      else if (PART.test(n.name) && (CODE.test(n.name) || opens(n)) || /^(Field)?Declaration$/.test(n.name) && declares(n.node)) { const m = nameOf(n.node); if (m) add(text(m.from, m.to), n.from, deep); }
      if (opens(n)) deep++; else if (CODE.test(n.name) && PART.test(n.name)) return false;
    },
    leave: n => { if (lang.id !== "yaml" && opens(n)) deep--; },
  });
  return lost.length ? [...out, ...lost].sort((a, b) => a.from - b.from) : out;
}
