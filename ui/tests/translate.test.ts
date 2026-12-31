import "./webContainerFixtures.ts"; // first: this build's heavy keys and pins (TASK-124), read when translate.ts is imported
import { test } from "node:test";
import assert from "node:assert/strict";
import { detectLang } from "../src/translate.ts";
import { CD, containerState, FILES, KEYS as IDS, inPage, node, pageSession, STATES } from "./webContainerFixtures.ts";

test("detectLang tells the supported languages apart and declines short or unclear text", () => {
  assert.equal(detectLang("Oggi sono andato al mare e non c'era nessuno, anche perché pioveva"), "it");
  assert.equal(detectLang("The weather is nice and you should come with us, but not today"), "en");
  assert.equal(detectLang("Hoy hace mucho calor y no hay nadie en la playa porque está lloviendo"), "es");
  assert.equal(detectLang("Ich habe heute keine Zeit, aber das ist nicht schlimm und sie kommt auch"), "de");
  assert.equal(detectLang("Je pense que les gens sont pas prêts pour une vraie liberté sur internet"), "fr");
  assert.equal(detectLang("Eu não sei se você está muito ocupado, mas isso foi também bom"), "pt");
  assert.equal(detectLang("I wonder if there's anything important happening in the world today ..."), "en");
  assert.equal(detectLang("Hallo, sonst noch deutsche hier?"), "de");
  assert.equal(detectLang("Zumindest ich jetzt"), "de");
  assert.equal(detectLang("i will fix"), "en");
  assert.equal(detectLang("is fixed i thnk"), "en");
  assert.equal(detectLang("Looks like it's holding"), "en");
  assert.equal(detectLang("grazie mille"), "it");
  assert.equal(detectLang("ciao"), null);
  assert.equal(detectLang("#freenet 🚀"), null);
});

// TASK-142
test("detectLang reads everyday Brazilian Portuguese, and does not take its neighbours for it", () => {
  const cases: [string, string][] = [
    ["Como faço pra mudar a foto do perfil?", "pt"],
    ["Quem quer testar comigo?", "pt"],
    ["Parabéns pelo trabalho!", "pt"],
    ["Obrigada pela ajuda", "pt"],
    ["Valeu demais, irmão", "pt"],
    ["Mon fils est né", "fr"],
    ["Me gusta el pelo corto", "es"],
    ["Salvo per un pelo", "it"],
    ["We visited São Paulo", "en"],
  ];
  for (const [text, lang] of cases) assert.equal(detectLang(text), lang, text);
});

// TASK-124 test-2: at a custom domain each language is a container fetched over the node's WebSocket on Translate.
// This build: it is published and pinned, es and de published only, fr pinned only, pt neither.
test("custom domain: a language is offered only with both its key and its pin, and stays offered when a load failed", async () => {
  const nav = globalThis.navigator as { deviceMemory?: number };
  await inPage(CD, async () => {
    const t: typeof import("../src/translate.ts") = await pageSession("translate.ts");
    assert.deepEqual(t.availableLangs(), ["en", "it"]);
    Object.defineProperty(nav, "deviceMemory", { value: 1, configurable: true });
    assert.deepEqual(t.availableLangs(), ["en"]);
    delete nav.deviceMemory;

    node.reset();
    node.states.set(IDS.assets, STATES.assets);
    await assert.rejects(t.translateText("hola", "es", "en"), /^Error: Translation is not available here: no fingerprint pinned in this version of Radica$/);
    await assert.rejects(t.translateText("hello", "en", "fr"), /^Error: Translation is not available here: not published for this version of Radica$/);
    assert.deepEqual(node.gets, [IDS.assets]); // the engine, once; no unpinned language asked for
    node.states.set(IDS["lang-it"], containerState({ ...FILES["lang-it"], "registry.json": '{"iten":{}}' }));
    await assert.rejects(t.translateText("ciao", "it", "en"), /^Error: Translation is not available here: files do not match this Radica version$/);
    assert.deepEqual(t.availableLangs(), ["en", "it"]); // TASK-174: a language that failed stays, to be retried
  });

  // nor does the engine's container failing take the languages away
  node.reset();
  await inPage(CD, async () => {
    const t: typeof import("../src/translate.ts") = await pageSession("translate.ts");
    await assert.rejects(t.translateText("ciao", "it", "en"), /Translation is not available here: client error: missing contract/);
    assert.deepEqual(t.availableLangs(), ["en", "it"]);
  });
  assert.deepEqual(node.gets, [IDS.assets]);
});

// TASK-139: the library reads window.Worker when imported and drops the integrity hashes only without a window.
const g = globalThis as Record<string, any>;
let broken: "event" | "initialize" | null = null; // how the next workers fail to start
let workers = 0;
g.Worker = class {
  answer!: (ev: unknown) => void;
  constructor() {
    workers++;
  }
  addEventListener(type: string, f: (ev: unknown) => void) {
    if (type === "message") this.answer = f;
    if (type === "error" && broken === "event") setTimeout(() => f({ type: "error" }), 1); // a script that did not load: no message
  }
  postMessage({ id, name, args }: { id: number; name: string; args: any[] }) {
    if (broken === "event") return; // a dead worker never answers
    if (broken === "initialize" && name === "initialize") return void setTimeout(() => this.answer({ data: { id, error: { message: "no wasm" } } }), 1);
    const result = name === "translate" ? args[0].texts.map((t: { text: string }) => ({ target: { text: `T:${t.text}` } })) : name === "hasTranslationModel" ? false : undefined;
    setTimeout(() => this.answer({ data: { id, result } }), 1);
  }
  terminate() {}
};
g.window = { Worker: g.Worker };
await import("@browsermt/bergamot-translator/translator.js");
delete g.window;

/** A new page session at `href` whose node or dev server answers for it, es and de. `down`: how a language's
 * registry.json (or, for "models", every model file) fails; `asked`: the languages whose registry.json was requested. */
async function langPage(href: string, fn: (t: typeof import("../src/translate.ts"), down: Record<string, () => Response>, asked: string[]) => Promise<void>) {
  const down: Record<string, () => Response> = {};
  const asked: string[] = [];
  const realFetch = g.fetch;
  g.document = { baseURI: href, addEventListener() {} };
  g.fetch = async (url: string) => {
    if (!url.endsWith("/registry.json")) return down.models?.() ?? new Response("bytes");
    const l = ["it", "es", "de"].find((c) => url.includes(`/${IDS[`lang-${c}` as "lang-it"]}/`) || url.includes(`/translation-models/${c}/`))!;
    asked.push(l);
    const files = { model: { name: "m.bin", expectedSha256Hash: "00" }, lex: { name: "l.bin", expectedSha256Hash: "00" }, vocab: { name: "v.spm", expectedSha256Hash: "00" } };
    return down[l]?.() ?? Response.json({ [`${l}en`]: files, [`en${l}`]: files });
  };
  try {
    await inPage(href, async () => fn(await pageSession("translate.ts"), down, asked));
  } finally {
    g.fetch = realFetch;
    delete g.document;
  }
}
const GW = "http://127.0.0.1:7509/v1/contract/web/APP/";
const reject = (): never => {
  throw new TypeError("fetch failed");
};
const FAILURES: Record<string, () => Response> = { "HTTP 504": () => new Response("", { status: 504 }), "request rejected": reject, "HTML page": () => new Response("<!doctype html>"), "no models": () => Response.json({}) };

for (const [name, fail] of Object.entries(FAILURES))
  test(`gateway: a language that did not load (${name}) is named, and asked again at the next Translate`, () =>
    langPage(GW, async (t, down, asked) => {
      down.it = fail;
      await assert.rejects(t.translateText("ciao", "it", "en"), /^Error: the Italiano models could not be loaded from the Freenet node\. Try again in a moment\.$/);
      asked.length = 0;
      assert.equal(await t.translateText("hola", "es", "en"), "T:hola");
      assert.deepEqual(asked, ["es"]); // nothing asked of Italian
      delete down.it;
      assert.equal(await t.translateText("ciao", "it", "en"), "T:ciao");
      assert.equal(await t.translateText("hi", "en", "it"), "T:hi");
      assert.deepEqual(asked, ["es", "it"]); // once loaded, kept
    }));

test("gateway: two translations at once share a request, a pair needs both languages, a model file is retried", () =>
  langPage(GW, async (t, down, asked) => {
    down.es = FAILURES["HTTP 504"];
    await assert.rejects(t.translateText("ciao", "it", "es"), /the Español models could not be loaded/);
    delete down.es;
    asked.length = 0;
    assert.deepEqual(await Promise.all([t.translateText("ciao", "it", "es"), t.translateText("hola", "es", "it")]), ["T:ciao", "T:hola"]);
    assert.deepEqual(asked, ["es"]);
    down.models = reject;
    await assert.rejects(t.translateText("hallo", "de", "en"), /Could not fetch .*m\.bin/);
    delete down.models;
    assert.equal(await t.translateText("hallo", "de", "en"), "T:hallo");
  }));

test("dev server: a language not downloaded names the script to run, and works once downloaded", () =>
  langPage("http://localhost:5173/", async (t, down) => {
    down.it = FAILURES["HTML page"];
    await assert.rejects(t.translateText("ciao", "it", "en"), /^Error: no Italiano models here: run node ui\/scripts\/fetch-translation-models\.mjs it$/);
    delete down.it;
    assert.equal(await t.translateText("ciao", "it", "en"), "T:ciao");
  }));

test("a browser set to pt-BR reads in Portuguese", () =>
  langPage("http://localhost:5173/", async (t) => {
    Object.defineProperty(globalThis.navigator, "language", { value: "pt-BR", configurable: true });
    try {
      assert.equal(t.readerLang(), "pt");
    } finally {
      delete (globalThis.navigator as { language?: string }).language;
    }
  }));

test("custom domain: a language is translated from the blob: files of its container", async () => {
  node.reset();
  for (const c of ["assets", "lang-it"] as const) node.states.set(IDS[c], STATES[c]);
  await inPage(CD, async () => {
    const t: typeof import("../src/translate.ts") = await pageSession("translate.ts");
    assert.equal(await t.translateText("ciao", "it", "en"), "T:ciao");
  });
});

// TASK-174: the library leaves the request of a worker that cannot start pending for ever
for (const how of ["event", "initialize"] as const)
  test(`a translation worker that does not start (${how}) rejects every waiting text, and the next Translate starts another`, () =>
    langPage(GW, async (t) => {
      const warn = console.warn;
      console.warn = () => {};
      try {
        broken = how;
        workers = 0;
        for (let i = 0; i < 2; i++) {
          const both = await Promise.allSettled([t.translateText("ciao", "it", "en"), t.translateText("mare", "it", "en")]);
          assert.deepEqual(both.map((r) => String((r as PromiseRejectedResult).reason)), Array(2).fill("Error: the translation engine could not be loaded"));
        }
        const before = workers;
        broken = null;
        assert.equal(await t.translateText("ciao", "it", "en"), "T:ciao");
        assert.equal(workers, before + 1);
        await new Promise((r) => setTimeout(r, 20)); // a late error of a dead worker does not drop the new engine
        assert.equal(await t.translateText("mare", "it", "en"), "T:mare");
        assert.equal(workers, before + 1);
      } finally {
        broken = null;
        console.warn = warn;
      }
    }));

test("custom domain: translationRetry downloads again what failed and nothing else; refused languages get none", async () => {
  node.reset();
  node.states.set(IDS.assets, STATES.assets);
  await inPage(CD, async () => {
    const t: typeof import("../src/translate.ts") = await pageSession("translate.ts");
    await assert.rejects(t.translateText("ciao", "it", "en"), /missing contract/);
    node.states.set(IDS["lang-it"], STATES["lang-it"]);
    await assert.rejects(t.translateText("ciao", "it", "en"), /missing contract/); // without Retry: no new download
    assert.deepEqual(node.gets, [IDS.assets, IDS["lang-it"]]);
    await t.translationRetry("it", "en")!();
    assert.equal(await t.translateText("ciao", "it", "en"), "T:ciao");
    assert.deepEqual(node.gets, [IDS.assets, IDS["lang-it"], IDS["lang-it"]]);
    assert.equal(t.translationRetry("en", "fr"), undefined); // not published
    assert.equal(t.translationRetry("es", "it"), undefined); // es is not pinned
  });
});
