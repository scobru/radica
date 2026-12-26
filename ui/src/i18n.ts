// Interface language (TASK-144). The English text is the key; a missing translation shows English.
// Imports nothing and reads no storage: the CLI, call.html and Node tests use it too. English until `initUiLang()`.

export type Catalogue = Record<string, string>;
type Vars = Record<string, string | number>;

/** All supported interface languages, keyed by 2-letter code (call.rs requires two lowercase ASCII letters). */
export const UI_LANGS = {
  en: { label: "English", locale: "en" },
  de: { label: "Deutsch", locale: "de" },
  es: { label: "Español", locale: "es" },
  fr: { label: "Français", locale: "fr" },
  it: { label: "Italiano", locale: "it" },
  pt: { label: "Português (Brasil)", locale: "pt-BR" },
} as const;

// one entry per translated language: lazy chunks, leaves of the import graph (main.ts awaits them at its top level)
const CATALOGUES = {
  de: { app: () => import("./locales/de/index.ts"), guide: () => import("./locales/de/guide.ts") },
  es: { app: () => import("./locales/es/index.ts"), guide: () => import("./locales/es/guide.ts") },
  fr: { app: () => import("./locales/fr/index.ts"), guide: () => import("./locales/fr/guide.ts") },
  it: { app: () => import("./locales/it/index.ts"), guide: () => import("./locales/it/guide.ts") },
  pt: { app: () => import("./locales/pt/index.ts"), guide: () => import("./locales/pt/guide.ts") },
};
export type UiLang = keyof typeof UI_LANGS;
/** What Settings stores: a language, or the browser's. */
export type UiLangChoice = "auto" | UiLang;

const BOOT_WAIT_MS = 3000;

let lang: UiLang = "en";
let dict: Catalogue = {};
let lastChoice = 0; // a newer choice wins over a load still running
let booting = false;
let guideOpened = false;
let guideReady: Promise<void> | null = null;
const hooks: (() => void)[] = [];

const fill = (s: string, vars?: Vars) =>
  vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.hasOwn(vars, k) ? String(vars[k]) : m)) : s;

/** Does not escape: variables going into HTML keep their escapeHtml. "Following##state" is a key of its own that shows
 * "Following" in English: for an English word that needs two translations. */
export const t = (en: string, vars?: Vars): string => fill(dict[en] ?? en.split("##")[0], vars);

/** Plural; `{n}` is given by itself. Catalogue: "one|other" → "one|other". */
export function tn(n: number, one: string, other: string, vars?: Vars): string {
  const [a, b] = dict[`${one}|${other}`]?.split("|") ?? [one, other];
  return fill(new Intl.PluralRules(lang).select(n) === "one" ? a : b, { n, ...vars });
}

/** Marks English kept in a constant, so the coverage test sees the key; the render site calls `t(CONST)`. */
export const msg = <S extends string>(en: S): S => en;

export const uiLang = (): UiLang => lang;

const baseOf = (tag: string) => tag.split(/[-_]/)[0].toLowerCase();

const browserLocales = (): readonly string[] => {
  const nav = globalThis.navigator;
  if (nav?.languages?.length) return nav.languages;
  return nav?.language ? [nav.language] : [];
};

/** For Intl and toLocale*: the browser's own matching locale, else the language's default (e.g. pt-BR for pt). */
export const uiLocale = (): string => browserLocales().find((tag) => baseOf(tag) === lang) ?? UI_LANGS[lang].locale;

/** Redraw hook: runs after a real change of language, not for the language the page starts in. */
export const onUiLang = (cb: () => void): void => void hooks.push(cb);

const isTranslated = (l: string): l is keyof typeof CATALOGUES => Object.hasOwn(CATALOGUES, l);

function resolveChoice(choice: string | null): UiLang {
  if (choice && choice !== "auto") {
    const c = baseOf(choice);
    if (c === "en") return "en";
    if (isTranslated(c)) return c;
  }
  for (const tag of browserLocales()) {
    const c = baseOf(tag);
    if (c === "en") return "en";
    if (isTranslated(c)) return c;
  }
  return "en";
}

async function loadCatalogue(l: UiLang): Promise<Catalogue> {
  const all: Catalogue = Object.create(null); // no prototype: a text like "constructor" is not a key
  if (l === "en") return all;
  const [app, guide] = await Promise.all([
    CATALOGUES[l].app(),
    guideOpened
      ? CATALOGUES[l].guide().catch((e) => (console.warn("Guide translation not loaded:", e), null))
      : null,
  ]);
  Object.assign(all, app.default);
  if (guide) Object.assign(all, guide.default);
  return all;
}

/** Applies the stored choice ("auto" | "en" | "de" | "es" | "fr" | "it" | "pt" | null); saving it is the caller's job. A failed load changes nothing. */
export async function setUiLang(choice: string | null): Promise<void> {
  const next = resolveChoice(choice);
  const mine = ++lastChoice;
  if (next === lang) return;
  try {
    const loaded = await loadCatalogue(next);
    if (mine !== lastChoice) return;
    lang = next;
    dict = loaded;
  } catch (e) {
    return console.warn("Interface translation not loaded:", e);
  }
  if (typeof document !== "undefined") document.documentElement.lang = lang;
  units.forEach(paint);
  if (booting) return; // nothing is drawn yet
  for (const cb of hooks) {
    try {
      cb();
    } catch (e) {
      console.error("language redraw failed:", e);
    }
  }
}

/** Boot: waits for the catalogue 3 s at most, then the page starts in English and switches when it arrives. */
export async function initUiLang(saved: string | null): Promise<void> {
  booting = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([setUiLang(saved), new Promise((r) => (timer = setTimeout(r, BOOT_WAIT_MS)))]);
  clearTimeout(timer);
  booting = false;
}

// ---- Static markup ----

interface Unit {
  en: string;
  shown: string; // what this module last left there: other text means other code owns it now
  read(): string;
  write(s: string): void;
}
const units: Unit[] = [];

const ATTRS = ["title", "placeholder", "aria-label", "alt"];
const SKIP = `script, style, noscript, template, [translate="no"]`;
const NOT_INLINE = `:not(b, i, em, strong, code, kbd, br, a, small), [id], [translate="no"]`;
const keyOf = (s: string) => s.replace(/\s+/g, " ").trim();

function paint(u: Unit): void {
  if (u.read() !== u.shown) return;
  const it = dict[keyOf(u.en)];
  const next = it === undefined ? u.en : u.en.match(/^\s*/)![0] + it + u.en.match(/\s*$/)![0];
  if (next === u.shown) return;
  u.write(next);
  u.shown = u.read(); // innerHTML may come back serialised differently
}

function collect(root: Element): Unit[] {
  const found: Unit[] = [];
  const add = (read: () => string, write: (s: string) => void) => {
    const en = read();
    if (/\p{L}/u.test(en)) found.push({ en, shown: en, read, write });
  };
  const addText = (n: Node) => add(() => n.textContent ?? "", (s) => void (n.textContent = s));
  const walk = (el: Element) => {
    if (el.matches(SKIP) || (el.id === "guide-modal" && el !== root)) return;
    for (const a of ATTRS) if (el.hasAttribute(a)) add(() => el.getAttribute(a) ?? "", (s) => el.setAttribute(a, s));
    if (el.matches("svg, textarea")) return;
    if (!el.childElementCount) addText(el);
    else if (!el.querySelector(NOT_INLINE)) add(() => el.innerHTML, (s) => void (el.innerHTML = s));
    else el.childNodes.forEach((n) => (n instanceof Element ? walk(n) : n.nodeType === Node.TEXT_NODE && addText(n)));
  };
  walk(root);
  return found;
}

/** Translates the page's own markup, now and at every switch. Call it once per root, while it holds no user content. */
export function translateDom(root: Element): void {
  const found = collect(root);
  units.push(...found);
  found.forEach(paint);
}

/** The catalogue keys of `root` (English page): what the coverage test checks. */
export const staticUnits = (root: Element): string[] => [...new Set(collect(root).map((u) => keyOf(u.en)))];

/** First opening of the Guide: its texts are a chunk of their own. Concurrent callers share the same load. */
export function loadGuide(): Promise<void> {
  if (guideReady) return guideReady;
  guideOpened = true;
  guideReady = (async () => {
    const before = lang;
    if (before !== "en") {
      const loaded = await loadCatalogue(before).catch(() => dict);
      if (lang === before) dict = loaded;
    }
    translateDom(document.getElementById("guide-modal")!);
  })();
  return guideReady;
}
