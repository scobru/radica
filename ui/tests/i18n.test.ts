import test from "node:test";
import assert from "node:assert/strict";
import { initUiLang, onUiLang, setUiLang, t, tn, uiLang, uiLocale } from "../src/i18n.ts";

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

test("i18n: Automatic follows the browser", async (c) => {
  const own = Object.getOwnPropertyDescriptor(globalThis, "navigator")!;
  c.after(() => Object.defineProperty(globalThis, "navigator", own));
  Object.defineProperty(globalThis, "navigator", { value: { language: "it-CH" }, configurable: true });
  await setUiLang(null);
  assert.equal(uiLang(), "it");
  assert.equal(uiLocale(), "it-CH");
  await setUiLang("en");
  assert.equal(uiLocale(), "en");
  Object.defineProperty(globalThis, "navigator", { value: { language: "fr-FR" }, configurable: true });
  await setUiLang("auto");
  assert.equal(uiLang(), "en");
});
