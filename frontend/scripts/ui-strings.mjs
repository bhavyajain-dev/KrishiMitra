/**
 * Lists the English text on screen that a language file does not cover yet.
 *   node scripts/ui-strings.mjs           every UI string
 *   node scripts/ui-strings.mjs hi        strings missing from hi.json
 */
import fs from "node:fs";
import path from "node:path";
import { parse } from "@babel/parser";

const ATTRS = new Set(["placeholder", "title", "aria-label", "label", "hint", "subtitle", "desc"]);
const KEYS = new Set(["label", "title", "hint", "sub", "desc", "body", "level", "message", "text", "name"]);
const SKIP_FILES = /components\/ui\/|lovable|error-page|error-capture|aiHandoff|sitemap|ai-saathi|locales\//;
const NOT_TEXT = /^\.chat-input|^- \{\}|swallowed SSR|ThemeProvider|^HTTP |^\{\} Yard,$|^(save failed|unreadable image|ML server error|Something went wrong\.\{)/; // code, prompts, internal errors
const found = new Map();

function add(text, file) {
  const s = text.replace(/\s+/g, " ").trim();
  if (NOT_TEXT.test(s) || !/[A-Za-z]{2}/.test(s) || /^[a-z0-9_./:#-]+$/.test(s) || /^(https?:|\/|@)/.test(s)) return;
  if (!found.has(s)) found.set(s, path.basename(file));
}
const template = (n) => n.quasis.map((q, i) => q.value.cooked + (i < n.expressions.length ? "{}" : "")).join("");

/** Text a JSX expression can show: literals inside ternaries, &&, ||, templates. */
function shown(n, file) {
  if (!n) return;
  if (n.type === "StringLiteral") add(n.value, file);
  else if (n.type === "TemplateLiteral") { add(template(n), file); }
  else if (n.type === "ConditionalExpression") { shown(n.consequent, file); shown(n.alternate, file); }
  else if (n.type === "LogicalExpression") { shown(n.left, file); shown(n.right, file); }
}

/** Sentences made of text and {values} side by side: "{} of {} done". */
function sentences(children, file) {
  let run = "";
  let words = false;
  const end = () => { if (words && run.includes("{}")) add(run, file); run = ""; words = false; };
  const hasElement = (n) => !!n && typeof n === "object" && (Array.isArray(n) ? n.some(hasElement) : /^JSX(Element|Fragment)$/.test(n.type) || (n.type === "CallExpression" && n.callee.property?.name === "map") || Object.entries(n).some(([k, v]) => !["loc", "leadingComments", "trailingComments"].includes(k) && hasElement(v)));
  for (const c of children) {
    if (c.type === "JSXText") {
      // JSX drops line breaks and the spaces around them.
      const t = c.value.replace(/\s*\n\s*/g, (m, i) => (i === 0 || i + m.length === c.value.length ? "" : " "));
      run += t;
      if (/[A-Za-z]{2}/.test(t)) words = true;
    } else if (c.type === "JSXExpressionContainer" && c.expression.type === "JSXEmptyExpression") continue;
    else if (c.type === "JSXExpressionContainer" && !hasElement(c.expression)) run += c.expression.type === "StringLiteral" ? c.expression.value : "{}";
    else end();
  }
  end();
}

function walk(n, file) {
  if (!n || typeof n !== "object") return;
  if (Array.isArray(n)) return n.forEach((x) => walk(x, file));
  if (n.type === "JSXElement" || n.type === "JSXFragment") {
    if (n.openingElement?.name.name === "style") return;
    sentences(n.children, file);
  }
  if (n.type === "JSXText") add(n.value, file);
  if (n.type === "JSXExpressionContainer") shown(n.expression, file);
  if (n.type === "JSXAttribute") {
    if (ATTRS.has(n.name.name)) n.value?.type === "StringLiteral" ? add(n.value.value, file) : shown(n.value?.expression, file);
    if (n.value?.expression) walk(n.value.expression, file);
    return;
  }
  if (n.type === "ObjectProperty" && KEYS.has(n.key.name)) shown(n.value, file);
  if (n.type === "CallExpression") {
    const c = n.callee;
    if (c.object?.name === "toast" || /^set\w*Error|^bad$/.test(c.name || "")) n.arguments.forEach((a) => shown(a, file));
  }
  if (n.type === "NewExpression" && n.callee.name === "Error") n.arguments.forEach((a) => shown(a, file));
  if (n.type === "AssignmentExpression" && /^(bad|newErrors|errs|errors)$/.test(n.left.object?.name || "")) shown(n.right, file);
  if (n.type === "ReturnStatement") shown(n.argument, file);
  for (const k of Object.keys(n)) if (!["loc", "start", "end", "leadingComments", "trailingComments"].includes(k)) walk(n[k], file);
}

(function files(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) files(p);
    else if (/\.jsx?$/.test(e.name) && !/\.test\./.test(e.name) && !SKIP_FILES.test(p)) walk(parse(fs.readFileSync(p, "utf8"), { sourceType: "module", plugins: ["jsx"] }).program, p);
  }
})("src");

// Text that comes from the server: crops, stages, tasks and notifications.
for (const s of JSON.parse(fs.readFileSync("scripts/server-strings.json", "utf8"))) if (!found.has(s)) found.set(s, "server");

const lang = process.argv[2];
const norm = (s) => s.replace(/\d(?:[\d,.]*\d)?/g, "#").replace(/\{\}/g, "#");
const have = lang ? new Set(Object.keys(JSON.parse(fs.readFileSync(`src/locales/${lang}.json`, "utf8"))).map(norm)) : new Set();
let n = 0;
for (const [s, f] of found) if (!have.has(norm(s))) { console.log(`${f}\t${s}`); n++; }
console.error(`${n} strings`);
