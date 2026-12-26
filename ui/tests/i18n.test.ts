import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import ts from "typescript";
import { isDurableStorageKey, isHashSafeStorageKey, isPerDeviceStorageKey, isSensitiveStorageKey } from "../src/storageKeys.ts";
import { UI_LANGS, initUiLang, onUiLang, setUiLang, t, tn, uiLang, uiLocale } from "../src/i18n.ts";

// one language state for the whole module: the tests run in this order
test("i18n: English before initUiLang, placeholders filled, unknown ones kept", () => {
  assert.equal(uiLang(), "en");
  assert.equal(t("Cancel"), "Cancel");
  assert.equal(t("Hi {name}, {x} {toString}", { name: "{x}" }), "Hi {x}, {x} {toString}");
  assert.equal(tn(1, "{n} vote", "{n} votes"), "1 vote");
  assert.equal(tn(0, "{n} vote by {who}", "{n} votes by {who}", { who: "Ada" }), "0 votes by Ada");
});

test("i18n: boot runs no redraw hook, a later real change does", async () => {
  let redraws = 0;
  onUiLang(() => redraws++);
  await initUiLang("it");
  assert.equal(uiLang(), "it");
  assert.equal(t("Cancel"), "Annulla");
  assert.equal(t("Not in the catalogue"), "Not in the catalogue");
  assert.equal(t("constructor"), "constructor");
  assert.equal(uiLocale().split("-")[0], "it");
  assert.equal(redraws, 0);
  await setUiLang("it");
  assert.equal(redraws, 0);
  await setUiLang("en");
  assert.equal(t("Cancel"), "Cancel");
  assert.equal(redraws, 1);
});

test("i18n: a newer choice wins over a load still running", async () => {
  const slow = setUiLang("it");
  await setUiLang("en");
  await slow;
  assert.equal(uiLang(), "en");
});

test("i18n: Automatic follows navigator.languages and falls back to English", async (c) => {
  const own = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
  c.after(() => Object.defineProperty(globalThis, "navigator", own));
  const setNav = (nav: { language: string; languages?: string[] }) =>
    Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true });

  setNav({ language: "it-CH" });
  await setUiLang(null);
  assert.equal(uiLang(), "it");
  assert.equal(uiLocale(), "it-CH");

  await setUiLang("en");
  assert.equal(uiLocale(), "en");

  setNav({ language: "fr-FR" });
  await setUiLang("auto");
  assert.equal(uiLang(), "fr");
  assert.equal(uiLocale(), "fr-FR");

  setNav({ language: "pt-BR" });
  await setUiLang("auto");
  assert.equal(uiLang(), "pt");
  assert.equal(uiLocale(), "pt-BR");

  setNav({ language: "en-US" });
  await setUiLang("pt");
  assert.equal(uiLang(), "pt");
  assert.equal(uiLocale(), "pt-BR");

  await setUiLang("FR_ca");
  assert.equal(uiLang(), "fr");
  assert.equal(uiLocale(), "fr");

  setNav({ language: "es-419" });
  await setUiLang("auto");
  assert.equal(uiLang(), "es");
  assert.equal(uiLocale(), "es-419");

  setNav({ language: "de-AT" });
  await setUiLang("auto");
  assert.equal(uiLang(), "de");
  assert.equal(uiLocale(), "de-AT");

  setNav({ language: "ca-ES", languages: ["ca-ES", "es-ES", "en-US"] });
  await setUiLang("auto");
  assert.equal(uiLang(), "es");
  assert.equal(uiLocale(), "es-ES");

  setNav({ language: "en-GB", languages: ["en-GB", "fr-FR"] });
  await setUiLang("auto");
  assert.equal(uiLang(), "en");
  assert.equal(uiLocale(), "en-GB");

  setNav({ language: "ja-JP" });
  await setUiLang("auto");
  assert.equal(uiLang(), "en");
  assert.equal(uiLocale(), "en");
});

test("i18n: all supported languages switch cleanly and keep {n} for 0", async (c) => {
  c.after(() => setUiLang("en"));
  for (const lang of Object.keys(UI_LANGS)) {
    await setUiLang(lang);
    assert.equal(uiLang(), lang);
    if (lang !== "en") assert.notEqual(t("Cancel"), "Cancel", lang);
    assert.ok(!t("Following##state").includes("##"), lang);
    assert.match(tn(0, "{n} report", "{n} reports"), /^0 /, `${lang} n=0`);
    assert.match(tn(1, "{n} report", "{n} reports"), /^1 /, `${lang} n=1`);
    assert.match(tn(2, "{n} report", "{n} reports"), /^2 /, `${lang} n=2`);
  }
});

// a second copy of the module (`?name`) whose catalogue is replaced by `source`
async function copyWithCatalogue(name: string, source: string) {
  const hooks = registerHooks({
    resolve: (spec, ctx, next) =>
      spec === "./locales/it/index.ts" && ctx.parentURL?.endsWith(`?${name}`)
        ? { url: `data:text/javascript,${encodeURIComponent(source)}`, shortCircuit: true }
        : next(spec, ctx),
  });
  return { hooks, i18n: (await import(`../src/i18n.ts?${name}`)) as typeof import("../src/i18n.ts") };
}

test("i18n: a catalogue that fails to load leaves English", async (c) => {
  const warn = c.mock.method(console, "warn", () => {});
  const { hooks, i18n } = await copyWithCatalogue("broken", `throw new Error("no catalogue")`);
  c.after(() => hooks.deregister());
  await i18n.initUiLang("it");
  assert.equal(i18n.uiLang(), "en");
  assert.equal(i18n.t("Cancel"), "Cancel");
  assert.equal(warn.mock.callCount(), 1);
});

test("i18n: boot waits 3 s at most, a late catalogue then switches live", async (c) => {
  const { hooks, i18n } = await copyWithCatalogue(
    "late",
    `await new Promise((r) => (globalThis.releaseCatalogue = r)); export default { Cancel: "Annulla" };`,
  );
  c.after(() => hooks.deregister());
  const redrawn = new Promise<void>((r) => i18n.onUiLang(r));
  c.mock.timers.enable({ apis: ["setTimeout"] });
  const boot = i18n.initUiLang("it");
  c.mock.timers.tick(3000);
  await boot;
  assert.equal(i18n.t("Cancel"), "Cancel");
  const g = globalThis as unknown as { releaseCatalogue?: () => void };
  while (!g.releaseCatalogue) await new Promise((r) => setImmediate(r)); // the import may still be starting
  g.releaseCatalogue();
  await redrawn;
  assert.equal(i18n.t("Cancel"), "Annulla");
});

test("i18n: the choice is kept on the node, and never travels in a link", () => {
  assert.equal(isDurableStorageKey("radica_ui_lang"), true);
  assert.equal(isPerDeviceStorageKey("radica_ui_lang"), false);
  assert.equal(isHashSafeStorageKey("radica_ui_lang"), false);
  assert.equal(isSensitiveStorageKey("radica_ui_lang"), false);
});

// ---- Coverage: every t()/tn()/msg() in ui/src against every ui/src/locales/<lang> (rules: TASK-144, TASK-146) ----
// Only this file: node --experimental-strip-types --test tests/i18n.test.ts

const short = (s: string) => {
  const one = s.replace(/\s*\n\s*/g, " ");
  const cut = one.length > 80 ? `${one.slice(0, 77)}...` : one;
  return cut.includes('"') ? cut : `"${cut}"`; // source text brings its own quotes
};
const holes = (s: string) => [...new Set(s.match(/\{\w+\}/g))].sort().join(" ");
// attributes people read may be translated, the rest of a tag may not
const tags = (s: string) =>
  (s.match(/<\/?[a-z][^>]*>/gi) ?? []).map((g) => g.replace(/\b(title|alt|placeholder|aria-label)="[^"]*"/g, "$1")).sort().join(" ");
const str = (n: ts.Node | undefined) => (n && ts.isStringLiteralLike(n) ? n.text : undefined);
const langLabel = (l: string) => (l === "it" ? "Italian" : l);

/** (x), x!, x as T, x satisfies T → x */
function bare(n: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(n) || ts.isNonNullExpression(n) || ts.isAsExpression(n) || ts.isSatisfiesExpression(n)) n = n.expression;
  return n;
}

// callbacks these run at once, so t() inside one at module level is still too early
const RUNS_NOW = /^(map|flatMap|forEach|filter|reduce|sort|find|some|every|from)$/;

/** Does `n` run while its module is imported? shortcut: a top-level call of a named function that uses t() is not seen. */
function runsAtImport(n: ts.Node): boolean {
  for (let p = n.parent; p; p = p.parent) {
    if (ts.isPropertyDeclaration(p) && !p.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword)) return false;
    if (!ts.isFunctionLike(p)) continue;
    let e: ts.Node = p;
    while (ts.isParenthesizedExpression(e.parent)) e = e.parent;
    const call = e.parent;
    if (!ts.isCallExpression(call)) return false;
    const calledHere = call.expression === e;
    const callback = ts.isPropertyAccessExpression(call.expression) && RUNS_NOW.test(call.expression.name.text);
    if (!calledHere && !callback) return false;
  }
  return true;
}

/** Is `name` at `n` a parameter or local variable, not the import? */
function shadowed(n: ts.Node, name: string): boolean {
  const binds = (b: ts.BindingName): boolean =>
    ts.isIdentifier(b) ? b.text === name : b.elements.some((e) => ts.isBindingElement(e) && binds(e.name));
  const declares = (l: ts.Node | undefined) => !!l && ts.isVariableDeclarationList(l) && l.declarations.some((d) => binds(d.name));
  for (let p = n.parent; p && !ts.isSourceFile(p); p = p.parent) {
    if (ts.isFunctionLike(p) && p.parameters.some((a) => binds(a.name))) return true;
    if (ts.isBlock(p) && p.statements.some((s) => ts.isVariableStatement(s) && declares(s.declarationList))) return true;
    if (ts.isForStatement(p) || ts.isForOfStatement(p) || ts.isForInStatement(p)) if (declares(p.initializer)) return true;
    if (ts.isCatchClause(p) && p.variableDeclaration && binds(p.variableDeclaration.name)) return true;
  }
  return false;
}

/** `files`: path → source; paths under locales/<lang>/ are catalogues grouped by `<lang>`. Returns one `file:line  "key"  reason` per problem. */
function i18nProblems(files: Record<string, string>): string[] {
  const out: string[] = [];
  const parsed = Object.entries(files).map(([f, src]) => ts.createSourceFile(f, src, ts.ScriptTarget.Latest, true));
  const report = (n: ts.Node, key: string, why: string) => {
    const file = n.getSourceFile();
    out.push(`${file.fileName}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}  ${short(key)}  ${why}`);
  };
  const langOf = (f: ts.SourceFile) => /locales\/([^/]+)\//.exec(f.fileName)?.[1];
  const isCatalogue = (f: ts.SourceFile) => langOf(f) !== undefined;

  const byLang = new Map<string, Map<string, { val: string; at: string }>>();
  for (const file of parsed.filter(isCatalogue)) {
    const lang = langOf(file)!;
    let dict = byLang.get(lang);
    if (!dict) {
      dict = new Map();
      byLang.set(lang, dict);
    }
    const visit = (n: ts.Node): void => {
      if (!ts.isObjectLiteralExpression(n)) return ts.forEachChild(n, visit);
      for (const p of n.properties) {
        const name = p.name && (ts.isIdentifier(p.name) ? p.name.text : str(p.name));
        const val = ts.isPropertyAssignment(p) ? str(p.initializer) : undefined;
        if (name === undefined || val === undefined) {
          report(p, p.getText(), `a catalogue holds only "English": "Translation" literals`);
          continue;
        }
        const first = dict!.get(name);
        if (first && first.val !== val) report(p, name, `conflicting duplicate: ${short(val)} here, ${short(first.val)} at ${first.at}`);
        if (!first) dict!.set(name, { val, at: `${file.fileName}:${file.getLineAndCharacterOfPosition(p.getStart()).line + 1}` });
        if (!val.trim()) report(p, name, "empty translation");
        if (tags(name) !== tags(val)) report(p, name, `tags differ: ${tags(name) || "none"} / ${tags(val) || "none"}`);
        else for (const c of `<>"`) if (val.includes(c) && !name.includes(c)) report(p, name, `the ${langLabel(lang)} has a ${c} the key does not have`);
      }
    };
    visit(file);
  }

  const langs = [...byLang.keys()].sort();
  if (langs.length > 1) {
    const union = new Map<string, string>();
    for (const lang of langs) {
      for (const [k, { at }] of byLang.get(lang)!) if (!union.has(k)) union.set(k, at);
    }
    for (const [k, at] of union) {
      for (const lang of langs) {
        if (!byLang.get(lang)!.has(k)) out.push(`${at}  ${short(k)}  missing in ${lang}`);
      }
    }
  }

  const plurals = new Set<string>();
  const wanted = (n: ts.Node, key: string) => {
    if (key !== key.trim()) report(n, key, "starts or ends with a space: a glued piece, use one whole sentence with {placeholders}");
    for (const lang of langs) {
      if (!byLang.get(lang)!.has(key)) report(n, key, `no ${langLabel(lang)} entry`);
    }
  };
  for (const file of parsed.filter((f) => !isCatalogue(f))) {
    const own = new Map<string, string>(); // local name → t | tn | msg
    const plain = new Set<string>(); // module constants holding English without msg()
    for (const s of file.statements) {
      if (ts.isImportDeclaration(s) && /(^|\/)i18n\.ts$/.test(str(s.moduleSpecifier) ?? "")) {
        const b = s.importClause?.namedBindings;
        if (b && ts.isNamespaceImport(b)) report(s, b.name.text, "import { t, tn, msg } by name: this test cannot follow a namespace");
        else for (const e of b?.elements ?? []) own.set(e.name.text, (e.propertyName ?? e.name).text);
      }
      if (ts.isVariableStatement(s))
        for (const d of s.declarationList.declarations)
          if (ts.isIdentifier(d.name) && d.initializer && str(bare(d.initializer)) !== undefined) plain.add(d.name.text);
    }
    if (!own.size) continue;
    const visit = (n: ts.Node): void => {
      ts.forEachChild(n, visit);
      if (!ts.isCallExpression(n) || !ts.isIdentifier(n.expression)) return;
      const fn = own.get(n.expression.text);
      if (!fn || !/^(t|tn|msg)$/.test(fn) || shadowed(n, n.expression.text)) return;
      const args = n.arguments.map(bare);
      const text = args.map((a) => a.getText()).join(", ");
      if (fn !== "msg" && runsAtImport(n)) report(n, text, `${fn}() at module top level stays English: keep msg("…") there and call t() when drawing`);
      const vars = args[fn === "tn" ? 3 : 1];
      let en: string;
      if (fn === "tn") {
        const [one, other] = [str(args[1]), str(args[2])];
        if (one === undefined || other === undefined) return report(n, text, "tn() takes two literals");
        en = `${one}|${other}`;
        if (en.split("|").length !== 2) return report(n, en, "a plural form cannot contain |");
        plurals.add(en);
      } else {
        const a = args[0];
        const literal = str(a);
        if (literal === undefined) {
          const named = a && (ts.isIdentifier(a) || ts.isPropertyAccessExpression(a) || ts.isElementAccessExpression(a));
          if (fn === "msg") report(n, text, "msg() takes one literal");
          else if (!named) report(n, text, `glued or computed argument: use one literal with {placeholders}, or cond ? t("a") : t("b")`);
          else if (ts.isIdentifier(a) && plain.has(a.text) && !shadowed(a, a.text)) report(n, a.text, `constant without msg(): write const ${a.text} = msg("…")`);
          return;
        }
        en = literal;
      }
      wanted(n, en);
      if (fn === "msg" || (vars && !ts.isObjectLiteralExpression(vars))) return;
      if (vars?.properties.some(ts.isSpreadAssignment)) return;
      const given = new Set((vars?.properties ?? []).map((p) => `{${p.name?.getText().replace(/^["']|["']$/g, "")}}`));
      if (fn === "tn") given.add("{n}");
      const missing = holes(en).split(" ").filter((h) => h && !given.has(h));
      if (missing.length) report(n, en, `no value given for ${missing.join(" ")}`);
    };
    visit(file);
  }

  for (const lang of langs) {
    const zeroIsOne = new Intl.PluralRules(lang).select(0) === "one";
    for (const [en, { val, at }] of byLang.get(lang)!) {
      const bad = (why: string) => out.push(`${at}  ${short(en)}  ${why}`);
      const differ = (a: string, b: string) => holes(a) !== holes(b) && bad(`placeholders differ: ${holes(a) || "none"} / ${holes(b) || "none"}`);
      if (!plurals.has(en)) {
        differ(en, val);
        continue;
      }
      const [one, other] = en.split("|");
      const forms = val.split("|");
      if (forms.length !== 2) bad(`a plural needs "one|other", got ${short(val)}`);
      else {
        const noN = (s: string) => s.replaceAll("{n}", ""); // "1 vote" and "{n} voto" are both right for one (except zeroIsOne languages)
        differ(noN(one), noN(forms[0]));
        differ(other, forms[1]);
        if (zeroIsOne && one.includes("{n}") && !forms[0].includes("{n}"))
          bad(`zero-plural (${lang} selects "one" for 0) needs {n} in the first form, got ${short(forms[0])}`);
      }
    }
  }
  return out;
}

const SRC = new URL("../src/", import.meta.url);

test("i18n coverage: every t(), tn() and msg() is well formed and translated in all UI languages", () => {
  const files: Record<string, string> = {};
  for (const f of (fs.readdirSync(SRC, { recursive: true }) as string[]).map((f) => f.replaceAll("\\", "/")).sort())
    if (f.endsWith(".ts") && f !== "i18n.ts" && !/^locales\/\w+\/index\.ts$/.test(f)) files[`src/${f}`] = fs.readFileSync(new URL(f, SRC), "utf8");
  assert.ok(files["src/main.ts"]);
  for (const lang of Object.keys(UI_LANGS).filter((l) => l !== "en")) {
    assert.ok(files[`src/locales/${lang}/static.ts`], `missing static.ts for ${lang}`);
    assert.ok(files[`src/locales/${lang}/guide.ts`], `missing guide.ts for ${lang}`);
  }
  const problems = i18nProblems(files);
  if (!problems.length) return;
  const e = new Error(`${problems.length} i18n problem(s)\n${problems.join("\n")}`);
  e.stack = e.message; // the list is the report: no stack, no diff
  throw e;
});

test("i18n coverage: the check catches each trap", () => {
  const IT = `const c = { "Hi": "Ciao", "By {who}": "Di {who}", "{n} vote|{n} votes": "un voto|{n} voti" }; export default c;`;
  const run = (body: string, it = IT) =>
    i18nProblems({ "src/locales/it/a.ts": it, "src/a.ts": `import { t, tn, msg } from "./i18n.ts";\n${body}` });
  const good = [
    `const A = msg("Hi"); const f = () => t(A) + t(e.message) + t(MAP[k]!) + t("By {who}", { who });`,
    `function f(n = t("Hi")) { return tn(n, "{n} vote", "{n} votes"); }`,
    `button.addEventListener("click", () => t("Hi")); class A { x = t("Hi"); }`,
    `const f = (t: (s: string) => void) => t("not ours"); for (const t of tabs) { t("not ours"); }`,
    "const f = () => `<b>${t(`Hi`)}</b>`;",
  ];
  for (const g of good) assert.deepEqual(run(g), [], g);

  const bad: [string, RegExp][] = [
    [`const f = () => t("Nope");`, /^src\/a\.ts:2 {2}"Nope" {2}no Italian entry$/],
    [`const A = msg("Nope");`, /no Italian entry/],
    [`const f = () => tn(2, "{n} cat", "{n} cats");`, /"\{n\} cat\|\{n\} cats" {2}no Italian entry/],
    [`const A = t("Hi");`, /module top level/],
    [`const A = LIST.map(() => t("Hi"));`, /module top level/],
    [`const A = (() => t("Hi"))();`, /module top level/],
    [`class A { static x = t("Hi"); }`, /module top level/],
    [`const f = () => t("Hi" + name);`, /glued/],
    ["const f = () => t(`Hi ${name}`);", /glued/],
    [`const f = () => t(ok ? "Hi" : "Hi");`, /glued/],
    [`const f = () => t("Hi ") + name;`, /ends with a space/],
    [`const f = () => tn(n, ONE, OTHER);`, /two literals/],
    [`const f = () => msg(name);`, /one literal/],
    [`const A = "Hi"; const f = () => t(A);`, /without msg\(\)/],
    [`const f = () => t("By {who}");`, /no value given for \{who\}/],
    [`import * as i from "./i18n.ts";`, /namespace/],
  ];
  for (const [body, why] of bad) {
    const found = run(body);
    assert.ok(found.some((p) => why.test(p)), `${body} -> ${found.join(" | ") || "nothing"}`);
  }

  const badIt: [string, RegExp][] = [
    [`"By {who}": "Di {chi}"`, /placeholders differ: \{who\} \/ \{chi\}/],
    [`"<b>A</b> x": "A x"`, /tags differ/],
    [`"A": "l'\\"a\\""`, /has a "/],
    [`"A": ""`, /empty/],
    [`"A": \`x\${y}\``, /only "English": "Translation"/],
    [`"{n} vote|{n} votes": "voti"`, /a plural needs/],
    [`"{n} vote|{n} votes": "un voto|voti"`, /placeholders differ/],
  ];
  const use = `const f = () => tn(n, "{n} vote", "{n} votes");`;
  for (const [entry, why] of badIt) {
    const found = run(use, `const c = { ${entry} }; export default c;`);
    assert.ok(found.some((p) => why.test(p)), `${entry} -> ${found.join(" | ") || "nothing"}`);
  }
  const twice = (it: string) => i18nProblems({ "src/locales/it/a.ts": IT, "src/locales/it/b.ts": `export default { "Hi": "${it}" };` });
  assert.deepEqual(twice("Ciao"), []);
  assert.match(twice("Salve")[0], /^src\/locales\/it\/b\.ts:1 {2}"Hi" {2}conflicting duplicate: "Salve" here, "Ciao" at src\/locales\/it\/a\.ts:1$/);

  const missingInFr = i18nProblems({
    "src/locales/it/a.ts": `export default { "Hi": "Ciao", "OnlyIt": "Solo IT" };`,
    "src/locales/fr/a.ts": `export default { "Hi": "Salut" };`,
  });
  assert.ok(missingInFr.some((p) => /"OnlyIt".*missing in fr/.test(p)), missingInFr.join(" | "));

  const frZeroPlural = i18nProblems({
    "src/locales/fr/a.ts": `export default { "{n} vote|{n} votes": "un vote|{n} votes" };`,
    "src/a.ts": `import { tn } from "./i18n.ts";\nconst f = () => tn(0, "{n} vote", "{n} votes");`,
  });
  assert.ok(frZeroPlural.some((p) => /zero-plural \(fr selects "one" for 0\)/.test(p)), frZeroPlural.join(" | "));
});
