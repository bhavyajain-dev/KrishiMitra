/**
 * App language: English, Hindi, Gujarati or Marathi.
 *
 * Pages are written in English. When another language is chosen, this module
 * translates the text on screen: it walks the page's text (and placeholders,
 * titles and labels), looks each piece up in src/locales/<code>.json, and
 * watches for new text as pages change. Text without a translation (farm
 * names, crop advice from the server, AI answers) is left as it is.
 *
 * Only the characters of a text node are changed, never the nodes React owns,
 * so React keeps working on the same page.
 *
 * Keys in the locale files are the English text, where
 *   #  stands for a number: "# of # done"  (use #1, #2 to change the order)
 *   {} stands for any words: "Good morning, {}"  ({1}, {2} to change the order)
 */
import { useSyncExternalStore } from "react";

export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "hi", name: "हिन्दी" },
  { code: "gu", name: "ગુજરાતી" },
  { code: "mr", name: "मराठी" },
];
const LOADERS = {
  hi: () => import("../locales/hi.json"),
  gu: () => import("../locales/gu.json"),
  mr: () => import("../locales/mr.json"),
};
const STORAGE_KEY = "krishimitra-language";
// Set when the language was picked while signed out: the account then follows it.
const PICKED_KEY = "krishimitra-language-picked";
const NUMBER = /\d(?:[\d,.]*\d)?/g;
const ATTRIBUTES = ["placeholder", "title", "aria-label"];
const SKIP = "script,style,textarea,code,pre,[data-no-translate]";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DATE = /^\d{1,2} [A-Z][a-z]{2,8}(?:,? \d{4})?$/;

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A translate(text) function for one language's word list. */
export function makeTranslator(dict) {
  const exact = new Map();
  const patterns = [];
  for (const [key, value] of Object.entries(dict)) {
    if (!key.includes("{}")) {
      exact.set(key, value);
      continue;
    }
    const parts = key.split("{}").map((part) => part.split("#").map(escapeRe).join("(\\d(?:[\\d,.]*\\d)?)"));
    // Glued to a word it may be empty, like the plural s in "plan{}".
    const re = parts.reduce((all, part, i) => `${all}${/[A-Za-z]$/.test(parts[i - 1]) || (i > 1 && !parts[i - 1]) ? "(.*?)" : "(.+?)"}${part}`);
    // Which captured groups are words and which are numbers, in order.
    const kinds = [...key.matchAll(/\{\}|#/g)].map((m) => m[0]);
    patterns.push({ re: new RegExp(`^${re}$`, "s"), kinds, value, weight: key.length });
  }
  patterns.sort((a, b) => b.weight - a.weight); // most specific first

  const fill = (template, words, numbers) => {
    let w = 0;
    let n = 0;
    return template
      .replace(/\{(\d*)\}/g, (_, i) => words[i ? i - 1 : w++] ?? "")
      .replace(/#(\d*)/g, (_, i) => numbers[i ? i - 1 : n++] ?? "");
  };

  const date = (text) => text.replace(/[A-Z][a-z]{2,8}/, (m) => exact.get(MONTHS.includes(m.slice(0, 3)) ? m.slice(0, 3) : m) ?? m);

  const piece = (text) => {
    if (exact.has(text)) return exact.get(text);
    if (DATE.test(text)) return date(text);
    const numbers = text.match(NUMBER) || [];
    if (numbers.length) {
      const template = exact.get(text.replace(NUMBER, "#"));
      if (template) return fill(template, [], numbers);
    }
    for (const p of patterns) {
      const m = p.re.exec(text);
      if (!m) continue;
      const words = [];
      const nums = [];
      p.kinds.forEach((k, i) => (k === "#" ? nums.push(m[i + 1]) : words.push(translate(m[i + 1]))));
      return fill(p.value, words, nums);
    }
    return null;
  };

  const translate = (raw) => {
    const text = raw.trim().replace(/\s+/g, " ");
    if (!text || !/[A-Za-z]/.test(text)) return raw;
    let out = null;
    // A paragraph put together from known sentences. Tried first: a pattern for
    // the first sentence would otherwise swallow the rest as one "value".
    if (!exact.has(text) && text.includes(". ")) {
      const done = text.split(/(?<=\.) /).map(piece);
      if (!done.includes(null)) out = done.join(" ");
    }
    out ??= piece(text);
    // "Rabi 2026–27 · Nashik · ₹300": translate the parts that are known.
    for (const sep of [" · ", " – ", " - "]) {
      if (out === null && text.includes(sep)) {
        const parts = text.split(sep);
        const done = parts.map((p) => piece(p) ?? p);
        if (done.some((p, i) => p !== parts[i])) out = done.join(sep);
      }
    }
    // "Borewell, Drip System": a list, only when every item is known.
    if (out === null && text.includes(", ")) {
      const done = text.split(", ").map(piece);
      if (!done.includes(null)) out = done.join(", ");
    }
    if (out === null) return raw;
    return raw.slice(0, raw.length - raw.trimStart().length) + out + raw.slice(raw.trimEnd().length);
  };
  return translate;
}

let current = "en";
let translate = null; // null = English
let observer = null;
const listeners = new Set();
const texts = new Map(); // translated text node -> { source }
const attrs = new Map(); // element -> { attribute: { source, shown } }

/**
 * The pieces of one sentence. React writes "{done} of {total} done" as four
 * text nodes side by side; they have to be translated together.
 */
function sentence(node) {
  const step = (n, dir) => {
    let next = n[dir];
    while (next?.nodeType === Node.COMMENT_NODE) next = next[dir];
    return next?.nodeType === Node.TEXT_NODE ? next : null;
  };
  let first = node;
  for (let p = step(first, "previousSibling"); p; p = step(first, "previousSibling")) first = p;
  const nodes = [];
  for (let n = first; n; n = step(n, "nextSibling")) nodes.push(n);
  return nodes;
}

function showText(node) {
  if (!node.parentElement || node.parentElement.closest(SKIP)) return;
  const nodes = sentence(node);
  const sources = nodes.map((n) => texts.get(n)?.source ?? n.data);
  let shown = sources;
  if (translate) {
    const whole = sources.join("");
    const done = translate(whole);
    // The whole sentence goes into the first node; the others are left empty.
    shown = done !== whole ? sources.map((_, i) => (i ? "" : done)) : sources.map(translate);
  }
  nodes.forEach((n, i) => {
    if (shown[i] !== sources[i]) texts.set(n, { source: sources[i] });
    else texts.delete(n);
    if (n.data !== shown[i]) n.data = shown[i];
  });
}

function showAttributes(el) {
  if (el.closest("[data-no-translate]")) return;
  for (const name of ATTRIBUTES) {
    const value = el.getAttribute(name);
    if (!value) continue;
    const known = attrs.get(el)?.[name];
    const source = known && known.shown === value ? known.source : value;
    const shown = translate ? translate(source) : source;
    if (shown !== source) attrs.set(el, { ...attrs.get(el), [name]: { source, shown } });
    if (value !== shown) el.setAttribute(name, shown);
  }
}

function showTree(root) {
  if (root.nodeType === Node.TEXT_NODE) return showText(root);
  if (root.nodeType !== Node.ELEMENT_NODE) return;
  if (root.matches?.(SKIP)) {
    if (root.matches("textarea")) showAttributes(root);
    return;
  }
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const found = [];
  while (walker.nextNode()) found.push(walker.currentNode);
  found.forEach(showText);
  if (ATTRIBUTES.some((a) => root.hasAttribute(a))) showAttributes(root);
  root.querySelectorAll(ATTRIBUTES.map((a) => `[${a}]`).join(",")).forEach(showAttributes);
}

function forgetRemoved() {
  for (const map of [texts, attrs]) for (const node of map.keys()) if (!node.isConnected) map.delete(node);
}

let changes = 0;
function onChange(records) {
  // Everything recorded here was written by the page, so it is new English.
  for (const r of records) if (r.type === "characterData") texts.delete(r.target);
  for (const r of records) {
    if (r.type === "characterData") showText(r.target);
    else if (r.type === "attributes") showAttributes(r.target);
    else {
      r.addedNodes.forEach(showTree);
      // A piece of a sentence was removed: put the rest together again.
      for (const n of [r.previousSibling, r.nextSibling]) if (n?.nodeType === Node.TEXT_NODE && n.isConnected) showText(n);
    }
  }
  if (++changes % 200 === 0) forgetRemoved();
  observer?.takeRecords(); // our own writes
}

function start() {
  if (observer) return;
  observer = new MutationObserver(onChange);
  observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRIBUTES });
}

/** Switch the app's language (remembered on this device). */
export async function setLanguage(code) {
  const next = LANGUAGES.some((l) => l.code === code) ? code : "en";
  if (typeof document === "undefined") return;
  try { localStorage.setItem(STORAGE_KEY, next); } catch { /* private window */ }
  if (next === current) return;
  current = next;
  listeners.forEach((fn) => fn());
  let words = null;
  if (next !== "en") {
    try {
      words = (await LOADERS[next]()).default;
    } catch {
      words = null; // offline: stay in English
    }
    if (current !== next) return; // changed again while loading
  }
  if (observer) onChange(observer.takeRecords()); // changes not handled yet
  translate = words ? makeTranslator(words) : null;
  document.documentElement.lang = words ? next : "en";
  if (translate) start();
  else { observer?.disconnect(); observer = null; }
  showTree(document.body);
  observer?.takeRecords();
  if (!translate) { texts.clear(); attrs.clear(); }
}

/** Pick a language before signing in (landing and sign-in pages). */
export function pickLanguage(code) {
  try { localStorage.setItem(PICKED_KEY, code); } catch { /* private window */ }
  return setLanguage(code);
}

/**
 * After sign-in: the language saved on the account wins on every device, unless
 * one was just picked on this device. Returns that one, to save on the account.
 */
export function applyAccountLanguage(saved) {
  let picked = null;
  try {
    picked = localStorage.getItem(PICKED_KEY);
    localStorage.removeItem(PICKED_KEY);
  } catch { /* private window */ }
  if (picked && picked !== saved) return picked;
  if (saved) setLanguage(saved);
  return null;
}

/** One text in the chosen language, for places outside the page such as confirm(). */
export const inLanguage = (text) => (translate ? translate(text) : text);

/** Use the language chosen earlier on this device. Call once, after hydration. */
export function startLanguage() {
  let saved = "en";
  try { saved = localStorage.getItem(STORAGE_KEY) || "en"; } catch { /* private window */ }
  setLanguage(saved);
}

export const useLanguage = () =>
  useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => listeners.delete(fn); },
    () => current,
    () => "en",
  );
