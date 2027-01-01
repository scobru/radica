import "./webContainerFixtures.ts"; // first: this build's heavy keys and pins (TASK-124), read by heavyAssets.ts when imported
import test from "node:test";
import assert from "node:assert/strict";
import { censorTextAndPII, analyzeTextContent } from "../src/moderation.ts";

test("moderation: redacts sensitive PII (Credit Card, IBAN, Email, Codice Fiscale, Phone)", () => {
  // 1. Credit Card
  const ccText = "My card number is 4532-1488-9021-3456 please charge it.";
  const ccRes = censorTextAndPII(ccText);
  assert.equal(ccRes.hasCensoredPII, true);
  assert.ok(ccRes.censoredText.includes("[💳 CARD DATA REDACTED]"));
  assert.ok(!ccRes.censoredText.includes("4532-1488-9021-3456"));
  assert.ok(ccRes.details.includes("Credit card / payment details"));

  // 2. IBAN
  const ibanText = "Send the wire transfer to IT60X0542811101000000123456 immediately.";
  const ibanRes = censorTextAndPII(ibanText);
  assert.equal(ibanRes.hasCensoredPII, true);
  assert.ok(ibanRes.censoredText.includes("[🏦 IBAN REDACTED]"));
  assert.ok(!ibanRes.censoredText.includes("IT60X0542811101000000123456"));
  assert.ok(ibanRes.details.includes("Bank IBAN number"));

  // 3. Email
  const emailText = "Reach out to me at alice.freenet@example.org for inquiries.";
  const emailRes = censorTextAndPII(emailText);
  assert.equal(emailRes.hasCensoredPII, true);
  assert.ok(emailRes.censoredText.includes("[📧 EMAIL REDACTED]"));
  assert.ok(!emailRes.censoredText.includes("alice.freenet@example.org"));
  assert.ok(emailRes.details.includes("Email address"));

  // 4. Italian Codice Fiscale
  const cfText = "My tax identification number is RSSMRA85M01H501Z.";
  const cfRes = censorTextAndPII(cfText);
  assert.equal(cfRes.hasCensoredPII, true);
  assert.ok(cfRes.censoredText.includes("[🪪 TAX ID REDACTED]"));
  assert.ok(!cfRes.censoredText.includes("RSSMRA85M01H501Z"));
  assert.ok(cfRes.details.includes("Tax ID / Codice Fiscale"));

  // 5. Phone numbers
  const phoneText = "Call me directly at +39 349 123 4567 or 06 12345678.";
  const phoneRes = censorTextAndPII(phoneText);
  assert.equal(phoneRes.hasCensoredPII, true);
  assert.ok(phoneRes.censoredText.includes("[📱 PHONE NUMBER REDACTED]"));
  assert.ok(!phoneRes.censoredText.includes("349 123 4567"));
  assert.ok(phoneRes.details.includes("Phone number"));
});

test("moderation: censors profanities and hate speech in Italian and English", () => {
  // Italian profanities
  const itText = "Che cazzo stai dicendo pezzo di merda";
  const itRes = censorTextAndPII(itText);
  assert.equal(itRes.hasCensoredProfanity, true);
  assert.ok(!itRes.censoredText.toLowerCase().includes("cazzo"));
  assert.ok(!itRes.censoredText.toLowerCase().includes("merda"));
  assert.ok(itRes.censoredText.includes("*****"));
  assert.ok(itRes.details.includes("Inappropriate language / profanity"));

  // English profanities
  const enText = "This is fucking bullshit what an asshole";
  const enRes = censorTextAndPII(enText);
  assert.equal(enRes.hasCensoredProfanity, true);
  assert.ok(!enRes.censoredText.toLowerCase().includes("fucking"));
  assert.ok(!enRes.censoredText.toLowerCase().includes("asshole"));
  assert.ok(enRes.censoredText.includes("*******"));
  assert.ok(enRes.details.includes("Inappropriate language / profanity"));
});

test("moderation: preserves safe content and provides correct analyzeTextContent flags", () => {
  const cleanPost = "Radica is an awesome decentralized social network built on Freenet with end-to-end privacy!";
  const cleanRes = censorTextAndPII(cleanPost);
  assert.equal(cleanRes.censoredText, cleanPost);
  assert.equal(cleanRes.hasCensoredPII, false);
  assert.equal(cleanRes.hasCensoredProfanity, false);
  assert.equal(cleanRes.details.length, 0);

  const analysis = analyzeTextContent(cleanPost);
  assert.equal(analysis.isToxic, false);
  assert.equal(analysis.containsPII, false);
  assert.equal(analysis.warnings.length, 0);

  const flaggedPost = "Contact secret@corp.com or I will fuck this up";
  const flaggedAnalysis = analyzeTextContent(flaggedPost);
  assert.equal(flaggedAnalysis.isToxic, true);
  assert.equal(flaggedAnalysis.containsPII, true);
  assert.equal(flaggedAnalysis.warnings.length, 2);
  assert.ok(flaggedAnalysis.warnings.includes("Email address"));
  assert.ok(flaggedAnalysis.warnings.includes("Inappropriate language / profanity"));
});

test("moderation: leaves links and room invite fragments alone even when keys contain long hex/digit runs", () => {
  const url = "https://www.yahoo.com/news/world/articles/black-october-why-bugs-discovered-180131955.html";
  const res = censorTextAndPII(`${url} e www.example.com/a/1234567890123`);
  assert.equal(res.hasCensoredPII, false);
  assert.equal(res.censoredText, `${url} e www.example.com/a/1234567890123`);
  // a bare number next to a link is still redacted
  assert.ok(censorTextAndPII(`${url} chiama 349 123 4567`).censoredText.includes("[📱 PHONE NUMBER REDACTED]"));
  const bareInvite = `#join_room=privroom_123&key=${"1234567890abcdef".repeat(4)}&name=fuck`;
  const inviteRes = censorTextAndPII(`Join ${bareInvite}`);
  assert.equal(inviteRes.hasCensoredPII, false);
  assert.equal(inviteRes.hasCensoredProfanity, false);
  assert.equal(inviteRes.censoredText, `Join ${bareInvite}`);
});

test("personal data is listed for the author's warning; bad words are not", async () => {
  const { personalDataIn } = await import("../src/moderation.ts");
  assert.deepEqual(personalDataIn("write me at alice@example.org, you idiota"), ["Email address"]);
  assert.deepEqual(personalDataIn("che cazzo"), []);
});

test("moderation: index.html provides a single header refresh button for blocklists and moderation", async () => {
  const { readFileSync } = await import("node:fs");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.match(html, /id="blocklists-refresh-btn"/, "blocklists modal must have a header refresh button");
  assert.doesNotMatch(html, /id="mod-refresh-btn"/, "duplicate queue refresh button should not exist");
});

import { checkUploadImage, NSFW_BLOCK, NSFW_GIF_NO_BLUR } from "../src/moderation.ts";

test("checkUploadImage: blocks at NSFW_BLOCK and above, passes below, fails closed", async () => {
  const img = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const stub = (r: { score: number; unverified?: boolean } | Error) => async () => {
    if (r instanceof Error) throw r;
    return { isNSFW: r.score >= 0.5, label: "x", ...r };
  };
  assert.equal(NSFW_BLOCK, 0.8);
  assert.deepEqual(await checkUploadImage(img, stub({ score: 0.9 })), { block: "Image flagged for adult content.", score: 0.9 });
  assert.equal((await checkUploadImage(img, stub({ score: 0.8 }))).block, "Image flagged for adult content.");
  assert.deepEqual(await checkUploadImage(img, stub({ score: 0.3 })), { block: null, score: 0.3 });
  assert.match((await checkUploadImage(img, stub({ score: 0, unverified: true }))).block ?? "", /scanner is unavailable/);
  assert.match((await checkUploadImage(img, stub(new Error("model missing")))).block ?? "", /scanner is unavailable/);
});

test("checkUploadImage: a lower limit refuses from there on with its own reason, and changes nothing else", async () => {
  const img = new Blob([new Uint8Array([1])], { type: "image/gif" });
  const at = async (score: number, limit?: number, unverified?: boolean) => (await checkUploadImage(img, async () => ({ isNSFW: false, label: "", score, unverified }), limit)).block;
  assert.equal(await at(0.59, NSFW_GIF_NO_BLUR), null);
  assert.match((await at(0.6, NSFW_GIF_NO_BLUR))!, /may be sensitive/);
  assert.match((await at(0.79, NSFW_GIF_NO_BLUR))!, /may be sensitive/);
  assert.match((await at(0.8, NSFW_GIF_NO_BLUR))!, /adult content/);
  assert.match((await at(0, NSFW_GIF_NO_BLUR, true))!, /cannot be verified/);
  assert.equal(await at(0.79), null); // photos and posts as before
});

// ---- TASK-124 test-2: at a custom domain the filter's files come over the node's WebSocket; any failure fails closed ----
import { CD, containerState, FILES, KEYS as IDS, inPage, node, pageSession, STATES } from "./webContainerFixtures.ts";

test("custom domain: getModerator() is null and uploads are blocked when the filter or LiteRT cannot be had", async () => {
  const g = globalThis as { __radicaFilterWasm?: unknown };
  const img = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
  const cases: [string, () => void, string[]][] = [
    // the filter does not match its pin: LiteRT is not even downloaded
    ["filter swapped", () => (node.states.set(IDS.filter, containerState({ ...FILES.filter, "moderation/model/moderator.tflite": "other model" })), node.states.set(IDS.litert, STATES.litert)), [IDS.filter]],
    // the filter is fine, LiteRT does not match its pin
    ["litert swapped", () => (node.states.set(IDS.filter, STATES.filter), node.states.set(IDS.litert, containerState({ ...FILES.litert, "moderation/litert/litert_wasm_internal.js": "evil()" }))), [IDS.filter, IDS.litert]],
    // LiteRT is not on the node
    ["litert missing", () => node.states.set(IDS.filter, STATES.filter), [IDS.filter, IDS.litert]],
  ];
  for (const [what, setup, gets] of cases) {
    node.reset();
    setup();
    delete g.__radicaFilterWasm;
    const m: typeof import("../src/moderation.ts") = await pageSession("moderation.ts");
    await inPage(CD, async () => {
      assert.equal(await m.getModerator(), null, what);
      assert.equal(g.__radicaFilterWasm, undefined, `${what}: the loader never started`);
      assert.deepEqual(await m.analyzeImageFile(img), { isNSFW: false, score: 0, label: "Unmoderated", unverified: true }, what);
      assert.match((await m.checkUploadImage(img)).block ?? "", /cannot be verified/, what);
      assert.equal(await m.getModerator(), null, `${what}: still null, not cached as a moderator`);
    });
    assert.deepEqual(node.gets, gets, `${what}: one download each per page session`);
  }
});

// ---- TASK-174: Retry loads the scanner again ----
import { register } from "node:module";

// the package, replaced: `Moderator.load` is what each test sets
register("data:text/javascript," + encodeURIComponent(`export const resolve = (s, c, next) =>
  s === "@desert-ant-labs/moderator" ? { url: "data:text/javascript,export const Moderator = { load: (o) => globalThis.__loadModerator(o) };", shortCircuit: true } : next(s, c);`));
const G = globalThis as Record<PropertyKey, any>;
const LITERT = Symbol.for("ai.desertant.litert.state");
const PIC = new Blob([new Uint8Array([1, 2, 3])], { type: "image/png" });
const scanner = { analyze: async () => ({ score: 0.1, isNSFW: false, regions: {} }) };

/** A page session with `load` as the package's loader; `calls`: the options of each load. */
async function scannerPage(href: string, load: (o: unknown, n: number) => Promise<unknown>, fn: (m: typeof import("../src/moderation.ts"), calls: unknown[]) => Promise<void>) {
  const calls: unknown[] = [];
  const saved = { document: G.document, createImageBitmap: G.createImageBitmap, warn: console.warn };
  G.document = { baseURI: href, addEventListener() {} };
  G.createImageBitmap = async () => ({ close() {} });
  G.__loadModerator = (o: unknown) => load(o, calls.push(o));
  console.warn = () => {};
  try {
    const m = await pageSession("moderation.ts");
    await inPage(href, () => fn(m, calls));
  } finally {
    G.document = saved.document;
    G.createImageBitmap = saved.createImageBitmap;
    console.warn = saved.warn;
    delete G.__loadModerator;
    delete G[LITERT];
    delete G.Module;
  }
}
const DEV = "http://localhost:5173/";

test("retry: a failed load is kept until Retry, two presses share one load, and the picture is scanned again", async () => {
  let up = false;
  await scannerPage(DEV, async () => {
    if (!up) throw new Error("offline");
    return scanner;
  }, async (m, calls) => {
    const { block, retry } = await m.checkUploadImage(PIC);
    assert.match(block ?? "", /cannot be verified/);
    assert.equal(retry, m.retryModerator);
    assert.equal(calls.length, 2); // own files, then the default download
    up = true;
    assert.match((await m.checkUploadImage(PIC)).block ?? "", /cannot be verified/); // in the background: no new load
    assert.equal(calls.length, 2);
    up = false;
    assert.equal(await retry!(), false); // still down: closed, and Retry offered again
    const again = await m.checkUploadImage(PIC);
    assert.match(again.block ?? "", /cannot be verified/);
    up = true;
    calls.length = 0;
    assert.deepEqual(await Promise.all([again.retry!(), again.retry!()]), [true, true]);
    assert.equal(calls.length, 1);
    assert.deepEqual(await m.checkUploadImage(PIC), { block: null, score: 0.1 });
    assert.equal(await m.retryModerator(), true); // loaded: kept
    assert.equal(calls.length, 1);
  });
});

test("retry: a rejected LiteRT start is cleared before each load, a good one is kept", async () => {
  const seen: unknown[] = [];
  // as the package does: the state keeps the promise, whatever it became
  let up = false;
  await scannerPage(DEV, async () => {
    const s = (G[LITERT] ??= {});
    seen.push(s.ready);
    s.ready ??= up ? Promise.resolve("litert") : Promise.reject(new Error("litert"));
    await s.ready;
    return scanner;
  }, async (m) => {
    assert.equal(await m.getModerator(), null);
    up = true;
    assert.equal(await m.retryModerator(), true);
    assert.deepEqual(seen, [undefined, undefined, undefined]);
  });

  // LiteRT fine, the model file missing: LiteRT refuses to load twice, so its promise must stay
  const ready = Promise.resolve("litert");
  let model = false;
  await scannerPage(DEV, async () => {
    G[LITERT] ??= { ready };
    if (!model) throw new Error("no model");
    return scanner;
  }, async (m) => {
    assert.equal(await m.getModerator(), null);
    assert.equal(G[LITERT].ready, ready);
    model = true;
    assert.equal(await m.retryModerator(), true);
    assert.equal(G[LITERT].ready, ready);
  });
});

test("retry: at a custom domain it downloads again only the container that failed", async () => {
  node.reset();
  node.states.set(IDS.filter, STATES.filter);
  await scannerPage(CD, async () => scanner, async (m, calls) => {
    const { retry } = await m.checkUploadImage(PIC);
    assert.ok(retry);
    node.states.set(IDS.litert, STATES.litert);
    assert.match((await m.checkUploadImage(PIC)).block ?? "", /cannot be verified/);
    assert.deepEqual(node.gets, [IDS.filter, IDS.litert]); // not by itself
    assert.deepEqual(await Promise.all([retry!(), retry!()]), [true, true]);
    assert.deepEqual(node.gets, [IDS.filter, IDS.litert, IDS.litert]);
    assert.equal(calls.length, 1);
    assert.equal((await m.checkUploadImage(PIC)).block, null);
  });
});

test("retry: not offered on a flagged or passed picture, nor where the scanner can never load", async () => {
  const flagged = async () => ({ isNSFW: true, score: 0.95, label: "x" });
  assert.equal("retry" in (await checkUploadImage(PIC, flagged)), false);
  const nav = globalThis.navigator as { deviceMemory?: number };
  Object.defineProperty(nav, "deviceMemory", { value: 1, configurable: true });
  try {
    await inPage(CD, async () => {
      const res = await checkUploadImage(PIC);
      assert.match(res.block ?? "", /cannot be verified/);
      assert.equal(res.retry, undefined);
    });
  } finally {
    delete nav.deviceMemory;
  }
});

// ---- TASK-185: a GIF is scanned on several frames ----
test("sampleFrames: first to last, evenly, at most six, no frame twice", async () => {
  const { sampleFrames } = await import("../src/moderation.ts");
  assert.deepEqual(sampleFrames(0), []);
  assert.deepEqual(sampleFrames(1), [0]);
  assert.deepEqual(sampleFrames(2), [0, 1]);
  assert.deepEqual(sampleFrames(6), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(sampleFrames(101), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(sampleFrames(10, 1), [0]);
  for (let n = 2; n < 200; n++) {
    const s = sampleFrames(n);
    assert.equal(new Set(s).size, Math.min(n, 6), `${n}`);
    assert.deepEqual([s[0], s.at(-1)], [0, n - 1], `${n}`);
  }
});

test("a GIF takes the worst of its frames, stops at a blocked one, and fails closed when it cannot be decoded", async () => {
  const GIF = new Blob([new Uint8Array([1])], { type: "image/gif" });
  let scores: number[] = [], seen: number[] = [], open = 0, broken = false;
  G.ImageDecoder = class {
    tracks = { ready: Promise.resolve(), selectedTrack: { frameCount: scores.length } };
    completed = Promise.resolve();
    constructor() { open++; }
    async decode({ frameIndex }: { frameIndex: number }) {
      if (broken) throw new Error("bad frame");
      open++;
      return { image: { frameIndex, close: () => open-- } };
    }
    close() { open--; }
  };
  const analyze = async (f: { frameIndex?: number }) => {
    if (f.frameIndex !== undefined) seen.push(f.frameIndex);
    const score = scores[f.frameIndex ?? 0];
    return { score, isNSFW: score >= 0.5, regions: {} };
  };
  try {
    await scannerPage(DEV, async () => ({ analyze }), async (m) => {
      const run = async (s: number[], file = GIF) => (scores = s, seen = [], await m.analyzeImageFile(file));
      assert.equal((await run([0.1, 0.1, 0.6, 0.2])).score, 0.6);
      assert.deepEqual(seen, [0, 1, 2, 3]);
      assert.equal((await run([0.1, 0.9, 0.95])).score, 0.9);
      assert.deepEqual(seen, [0, 1]);
      assert.match((await m.checkUploadImage(GIF)).block ?? "", /adult content/);
      assert.equal((await run([])).unverified, true);
      broken = true;
      assert.equal((await run([0.1])).unverified, true);
      assert.match((await m.checkUploadImage(GIF)).block ?? "", /cannot be verified/);
      assert.equal(open, 0, "decoder and frames are closed");
      assert.equal((await run([0.3], PIC as Blob)).score, 0.3); // other pictures: one scan, no decoder
      assert.deepEqual(seen, []);
      delete G.ImageDecoder;
      assert.equal((await run([0.2, 0.9])).score, 0.2); // no ImageDecoder: the first frame, as before
    });
  } finally {
    delete G.ImageDecoder;
  }
});
