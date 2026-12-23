import { StreamLanguage, LanguageDescription, LanguageSupport } from "@codemirror/language";
import { javascript, jsxLanguage, tsxLanguage } from "@codemirror/lang-javascript";
import { python, pythonLanguage } from "@codemirror/lang-python";
import { go } from "@codemirror/lang-go";
import { rust } from "@codemirror/lang-rust";
import { cpp } from "@codemirror/lang-cpp";
import { java } from "@codemirror/lang-java";
import { php } from "@codemirror/lang-php";
import { html } from "@codemirror/lang-html";
import { vue } from "@codemirror/lang-vue";
import { css } from "@codemirror/lang-css";
import { json } from "@codemirror/lang-json";
import { yaml } from "@codemirror/lang-yaml";
import { xml } from "@codemirror/lang-xml";
import { sql } from "@codemirror/lang-sql";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { snippet } from "@codemirror/autocomplete";
import { slashSource, mathSyntax, inside } from "./slash.js";
import { shell } from "@codemirror/legacy-modes/mode/shell";
import { toml } from "@codemirror/legacy-modes/mode/toml";
import { ruby } from "@codemirror/legacy-modes/mode/ruby";
import { swift } from "@codemirror/legacy-modes/mode/swift";
import { lua } from "@codemirror/legacy-modes/mode/lua";
import { kotlin, csharp } from "@codemirror/legacy-modes/mode/clike";

const words = s => s.split(" ");
const C = "auto break case char const continue default do double else enum extern float for goto if inline int long return short signed sizeof static struct switch typedef union unsigned void volatile while include define ifdef ifndef endif";

// A .vue file is HTML with attributes of its own, and scripts that may hold JSX.
const vueFile = () => vue({ base: html({
  selfClosingTags: true,
  extraGlobalAttributes: { key: null, ref: null, is: null },
  nestedLanguages: [["jsx", jsxLanguage], ["tsx", tsxLanguage]].map(([lang, l]) => ({ tag: "script", attrs: a => a.lang === lang, parser: l.parser })),
}) });
const BARE = /^v-(else|pre|once|cloak)$/; // take no value
const DIRECTIVES = words("v-if v-else-if v-else v-for v-show v-model v-bind v-on v-slot v-html v-text v-pre v-once v-memo v-cloak @click @input @change @submit.prevent @keydown.enter :key :class :style :disabled").map(label => ({
  label, type: "property",
  apply(view, completion, from, to) {
    const full = BARE.test(label) || view.state.sliceDoc(to, to + 1) === "=";
    snippet(full ? label : label + '="${}"')(view, completion, from, to);
  },
}));
function directives(ctx) {
  const word = ctx.matchBefore(/(?:v-|[@:])[\w.-]*$/);
  if (!word || !/\s/.test(ctx.state.sliceDoc(word.from - 1, word.from)) || !inside(ctx.state, ctx.pos, /^(OpenTag|SelfClosingTag)$/) || inside(ctx.state, ctx.pos, /AttributeValue$/)) return null;
  return { from: word.from, options: DIRECTIVES, validFor: /^(?:v-|[@:])[\w.-]*$/ };
}

// check: "native" = Go standard library parser, "tree" = Lezer parser, none = highlighting only.
// source: completes what only this language has.
// page: has a finished page to show, made by Go.
// words: "all" completes any word in the file, "member" only after a dot (the language package does the rest).
export const LANGS = [
  { id: "text", name: "Plain Text", ext: "txt log" },
  { id: "markdown", name: "Markdown", ext: "md markdown mdown", page: true, make: () => markdown({ base: markdownLanguage, codeLanguages: fences, extensions: mathSyntax }) },
  { id: "go", name: "Go", ext: "go", make: go, check: "native", words: "all", kw: words("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var any append bool byte cap close copy delete error false float64 int int64 len make max min new nil panic print println recover rune string true uint8") },
  { id: "javascript", name: "JavaScript", ext: "js jsx mjs cjs", make: () => javascript({ jsx: true }), check: "tree", words: "member" },
  { id: "typescript", name: "TypeScript", ext: "ts mts cts", make: () => javascript({ typescript: true }), check: "tree", words: "member" },
  { id: "tsx", name: "TSX", ext: "tsx", make: () => javascript({ typescript: true, jsx: true }), check: "tree", words: "member" },
  { id: "python", name: "Python", ext: "py pyw pyi", make: python, check: "tree", words: "member" },
  { id: "html", name: "HTML", ext: "html htm", make: html, check: "tree" },
  { id: "vue", name: "Vue", ext: "vue", make: vueFile, check: "tree", words: "member", source: directives },
  { id: "css", name: "CSS", ext: "css", make: css, check: "tree" },
  { id: "json", name: "JSON", ext: "json", make: json, check: "native", words: "all", kw: words("true false null") },
  // notebook.js turns the file into this text. "source" is the file itself; go: what the Go side calls it.
  { id: "notebook", name: "Jupyter Notebook", ext: "ipynb", page: true, check: "cells", make: () => markdown({ base: markdownLanguage, codeLanguages: fences, defaultCodeLanguage: pythonLanguage, extensions: mathSyntax }) },
  { id: "source", go: "notebook", name: "Notebook Source (JSON)", ext: "ipynb", page: true, make: json, check: "native" },
  { id: "jsonc", name: "JSON with Comments", ext: "jsonc json5", make: () => javascript(), words: "all" },
  { id: "yaml", name: "YAML", ext: "yml yaml", make: yaml, check: "tree", words: "all" },
  { id: "toml", name: "TOML", ext: "toml", make: () => StreamLanguage.define(toml), words: "all" },
  { id: "xml", name: "XML", ext: "xml svg plist", make: xml, check: "tree" },
  { id: "java", name: "Java", ext: "java", make: java, check: "tree", words: "all", kw: words("abstract boolean break byte case catch char class continue default do double else enum extends final finally float for if implements import instanceof int interface long new null package private protected public record return short static String super switch synchronized System this throw throws true false try var void while") },
  { id: "c", name: "C", ext: "c h", make: cpp, check: "tree", words: "all", kw: words(C) },
  { id: "cpp", name: "C++", ext: "cpp cc cxx hpp hh", make: cpp, check: "tree", words: "all", kw: words(C + " bool catch class constexpr delete explicit false friend namespace new noexcept nullptr operator override private protected public std template this throw true try typename using virtual") },
  { id: "csharp", name: "C#", ext: "cs", make: () => StreamLanguage.define(csharp), words: "all" },
  { id: "rust", name: "Rust", ext: "rs", make: rust, check: "tree", words: "all", kw: words("as async await bool break const continue crate dyn else enum extern false fn for if impl in let loop match mod move mut None Ok Err Option pub ref Result return self Some static String struct super trait true type unsafe use usize Vec where while") },
  { id: "php", name: "PHP", ext: "php", make: php, check: "tree", words: "all", kw: words("abstract array as break case catch class const continue default echo else elseif extends false final finally fn for foreach function if implements interface isset match namespace new null private protected public return static switch throw trait true try use while") },
  { id: "sql", name: "SQL", ext: "sql", make: sql, check: "tree" },
  { id: "shell", name: "Shell", ext: "sh bash zsh", make: () => StreamLanguage.define(shell), words: "all" },
  { id: "ruby", name: "Ruby", ext: "rb", make: () => StreamLanguage.define(ruby), words: "all" },
  { id: "swift", name: "Swift", ext: "swift", make: () => StreamLanguage.define(swift), words: "all" },
  { id: "kotlin", name: "Kotlin", ext: "kt kts", make: () => StreamLanguage.define(kotlin), words: "all" },
  { id: "lua", name: "Lua", ext: "lua", make: () => StreamLanguage.define(lua), words: "all" },
].map(l => ({ ...l, ext: words(l.ext) }));

const fenced = LANGS.filter(l => l.make && !l.page);
export const markdownCommands = slashSource(fenced);
const fences = fenced.map(l =>
  LanguageDescription.of({ name: l.name, alias: [l.id, ...l.ext], load: async () => { const s = l.make(); return s.language ? s : new LanguageSupport(s); } }));

// The Markdown parser needs minutes for one line of 100,000 characters, and nothing can stop it within a line.
export function tooLong(lang, text) {
  if (lang.id !== "markdown" && lang.id !== "notebook") return false;
  for (let at = 0; at < text.length;) { const end = text.indexOf("\n", at), to = end < 0 ? text.length : end; if (to - at > 10000) return true; at = to + 1; }
  return false;
}
export const byId = id => LANGS.find(l => l.id === id) || LANGS[0];
export function forName(name) {
  if (/^(\.bashrc|\.zshrc|\.profile|\.zprofile)$/.test(name)) return byId("shell");
  if (/^[tj]sconfig.*\.json$/.test(name)) return byId("jsonc");
  const ext = name.includes(".") ? name.split(".").pop().toLowerCase() : "";
  return LANGS.find(l => l.ext.includes(ext)) || LANGS[0];
}
