import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { UI_LANGS } from "../src/i18n.ts";

const TRANSLATED = Object.keys(UI_LANGS).filter((l) => l !== "en").sort();

test("UI_LANGS metadata matches 2-letter call.rs codes and pt-BR default locale", () => {
  assert.deepEqual(Object.keys(UI_LANGS).sort(), ["de", "en", "es", "fr", "it", "pt"]);
  for (const code of Object.keys(UI_LANGS)) {
    assert.match(code, /^[a-z]{2}$/, code);
  }
  assert.equal(UI_LANGS.pt.label, "Português (Brasil)");
  assert.equal(UI_LANGS.pt.locale, "pt-BR");
});

test("all translated catalogues have identical app and guide key sets and no prototype keys", async () => {
  const refApp = (await import("../src/locales/it/index.ts")).default;
  const refGuide = (await import("../src/locales/it/guide.ts")).default;
  const refAppKeys = Object.keys(refApp).sort();
  const refGuideKeys = Object.keys(refGuide).sort();
  assert.equal(refAppKeys.length, 3404);
  assert.equal(refGuideKeys.length, 290);

  for (const lang of TRANSLATED) {
    const app = (await import(`../src/locales/${lang}/index.ts`)).default;
    const guide = (await import(`../src/locales/${lang}/guide.ts`)).default;
    assert.deepEqual(Object.keys(app).sort(), refAppKeys, `${lang} app keys`);
    assert.deepEqual(Object.keys(guide).sort(), refGuideKeys, `${lang} guide keys`);
    for (const bad of ["__proto__", "constructor", "toString"]) {
      assert.equal(Object.hasOwn(app, bad), false, `${lang} app prototype key ${bad}`);
      assert.equal(Object.hasOwn(guide, bad), false, `${lang} guide prototype key ${bad}`);
    }
  }
});

test("loadGuide deduplicates concurrent calls and skips loading in English", async (c) => {
  const counts = { app: 0, guide: 0 };
  const g = globalThis as unknown as { __i18nTestCounts?: typeof counts; __i18nTestRelease?: () => void };
  g.__i18nTestCounts = counts;
  const origDoc = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    value: {
      documentElement: { lang: "en" },
      getElementById: () => ({ matches: () => false, hasAttribute: () => false, childElementCount: 0, textContent: "" }),
    },
    configurable: true,
  });
  c.after(() => {
    delete g.__i18nTestCounts;
    delete g.__i18nTestRelease;
    if (origDoc) Object.defineProperty(globalThis, "document", origDoc);
    else delete (globalThis as { document?: unknown }).document;
  });

  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      if (ctx.parentURL?.endsWith("?guidededup") && spec === "./locales/fr/index.ts") {
        return { url: "data:text/javascript,globalThis.__i18nTestCounts.app++;export default { Guide: 'Guide' };", shortCircuit: true };
      }
      if (ctx.parentURL?.endsWith("?guidededup") && spec === "./locales/fr/guide.ts") {
        return {
          url: "data:text/javascript,globalThis.__i18nTestCounts.guide++;await new Promise((r)=>(globalThis.__i18nTestRelease=r));export default { 'How Radica works': 'Comment fonctionne Radica' };",
          shortCircuit: true,
        };
      }
      if (ctx.parentURL?.endsWith("?guideen") && spec.startsWith("./locales/")) {
        return { url: "data:text/javascript,throw new Error('must not load in English');", shortCircuit: true };
      }
      return next(spec, ctx);
    },
  });
  c.after(() => hooks.deregister());

  const enMod = (await import("../src/i18n.ts?guideen")) as typeof import("../src/i18n.ts");
  await enMod.loadGuide();
  assert.equal(enMod.uiLang(), "en");

  const frMod = (await import("../src/i18n.ts?guidededup")) as typeof import("../src/i18n.ts");
  await frMod.setUiLang("fr");
  const p1 = frMod.loadGuide();
  const p2 = frMod.loadGuide();
  assert.equal(p1, p2);
  while (!g.__i18nTestRelease) await new Promise((r) => setImmediate(r));
  g.__i18nTestRelease();
  await Promise.all([p1, p2]);
  assert.equal(counts.guide, 1);
  assert.equal(frMod.t("How Radica works"), "Comment fonctionne Radica");
});

const DIST_ASSETS = new URL("../dist/assets/", import.meta.url);

test("built locale chunks use shared pure-leaf key tables and match source dictionaries", async (t) => {
  if (!fs.existsSync(DIST_ASSETS)) {
    t.skip("ui/dist has no assets (build first)");
    return;
  }
  const files = fs.readdirSync(DIST_ASSETS);
  const keyAppFile = files.find((f) => /^locale-keys-app-.*\.js$/.test(f));
  const keyGuideFile = files.find((f) => /^locale-keys-guide-.*\.js$/.test(f));
  assert.ok(keyAppFile, "locale-keys-app chunk missing");
  assert.ok(keyGuideFile, "locale-keys-guide chunk missing");

  // Shared key tables are pure leaves (no ES imports, starts directly with the key array).
  for (const kf of [keyAppFile, keyGuideFile]) {
    const code = fs.readFileSync(new URL(kf, DIST_ASSETS), "utf8");
    assert.match(code, /^const \w+=\[/, `${kf} should start with key array`);
    assert.doesNotMatch(code, /\bfrom\s*["']\.|\bimport\s*\(/, `${kf} should not import other chunks`);
  }

  // English entry HTML scripts must not statically import locale-keys chunks.
  for (const html of ["index.html", "call.html"]) {
    const markup = fs.readFileSync(new URL(`../dist/${html}`, import.meta.url), "utf8");
    assert.doesNotMatch(markup, /locale-keys/, `${html} references locale-keys`);
    for (const m of markup.matchAll(/src="\.\/assets\/([^"]+\.js)"/g)) {
      const code = fs.readFileSync(new URL(m[1], DIST_ASSETS), "utf8");
      assert.doesNotMatch(code, /locale-keys/, `${html} entry ${m[1]} imports locale-keys`);
    }
  }

  // Resolve exact built chunk filename for each language from built i18n-*.js.
  const i18nChunk = files.find((f) => /^i18n-.*\.js$/.test(f));
  assert.ok(i18nChunk, "built i18n chunk missing");
  const i18nCode = fs.readFileSync(new URL(i18nChunk, DIST_ASSETS), "utf8");

  for (const lang of TRANSLATED) {
    const re = new RegExp(`${lang}:\\{app:\\(\\)=>\\w+\\(\\(\\)=>import\\("\\./(index-[^"]+\\.js)"\\).*?\\),guide:\\(\\)=>\\w+\\(\\(\\)=>import\\("\\./(guide-[^"]+\\.js)"\\)`);
    const m = re.exec(i18nCode);
    assert.ok(m, `could not locate built chunks for ${lang} in ${i18nChunk}`);
    const [, appChunk, guideChunk] = m;

    const builtApp = (await import(pathToFileURL(new URL(appChunk, DIST_ASSETS).pathname).href)).default as Record<string, string>;
    const builtGuide = (await import(pathToFileURL(new URL(guideChunk, DIST_ASSETS).pathname).href)).default as Record<string, string>;
    const srcApp = (await import(`../src/locales/${lang}/index.ts`)).default as Record<string, string>;
    const srcGuide = (await import(`../src/locales/${lang}/guide.ts`)).default as Record<string, string>;

    assert.equal(Object.getPrototypeOf(builtApp), null, `${lang} built app has null prototype`);
    assert.equal(Object.getPrototypeOf(builtGuide), null, `${lang} built guide has null prototype`);
    assert.deepEqual({ ...builtApp }, srcApp, `${lang} built app matches source`);
    assert.deepEqual({ ...builtGuide }, srcGuide, `${lang} built guide matches source`);
  }
});
