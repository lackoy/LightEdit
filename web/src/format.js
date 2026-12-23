// Puts code in order: one statement on a line, indented by its depth. Go and JSON are done
// by the Go side, HTML and Vue by js-beautify, and the rest here.
// Only white space may change. sameCode() compares the syntax trees of before and after,
// so a mistake in any of these leaves the text as it was.
import html_beautify from "js-beautify/js/src/html/index.js";
import { jsxLanguage, tsxLanguage, typescriptLanguage } from "@codemirror/lang-javascript";
import { cssLanguage } from "@codemirror/lang-css";
import { EditorState } from "@codemirror/state";
import { byId } from "./langs.js";
import { call } from "./look.js";
import { stepOf } from "./indent.js";
import { cellsOf, plainPython } from "./notebook.js";

const MAX = 1e6; // characters
const WEB = ["html", "vue"];
const OWN = ["javascript", "typescript", "tsx", "jsonc", "css", "c", "cpp", "java", "rust", "php", "python", "xml"];
const TWO = ["javascript", "typescript", "tsx", "jsonc", "css", "html", "vue", "xml"]; // spaces for a step, when the file does not say
export const canFormat = lang => lang.id === "go" || lang.id === "json" || lang.id === "notebook" || lang.id === "source" || WEB.includes(lang.id) || OWN.includes(lang.id);

// Gives the new text. Throws an Error with a message for the user when it cannot be done.
export async function format(lang, state, kernel = "python") {
  const src = state.doc.toString();
  if (lang.id === "notebook") return formatCells(src, kernel);
  if (!canFormat(lang)) throw new Error(`${lang.name} cannot be formatted`);
  if (src.length > (WEB.includes(lang.id) || OWN.includes(lang.id) ? MAX : 1e7)) throw new Error("This file is too large to format");
  if (!src.trim()) return src;
  let out;
  if (!WEB.includes(lang.id) && !OWN.includes(lang.id)) {
    const r = await call("format", { lang: lang.go || lang.id, text: src });
    out = r.text;
    if (!out) throw new Error(r.why || BROKEN);
    if (lang.id === "go") return out; // gofmt also sorts imports and drops needless semicolons
  } else out = arrange(lang, src, state);
  return out;
}
const BROKEN = "Fix the syntax errors first, then format";
function arrange(lang, src, state) {
  let out;
  const made = lang.make(), parser = lang.id === "jsonc" ? jsxLanguage.parser : (made.language || made).parser;
  const text = lang.id === "jsonc" ? `(${src}\n)` : src, tree = parser.parse(text); // on its own, { starts a block
  if (hasError(tree)) throw new Error(BROKEN);
  weigh(tree);
  const two = TWO.includes(lang.id);
  const step = src.includes("\n") && /^[ \t]+\S/m.test(src) ? two && /^ {2}\S/m.test(src) ? 2 : stepOf(state) : two ? 2 : 4;
  const unit = /^\t/m.test(src) ? "\t" : " ".repeat(step);
  const pass = (text, tree) => lang.id === "vue" ? parts(text, tree, unit) : lang.id === "html" ? page(text, tree, unit) : layout(lang.id, text, tree, unit);
  out = pass(text, tree);
  let now = parser.parse(out);
  // The second time some things fit differently. Then that is the result, so that formatting again changes nothing.
  for (let i = 0; i < 3 && out.length < 200000 && !hasError(now); i++) {
    const more = pass(out, now);
    if (more === out) break;
    out = more; now = parser.parse(out);
  }
  if (!sameCode(lang.id, text, tree, out, now)) throw new Error("This file cannot be formatted safely, so nothing was changed");
  if (lang.id === "jsonc") out = out.replace(/^\(\s*/, "").replace(/\s*\)$/, src.endsWith("\n") ? "\n" : "");
  return out;
}
// ";" at the end of a cell hides what it shows, so it stays.
function quiet(src, made) {
  const m = /;[ \t]*(#[^'"\n]*)?$/.exec(src.trimEnd());
  if (!m) return made;
  const end = made.trimEnd(), note = m[1]?.trimEnd() || "", code = end.endsWith(note) ? end.slice(0, end.length - note.length).trimEnd() : "";
  return !code || code.endsWith(";") ? made : code + ";" + end.slice(code.length) + made.slice(end.length);
}
// The Python cells of a notebook. One with an error or a command of Jupyter in it stays as it is.
async function formatCells(src, kernel) {
  if (kernel !== "python") throw new Error("Only Python cells can be formatted");
  if (src.length > 1e7) throw new Error("This file is too large to format");
  const python = byId("python"), { cells, open } = cellsOf(src, kernel);
  if (open >= 0) throw new Error("A code block has no closing ```");
  let out = "", at = 0, left = 0, done = 0;
  for (const c of cells) {
    if (c.type !== "code" || !c.source.trim()) continue;
    await new Promise(r => setTimeout(r));
    let made;
    try {
      if (c.source.length > MAX || plainPython(c.source) !== c.source) throw new Error(BROKEN);
      made = arrange(python, c.source, EditorState.create({ doc: c.source }));
    } catch { left++; continue; }
    out += src.slice(at, c.from) + quiet(c.source, made); at = c.to; done++;
  }
  if (left && !done) throw new Error(BROKEN);
  return out + src.slice(at);
}

// How much work the tree is: most steps below walk up from each token, and every line is
// indented by its depth.
function weigh(tree) {
  let deep = 0, sum = 0;
  const c = tree.cursor();
  for (;;) {
    if ((sum += deep) > 3e7) throw new Error("This code is nested too deeply to format");
    if (c.firstChild()) { deep++; continue; }
    while (!c.nextSibling()) { if (!c.parent()) return; deep--; }
  }
}

// Elements in which white space means something. Their insides are taken out, and put back after.
const KEEP = /^(pre|textarea|listing|xmp|plaintext|markdown|mermaid|m?py-.*|.*-md|md-.*)$/i;
const exact = (src, n) => {
  const tag = n.name === "Element" && n.firstChild, name = tag && tag.getChild("TagName");
  if (!name) return false;
  return KEEP.test(src.slice(name.from, name.to)) || /class\s*=\s*["']?[^"'>]*\bmermaid\b|white-space(-collapse)?\s*:\s*(pre|break-spaces|preserve)/i.test(src.slice(tag.from, tag.to));
};
const INLINE = [...html_beautify.defaultOptions().inline, "tspan", "textPath", "picture", "nobr"];
function page(src, tree, unit, from = 0, to = src.length) {
  const kept = [], mark = "LE" + Math.random().toString(36).slice(2) + "x";
  let text = "", at = from;
  tree.iterate({ from, to, enter(n) {
    if (n.from < from || !exact(src, n.node)) return;
    const a = n.node.firstChild, z = n.node.lastChild;
    if (z.name !== "CloseTag" || z.from <= a.to) return false;
    text += src.slice(at, a.to) + mark + kept.length + "x";
    kept.push(src.slice(a.to, z.from)); at = z.from;
    return false;
  } });
  text += src.slice(at, to);
  return html_beautify(text, {
    indent_size: unit === "\t" ? 1 : unit.length, indent_char: unit[0], indent_with_tabs: unit === "\t",
    end_with_newline: text.endsWith("\n"), max_preserve_newlines: 2, wrap_line_length: 0,
    indent_inner_html: false, extra_liners: [], wrap_attributes: "preserve", inline: INLINE,
  }, text => part("javascript", [jsxLanguage, typescriptLanguage, tsxLanguage], text, unit), text => part("css", [cssLanguage], text, unit))
    .replace(new RegExp(mark + "(\\d+)x", "g"), (_, i) => kept[i]);
}
// A Vue file: only what is HTML, JavaScript or CSS. Pug, YAML, Markdown and Sass need their white space.
function parts(src, tree, unit) {
  let out = "", at = 0;
  for (let n = tree.topNode.firstChild; n; n = n.nextSibling) {
    if (n.name !== "Element" || !n.firstChild) continue;
    const tag = src.slice(n.firstChild.from, n.firstChild.to), name = /^<([\w-]+)/.exec(tag)?.[1].toLowerCase(), lang = /\slang\s*=\s*["']?([\w-]+)/.exec(tag)?.[1];
    const ours = name === "template" && (!lang || lang === "html") || name === "script" && (!lang || /^[jt]sx?$/.test(lang)) || name === "style" && (!lang || lang === "css");
    const gap = src.slice(at, n.from);
    out += gap || !out ? gap : "\n";
    out += ours ? page(src, tree, unit, n.from, n.to) : src.slice(n.from, n.to);
    at = n.to;
  }
  return out + src.slice(at);
}
function part(id, languages, text, unit) { // a script or style in a page
  for (const { parser } of languages) {
    const tree = parser.parse(text);
    if (!hasError(tree)) return layout(id, text, tree, unit, /^[ \t]*/.exec(text)[0].length);
  }
  return text;
}

function hasError(tree) {
  let bad = false;
  tree.iterate({ enter(n) { if (n.type.isError) bad = true; return !bad; } });
  return bad;
}

// ---------- is it still the same code? ----------
const LOOSE = /Comment|^Text$|^AttributeValue$|^ProcessingInst/; // white space in these may move
function shape(id, src, tree) {
  const out = [];
  let at = 0;
  const gap = to => { const s = src.slice(at, to).replace(/\s+/g, ""); if (s && !(id === "python" && s === ";")) out.push(s); at = Math.max(at, to); };
  tree.iterate({
    enter(n) {
      gap(n.from);
      if (n.to > n.from && !src.slice(n.from, n.to).trim()) return false; // only white space
      if (n.name === "StatementGroup" || id === "python" && n.name === ";") { if (n.name === ";") at = n.to; return; }
      if ((id === "html" || id === "vue") && exact(src, n.node)) { out.push(src.slice(n.from, n.to)); at = n.to; return false; }
      const leaf = !n.node.firstChild, text = leaf ? src.slice(n.from, n.to) : "";
      if (leaf && n.name === "JSXText") out.push(text.replace(/\s*\n\s*/g, "\n")); // JSX drops these
      else if (n.name === "PreprocArg") out.push(src.slice(n.from, n.to).trimEnd());
      else if (leaf && LOOSE.test(n.name)) { const s = text.replace(/\s+/g, ""); if (s) out.push(n.name + " " + s); }
      else out.push(leaf ? n.name + " " + text : n.name + "(");
      if (leaf) at = n.to;
    },
    leave(n) { if (n.name !== "StatementGroup" && n.node.firstChild) { gap(n.to); out.push(")"); } },
  });
  gap(src.length);
  return out;
}
function sameCode(id, a, treeA, b, treeB) {
  const bare = s => s.replace(id === "python" ? /[\s;]+/g : /\s+/g, "");
  if (bare(a) !== bare(b)) return false;
  const x = shape(id, a, treeA), y = shape(id, b, treeB);
  return x.length === y.length && x.every((s, i) => s === y[i]);
}

// ---------- JavaScript, TypeScript, CSS, C, C++, Java, Rust, PHP, Python and XML ----------
const BLOCK = /^(CompoundStatement|FieldDeclarationList|DeclarationList|Block|ClassBody|SwitchBody|InterfaceBody|ConstructorBody|EnumBody|SwitchBlock|AnnotationTypeBody|ModuleBody|MatchBlock|EnumVariantList|EnumeratorList|MatchBody|KeyframeList)$/;
const TOP = /^(Program|SourceFile|Template|Script|Document|StyleSheet)$/;
const LIST = /^(ObjectExpression|ObjectType|ObjectPattern|ArrayExpression|ImportGroup|ExportGroup)$/; // on one line while it is short
const ATOM = /^JSX(Element|SelfClosingTag|Fragment)|String|Comment|CharLiteral|Regex|Heredoc|TextBlock|^(Char|Text|OpenTag|CloseTag|SelfClosingTag|ProcessingInst|DoctypeDecl|Cdata)$/;
const OPERATOR = /^(?:[-+*\/%&|^<>=!.?]=?|<<=?|>>=?|>>>=?|&&|\|\||\?\?=?|===|!==|<=>|\*\*=?|\/\/=?|->|=>|@=?)$/;
const TAKES = /^(Binary|Assign|InitDeclarator|VariableDeclarator|LetDeclaration|CompoundAssign|Enumerator$|UpdateStatement|MatchArm|Lambda|Pair|FunctionItem|ConstItem|StaticItem|TypeItem|OptionalAssign|Conditional|Union|Intersection|TypeAlias)/;
const HEAD = /^(If|For|While|Foreach|Do|EnhancedFor|Switch|Try|With|Match)\w*(Statement|Expression)$/;

function layout(id, src, tree, unit, start = 0) { // start: how far in all of it is
  const python = id === "python", xml = id === "xml", toks = [];
  const xhtml = xml && /http:\/\/www\.w3\.org\/1999\/xhtml|^\s*<html/.test(src);
  const holds = n => { // text between tags must keep its spaces
    if (/xml:space/.test(src.slice(n.firstChild.from, n.firstChild.to)) || n.firstChild.getChild("TagName") && /^(\w+:)?text$/i.test(src.slice(n.firstChild.getChild("TagName").from, n.firstChild.getChild("TagName").to))) return true;
    if (xhtml) for (let c = n.firstChild.nextSibling; c; c = c.nextSibling) { // <b>a</b><i>b</i> would get a space between
      if (c.name === "Element" && c.prevSibling.to === c.from && c.prevSibling.name === "Element" && /^<(a|b|i|u|s|q|em|strong|span|code|sub|sup|small|big|img|abbr|kbd|var|cite|label|input|button)\b/.test(src.slice(c.from, c.from + 8))) return true;
    }
    for (let c = n.firstChild; c; c = c.nextSibling) if (/Text|Entity|Reference|Cdata/.test(c.name) && src.slice(c.from, c.to).trim()) return true;
    return false;
  };
  const push = (from, to, node, name) => toks.push({ from, to, node, name, text: src.slice(from, to) });
  const plain = (from, to, node) => {
    for (let i = from; i < to;) {
      const run = /^[-+*/%&|^<>=!?]+/.exec(src.slice(i, Math.min(to, i + 4))), n = run && OPERATOR.test(run[0]) ? run[0].length : 1;
      if (!/\s/.test(src[i])) push(i, i + n, node, src.slice(i, i + n));
      i += n;
    }
  };
  // Without recursion: a long chain of operators is as deep as it is long.
  const cur = tree.cursor(), open = [];
  let at = 0;
  for (let more = true; more;) {
    const node = cur.node;
    plain(at, node.from, node.parent || node);
    at = Math.max(at, node.from);
    const whole = ATOM.test(node.name) || xml && node.name === "Element" && holds(node);
    if (!whole && cur.firstChild()) { open.push(node); continue; }
    if (node.to > node.from && !(xml && node.name === "Text")) push(node.from, node.to, node.parent || node, node.name);
    at = Math.max(at, node.to);
    while (!(more = cur.nextSibling()) && cur.parent()) { const n = open.pop(); plain(at, n.to, n); at = Math.max(at, n.to); }
  }
  plain(at, src.length, tree.topNode);
  if (!toks.length) return src;

  const js = /script|tsx|jsonc/.test(id), roomy = new Map(), split = new Map();
  const block = n => {
    if (!js || !LIST.test(n.name)) return BLOCK.test(n.name);
    if (!roomy.has(n.from)) {
      const text = src.slice(n.from, n.to), bare = text.replace(/\s+/g, ""), max = n.name === "ArrayExpression" ? 85 : 60;
      roomy.set(n.from, /^.[ \t]*(\/\/.*)?\n/.test(text) || n.name === "ObjectType" && n.parent.name === "InterfaceDeclaration" || !text.includes("\n") && (bare.length > max || n.name === "ObjectExpression" && /(\)|=>)\{./.test(bare)) || id === "jsonc" && n.parent.name === "ParenthesizedExpression" && text.length > 2);
    }
    return roomy.get(n.from);
  };
  const tall = n => { if (!split.has(n.from)) split.set(n.from, src.slice(n.from, n.to).includes("\n")); return split.get(n.from); };
  const wide = unit === "\t" ? 1 : unit.length;
  const holder = n => TOP.test(n.name) || block(n) || n.name === "CaseStatement" || /^Preproc(If|Else|Elif)/.test(n.name) || python && /^(Body|StatementGroup)$/.test(n.name) || xml && n.name === "Element";
  const common = (a, b) => { let n = a.node; while (n.parent && !(n.from <= b.from && n.to >= b.to)) n = n.parent; return n; };
  const brace = t => /^[{}[\]]$/.test(t.text) && block(t.node);
  const remark = t => /Comment/.test(t.name);
  const macro = t => { for (let n = t.node; n; n = n.parent) if (/^Preproc/.test(n.name) && !/^Preproc(If|Else|Elif)/.test(n.name)) return true; return t.text[0] === "#" && id !== "php" && id !== "rust" && !python; };
  const afterColon = (n, t) => { for (const c of toks.slice(Math.max(0, t.i - 200), t.i)) if (c.text === ":" && c.node.from === n.from && c.node.name === n.name) return true; return false; };
  toks.forEach((t, i) => { t.i = i; });

  // Must a line end between a and b?
  function ends(a, b, n) {
    if (macro(a) || macro(b)) return false; // these have their own lines already
    if (b.text === "{" && a.text === ":" && brace(b) && /^(CaseStatement|SwitchBlock|SwitchBody)$/.test(n.name)) return false; // case 1: {
    if (brace(a) && /[{[]/.test(a.text)) return !/^[}\]]$/.test(b.text);
    if (brace(b) && /[}\]]/.test(b.text)) return true;
    if (b.text === "else" && !python && a.text !== "}") return true;
    if (python) {
      if (n.name === "StatementGroup") return true;
      return n.name === "Body" && a.text === ":" && a.node.name === "Body";
    }
    if (xml) return !(a.name === "OpenTag" && b.name === "CloseTag");
    if (!holder(n) || /^[;,)\]]$/.test(b.text) || b.text === ":" && id !== "css" || /^Php(Open|Close)$/.test(a.name) || /^Php(Open|Close)$/.test(b.name) || a.name === "Text" || b.name === "Text") return false;
    if (n.name === "CaseStatement") return a.text === ":" && a.node.name === n.name || afterColon(n, a);
    if (js && LIST.test(n.name)) return /^[,;]$/.test(a.text) && !tall(n);
    if (/^(Enum\w*|MatchBlock)$/.test(n.name)) return a.text === "," || a.text === ";" || a.text === "}" || a.node.name !== n.name || n.name === "MatchBlock";
    if (id === "rust" && n.name === "FieldDeclarationList") return a.text === ",";
    return /[;}:]$/.test(a.text) || remark(a);
  }
  const starts = new Map(); // place of a token to the indentation of its line
  // The indentation of a statement: one step more than the line where the code around it starts.
  function inside(t) {
    let by = wide;
    for (let n = t.node, below = null; n; below = n, n = n.parent) {
      const edge = n.from === t.from || n.to === t.to && /^[}\]]$/.test(t.text) && t.node.from === n.from;
      if (n.name === "CaseStatement" || python && n.name === "Body" || python && n.name === "MatchBody" || xml && n.name === "Element" && !/Tag$/.test(t.name) || xml && n.name === "Element" && t.node.from !== n.from || block(n)) {
        if (n.from === t.from && (!n.parent || holder(n.parent) || n.parent.from === t.from || !brace(t))) continue; // it starts here, so what is around it counts
        if (edge && !(brace(t) && t.node.from === n.from && t.node.name === n.name)) continue;
        if (edge) by = 0;
        else if (/^Switch(Block|Body)$/.test(n.name) && !/^(Switch(Label|Rule)|CaseLabel|DefaultLabel)$/.test(below ? below.name : t.name)) by += wide;
        else if (t.name === "AccessSpecifier" || t.node.name === "AccessSpecifier") by -= wide;
        const at = js && LIST.test(n.name) || !n.parent || holder(n.parent) || n.name === "CaseStatement" || n.name === "Element" ? n.from : n.parent.from;
        return (starts.get(at) ?? starts.get(n.from) ?? start) + by;
      }
    }
    return start;
  }
  function spaced(a, b, n) {
    if (a.text === "," || a.text === ";") return !/^[)\]}>;,]$/.test(b.text);
    const op = t => /^(Equals|Arrow)$/.test(t.name) || python && t.text === "->" || (OPERATOR.test(t.text) || t.name === "LogicOp") && TAKES.test(t.node.name) && t.from > t.node.from && t.to < t.node.to;
    if (op(a) || op(b)) return true;
    if (js && LIST.test(n.name) && n.name !== "ArrayExpression" && (a.text === "{" || b.text === "}") && a.text + b.text !== "{}") return true;
    if (b.text === "{" && (brace(b) || js)) return !/^[([{!]$/.test(a.text) && !/^\.\.\.$/.test(a.text);
    if (a.text === "}" && (brace(a) || js)) return /^\w/.test(b.text);
    if (/^(if|for|while|switch|catch|match|foreach|elseif)$/.test(a.text) && a.name === a.text && b.text === "(") return true;
    if (js && (/^(return|case|from|yield|await|async|of|in|default|typeof|else|const|let|var)$/.test(a.text) && a.name === a.text && !/^[;:,.)]$/.test(b.text) || /^(from|as|of|in)$/.test(b.text) && b.name === b.text)) return true;
    if (a.text === ">" && /^Type(Arg|Param)|^TemplateArg/.test(a.node.name) && /^\w/.test(b.text)) return true;
    if (a.text === ")" && /^[\w$]/.test(b.text) && HEAD.test(n.name)) return true;
    if (a.text === ":" && id === "css") return a.node.name === "Declaration";
    if (a.text === ":") return python ? /^(DictionaryExpression|TypeDef|LambdaExpression)$/.test(a.node.name) : js ? /^(Property|TypeAnnotation|PatternProperty)$/.test(a.node.name) : id === "rust" && /^(Field|Parameter|LetDeclaration|ConstItem|StaticItem)/.test(a.node.name);
    return false;
  }

  let line = 0, after = src.indexOf("\n"); // where the line of the last asked place starts
  const column = i => { // how far in it is, or -1 when it is not the first on its line
    if (line > i) { line = src.lastIndexOf("\n", i - 1) + 1; after = src.indexOf("\n", line); }
    while (after >= 0 && after < i) { line = after + 1; after = src.indexOf("\n", line); }
    let n = 0;
    for (let k = line; k < i; k++) { if (src[k] === "\t") n += unit === "\t" ? 1 : unit.length; else if (src[k] === " ") n++; else return -1; }
    return n;
  };
  const fill = n => unit[0].repeat(Math.max(0, n));
  let out = "", base = start, was = 0;
  const put = t => {
    if ((remark(t) || /^JSX/.test(t.name) && !t.text.includes("`")) && t.text.includes("\n")) { const by = t.now - t.old; out += t.text.split("\n").map((l, i) => i ? move(l, by) : l).join("\n"); } else out += t.text;
  };
  const move = (l, by) => { const lead = /^[ \t]*/.exec(l)[0]; return l.trim() ? by < 0 ? lead.slice(Math.min(lead.length, -by)) + l.slice(lead.length) : fill(by) + l : ""; };
  let kept = null; // the token before
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i], a = kept;
    let n = null, breaks = 0, cut = false;
    if (out.length > src.length * 8 + 1e6) throw new Error("This code is nested too deeply to format");
    if (a) {
      n = common(a, t);
      const between = src.slice(a.to, t.from), had = between.split("\n").length - 1;
      const beside = !xml && remark(t) && !had && !t.text.includes("\n"); // a remark stays behind its line
      cut = !had && !beside && ends(a, t, n);
      breaks = had ? Math.min(3, had) : cut ? 1 : 0;
      if (had && brace(a) && /[{[]/.test(a.text) || had && brace(t) && /[}\]]/.test(t.text)) breaks = 1;
      if (cut && a.text === "}" && brace(a) && t.text !== "}" && (TOP.test(n.name) || /^(ClassBody|DeclarationList)$/.test(n.name))) { // some air between functions
        let whole = a.node;
        while (whole.parent && whole.parent.from >= n.from && whole.parent.name !== n.name) whole = whole.parent;
        if (id === "css" || /Function|Method|Constructor|Class|Struct|Interface|Trait|Impl|Enum|Export/.test(whole.name)) breaks = 2;
      }
      if (python && t.text === ";" && n.name === "StatementGroup") { // the line ends instead
        const next = toks[i + 1];
        if (next && !remark(next)) next.after = true;
        continue;
      }
      if (t.after && !breaks) breaks = 1;
      if (!breaks) out += between.replace(/;/g, "") || (spaced(a, t, n) ? " " : "");
    }
    const old = column(t.from);
    t.old = Math.max(0, old);
    if (!a || breaks) {
      let now;
      const starter = !a || cut || t.after || brace(t) && !(/[{[]/.test(t.text) && LIST.test(t.node.name)) || holder(n) || python && HEAD.test(n.name) || python && n.name === "DecoratedStatement";
      if (macro(t) && t.text[0] !== "#" || t.text[0] === "#" && macro(t)) now = Math.max(0, old);
      else if (/^(else|elseif)$/.test(t.text) && starts.has(t.node.from) && !python) now = starts.get(t.node.from);
      else if (starter && python && remark(t)) { // the tree does not say to which block it belongs
        let k = i + 1;
        while (toks[k] && remark(toks[k])) k++;
        const next = toks[k];
        now = next && column(next.from) >= 0 && column(next.from) <= t.old ? inside(next) : base;
      } else if (starter) now = inside(t);
      else now = old >= 0 && was >= 0 ? Math.max(0, base + old - was) : base + wide;
      if (starter && !macro(t)) { base = now; was = old; }
      t.now = now;
      if (a) out += "\n".repeat(breaks);
      out += fill(now);
      t.line = now;
    } else { t.now = t.old; t.line = a.line; }
    starts.set(t.from, t.line);
    put(t);
    kept = t;
  }
  return out + (src.endsWith("\n") && !out.endsWith("\n") ? "\n" : "");
}

// The places where the white space differs, so that the cursor and the marks stay.
export function changes(a, b) {
  const out = [], blank = c => c === " " || c === "\n" || c === "\t" || c === "\r" || c === "\f" || c === "\v";
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    const i0 = i, j0 = j;
    while (i < a.length && blank(a[i])) i++;
    while (j < b.length && blank(b[j])) j++;
    if (a.slice(i0, i) !== b.slice(j0, j)) out.push({ from: i0, to: i, insert: b.slice(j0, j) });
    if (i < a.length && j < b.length && a[i] === b[j]) { i++; j++; continue; }
    if (i < a.length || j < b.length) break; // more than white space
  }
  if (i >= a.length && j >= b.length) return out;
  let from = 0, end = 0;
  while (from < a.length && from < b.length && a[from] === b[from]) from++;
  while (end < a.length - from && end < b.length - from && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return [{ from, to: a.length - end, insert: b.slice(from, b.length - end) }];
}
