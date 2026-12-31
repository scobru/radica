// On-device post translation with Bergamot (Mozilla's Firefox Translations engine, WebAssembly). The engine lives in
// radica-assets; the models (~22 MB per direction) live in one web container per language, radica-lang-<code>, holding
// <code>→en and en→<code> (other pairs go through English). Nothing is downloaded until someone presses Translate.
// Off the gateway (dev server) they come from ui/translation-models; shortcut: Electron has none, ship them if it needs it.
// At a custom domain the engine and each language needed are downloaded over the node's WebSocket (heavyAssets.ts).
import { t } from "./i18n.ts";
import { clearHeavyFailure, ensureHeavy, heavyAvailable, heavyBlobUrl, heavyReason, heavyUrl, type HeavyContainer } from "./heavyAssets.ts";
import { safeStorage } from "./storage.ts";
import { atCustomDomain } from "./nodeAddress.ts";

declare const __RADICA_LANG_KEYS__: Record<string, string>;

export const LANGS: Record<string, string> = { en: "English", it: "Italiano", es: "Español", de: "Deutsch", fr: "Français", pt: "Português" };

// Words frequent in one language and rare in the others (shared ones like "que", "la", "con" left out)
const STOP: [string, Set<string>][] = Object.entries({
  en: "the and is are you that this with have not was but what if there it of to be they we my your from about just isn hello thanks here anyone someone today know think really yes will like would could should can been has how why who",
  it: "che non per sono della gli anche questo più ho sei perché nel alla il di è ma mi ci cosa questa quando ancora tutto ciao grazie sto poi già bene oggi qualcuno tutti siamo siete hanno",
  es: "el los las por pero más muy está también hay porque del yo es eso esto nada tengo ya hola gracias soy estoy eres tiene bueno aquí alguien hoy",
  de: "der die und das ist nicht ich ein eine mit auch auf sie zu wir aber haben sind noch nur dass hallo jetzt schon sonst mal doch gibt bin bist ihr euch uns mein dein kein keine gut danke heute",
  fr: "les et est des une pas pour dans sur avec je ce vous du au mais nous très aussi rien bonjour merci suis ici oui salut ça êtes sommes avez",
  pt: "não os em é você está muito uma isso mas foi também eu ele ela agora ainda olá obrigado sou estou aqui alguém hoje tem bom vocês já tá tô pra quem obrigada valeu parabéns meu minha só até então estão tudo faço demais gostei pessoal boa quero",
}).map(([k, v]) => [k, new Set(v.split(" "))]);

/** The post's language among LANGS, or null when it is too short or unclear to tell. */
export function detectLang(text: string): string | null {
  const words = text.toLowerCase().match(/\p{L}+/gu);
  if (!words || words.length < 2) return null;
  const scores = STOP.map(([lang, stop]) => {
    let n = 0;
    for (let i = 0; i < words.length; i++) if (stop.has(words[i])) n++;
    return [lang, n] as const;
  });
  scores.sort((a, b) => b[1] - a[1]);
  const [[lang, best], [, next]] = scores;
  // a short text (a quick comment) may hold only one listed word: enough when no other language has any
  const enough = best >= 2 || (best === 1 && words.length >= 2 && words.length <= 6);
  return enough && best > next ? lang : null;
}

const LANG_KEYS: Record<string, string> = typeof __RADICA_LANG_KEYS__ === "object" ? __RADICA_LANG_KEYS__ : {};
const gateway = () => (typeof location === "undefined" ? null : /^(.*\/contract\/web\/)[^/]+\//.exec(location.href)?.[1] ?? null);

let cachedGw: string | null | undefined;
let cachedAvail: string[] = [];

/** Languages we can translate between here: on the gateway, English plus those with a published radica-lang; at a
 * custom domain, those also pinned in this build (with the engine's container), a failed load included: it can be retried. */
export function availableLangs(): string[] {
  if (atCustomDomain()) return ["en", ...(heavyAvailable("assets") ? Object.keys(LANG_KEYS).filter((l) => LANGS[l] && heavyAvailable(`lang-${l}`)) : [])];
  const gw = gateway();
  if (gw !== cachedGw) {
    cachedGw = gw;
    cachedAvail = gw ? ["en", ...Object.keys(LANG_KEYS).filter((l) => LANG_KEYS[l] && LANGS[l])] : Object.keys(LANGS);
  }
  return cachedAvail;
}

/** Storage key of the language the reader picked on the Identity page. */
export const READER_LANG_KEY = "radica_lang";

/** The reader's language (their pick, else the browser's), when we can translate into it; otherwise English. */
export function readerLang(): string {
  const l = (safeStorage.getItem(READER_LANG_KEY) || (typeof navigator === "undefined" ? "en" : navigator.language) || "en").slice(0, 2).toLowerCase();
  return availableLangs().includes(l) ? l : "en";
}

/** Whether to offer Translate on a post: its language is known, available, and not the reader's. */
export function translatableFrom(text: string): string | null {
  const from = detectLang(text);
  return from && from !== readerLang() && availableLangs().includes(from) ? from : null;
}

type Registry = { from: string; to: string; files: Record<string, { name: string; expectedSha256Hash: string }> }[];

/** Models of the languages loaded so far. The library reads this same array on every new lookup, so it sees later ones. */
const models: Registry = [];
const langLoads = new Map<string, Promise<void>>();

/**
 * Adds a language's models, with absolute file URLs: on the gateway from its radica-lang container; at a custom domain
 * from its blob: URLs; elsewhere from the models downloaded into ui/translation-models (served by the dev server;
 * Mozilla's bucket allows no browser downloads). Throws when there are none.
 */
async function readLang(l: string): Promise<void> {
  const gw = gateway();
  const base = atCustomDomain() ? null : gw ? `${gw}${LANG_KEYS[l]}/` : new URL(`translation-models/${l}/`, document.baseURI).href;
  const url = (name: string) => (base === null ? heavyBlobUrl(`lang-${l}`, name) : `${base}${name}`);
  const res = await fetch(url("registry.json")!, { credentials: "omit" });
  if (!res.ok) throw new Error(`registry.json: HTTP ${res.status}`);
  const reg: Record<string, Registry[number]["files"]> = await res.json(); // the dev server answers a missing one with the app's page
  const out: Registry = [];
  for (const [pair, files] of Object.entries(reg)) {
    const [from, to] = [pair.slice(0, 2), pair.slice(2, 4)];
    if (!LANGS[from] || !LANGS[to]) continue;
    const abs = Object.fromEntries(Object.entries(files).map(([part, f]) => [part, { ...f, name: url(`${pair}/${f.name}`) ?? "" }]));
    if (Object.values(abs).some((f) => !f.name)) continue; // a model file missing from its container
    out.push({ from, to, files: abs });
  }
  if (!out.length) throw new Error("registry.json: no usable models");
  models.push(...out);
}

/** Loads a language's models once; a failure is not kept, so the next Translate asks again. */
function loadLang(l: string): Promise<void> {
  let p = langLoads.get(l);
  if (!p) {
    p = readLang(l).catch((cause: unknown) => {
      langLoads.delete(l);
      throw new Error(
        gateway() || atCustomDomain()
          ? t("the {lang} models could not be loaded from the Freenet node. Try again in a moment.", { lang: LANGS[l] })
          : `no ${LANGS[l]} models here: run node ui/scripts/fetch-translation-models.mjs ${l}`,
        { cause },
      );
    });
    langLoads.set(l, p);
  }
  return p;
}

let translator: Promise<{ translate: (r: { from: string; to: string; text: string; html: boolean }) => Promise<{ target: { text: string } }> }> | null = null;

/** At a custom domain the worker's engine files are blob: URLs, which cannot be a base: the worker gets this one, and its
 * fetch and importScripts map it to them. */
const HEAVY_BASE = "https://radica-heavy.invalid/translate/";
const ENGINE = ["translator-worker.js", "bergamot-translator-worker.js", "bergamot-translator-worker.wasm"];

/** The worker boot script: where the engine is, and at a custom domain the blob: URLs standing for that place. */
function workerBoot(): string {
  if (!atCustomDomain()) return `self.__bergamotBase=${JSON.stringify(new URL(heavyUrl("translate/"), document.baseURI).href)};`;
  const map = Object.fromEntries(ENGINE.map((f) => [HEAVY_BASE + f, heavyBlobUrl("assets", `translate/${f}`) ?? missingEngine(f)]));
  // in a function: top-level names here would clash with the engine scripts' own
  return `(()=>{const m=${JSON.stringify(map)},f=self.fetch.bind(self),i=self.importScripts.bind(self);` +
    `self.fetch=(u,o)=>f(m[String(u)]??u,o);self.importScripts=(...u)=>i(...u.map((x)=>m[String(x)]??x));})();` +
    `self.__bergamotBase=${JSON.stringify(HEAVY_BASE)};`;
}
const missingEngine = (f: string): never => {
  throw new Error(`translate/${f} missing from its container`);
};

function getTranslator() {
  return (translator ??= (async () => {
    const { BatchTranslator, TranslatorBacking } = await import("@browsermt/bergamot-translator/translator.js");
    // The app runs in an opaque-origin iframe: a worker must come from a blob: URL, which then loads the engine by
    // absolute URL (vite.config.ts rewrites the worker to read self.__bergamotBase).
    const boot = URL.createObjectURL(new Blob([`${workerBoot()}importScripts(self.__bergamotBase+"translator-worker.js");`], { type: "text/javascript" }));
    class RadicaBacking extends TranslatorBacking {
      async loadModelRegistery() {
        return models;
      }
      loadWorker() {
        const Real = globalThis.Worker;
        globalThis.Worker = class extends Real {
          constructor() {
            super(boot);
          }
        };
        try {
          return super.loadWorker(); // creates its Worker synchronously, before its first await
        } finally {
          globalThis.Worker = Real;
        }
      }
    }
    const options = { pivotLanguage: "en", downloadTimeout: 0 };
    // The library only reports a worker that cannot start and leaves its requests pending: reject them, and start over
    // with a new engine at the next Translate.
    let fail!: (err: Error) => void;
    const failed = new Promise<never>((_, reject) => (fail = reject));
    failed.catch(() => {}); // no translation may be waiting
    let dead = false;
    const onerror = (cause: unknown) => {
      if (dead) return; // a late second error must not drop the engine that replaced this one
      dead = true;
      console.warn("[Translate] The translation worker failed:", cause);
      fail(new Error(t("the translation engine could not be loaded"), { cause }));
      translator = null;
      Promise.resolve(engine.delete()).catch(() => {}); // async in the library; a worker that never started cannot be terminated
    };
    // onerror is not in the backing's `options`: they are posted to the worker, and a function cannot be
    const backing = Object.assign(new RadicaBacking(options), { onerror });
    const engine = new BatchTranslator({ ...options, onerror }, backing);
    return { translate: (r: Parameters<typeof engine.translate>[0]) => Promise.race([engine.translate(r), failed]) };
  })().catch((err) => {
    translator = null;
    throw err;
  }));
}

const containersFor = (from: string, to: string): HeavyContainer[] =>
  ["assets", ...[from, to].filter((l) => l !== "en").map((l): HeavyContainer => `lang-${l}`)];

/** What a Retry button runs before translating again: forgets the failed downloads (the next `translateText` loads them),
 * or undefined when one of them can never be had here. */
export function translationRetry(from: string, to: string): (() => Promise<void>) | undefined {
  const needed = containersFor(from, to);
  return needed.every((c) => heavyAvailable(c)) ? async () => needed.forEach(clearHeavyFailure) : undefined;
}

/** Plain text translated on this device; the first use downloads the engine and the models it needs. At a custom domain
 * the engine and the languages needed are downloaded first; throws with the reason when one cannot be had. */
export async function translateText(text: string, from: string, to: string): Promise<string> {
  for (const c of containersFor(from, to)) {
    if (!(await ensureHeavy(c))) throw new Error(t("Translation is not available here: {reason}", { reason: String(heavyReason(c)) }));
  }
  // before the library looks a pair up: it keeps a failed lookup for the page session
  await Promise.all([from, to].filter((l) => l !== "en" && availableLangs().includes(l)).map(loadLang));
  const engine = await getTranslator();
  return (await engine.translate({ from, to, text, html: false })).target.text;
}
