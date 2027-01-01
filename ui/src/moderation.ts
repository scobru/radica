import type { Moderator, Moderation } from "@desert-ant-labs/moderator";
import { clearHeavyFailure, ensureHeavy, heavyAvailable, heavyBlobUrl, heavyUrl, type HeavyContainer } from "./heavyAssets.ts";
import { atCustomDomain } from "./nodeAddress.ts";
import { filterWasmResponse } from "./filterWasm.ts";
import { msg, t } from "./i18n.ts";

// The package instantiates its 46 MB wasm core at import time (top-level await): a static import would download and
// compile it on every page load, so it is imported only when an image is first scanned.

let moderatorInstance: Moderator | null = null;
let loadPromise: Promise<Moderator | null> | null = null;
let loadFailed = false;
let moderatorModule: typeof import("@desert-ant-labs/moderator") | null = null;

/** The package keeps a rejected LiteRT load for the page session. A good one must stay: LiteRT refuses to load twice. */
async function resetLiteRt(): Promise<void> {
  const state = (globalThis as Record<symbol, unknown>)[Symbol.for("ai.desertant.litert.state")] as { ready?: Promise<unknown> } | undefined;
  try {
    await state?.ready;
  } catch {
    state!.ready = undefined;
  }
}

/**
 * Lazily loads the on-device Desert Ant Moderator model via WebAssembly & LiteRT.
 * Cached in browser cache after first load (~9-10 MB).
 */
export async function getModerator(): Promise<Moderator | null> {
  // at a custom domain the filter's files come over the node's WebSocket (heavyAssets.ts); without them, or when they do
  // not match this version, images stay unverified (fail closed)
  if (!(await ensureHeavy("filter")) || !(await ensureHeavy("litert"))) return null;
  if (moderatorInstance) return moderatorInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    try {
      console.log("[Moderation] Loading Desert Ant on-device model...");
      // Self-hosted first (the Freenet gateway's CSP blocks jsDelivr and Hugging Face); the model file
      // ui/public/moderation/model/moderator.tflite is optional, without it the default download is used.
      const here = (p: string) => new URL(heavyUrl(p), document.baseURI).href;
      const blob = (c: HeavyContainer, p: string): string => heavyBlobUrl(c, p) ?? missing(p);
      const socket = atCustomDomain();
      if (!moderatorModule) {
        // the build swaps the package's own wasm fetch for this (vite.config.ts, moderatorWasmPlugin). Fetched before the
        // import: a module whose top-level await failed stays failed. The dev server has no such file.
        if ((import.meta as { env?: { PROD?: boolean } }).env?.PROD) {
          const wasm = await filterWasmResponse(socket ? blob("filter", "moderation/filter/ModeratorWeb.gz.bin") : here("moderation/filter/ModeratorWeb.gz.bin"));
          (globalThis as { __radicaFilterWasm?: () => Promise<Response> }).__radicaFilterWasm = async () => wasm;
        }
        moderatorModule = await import("@desert-ant-labs/moderator");
      }
      const { Moderator } = moderatorModule;
      await resetLiteRt();
      if (socket) {
        // blob: URLs are no directories. shortcut: the model is fetched as `${base}/moderator.tflite`, and a blob: URL
        // ignores its fragment, so `<model blob>#` works while the moderator asks for that one file and no sidecars
        const { supportsFeature } = await import("@litertjs/core");
        const runtime = (await supportsFeature("relaxedSimd")) ? "litert_wasm_internal.js" : "litert_wasm_compat_internal.js";
        // shortcut: LiteRT takes a path ending in .js as its loader script and emscripten finds the wasm through
        // Module.locateFile (createWasmLib reads self.Module and clears it); breaks if @litertjs/core changes how it loads
        (globalThis as { Module?: unknown }).Module = { locateFile: (f: string) => blob("litert", `moderation/litert/${f}`) };
        // no default download here: Hugging Face and jsDelivr are outside the CSP, and the files must be the pinned ones
        moderatorInstance = await Moderator.load({
          litertWasmDir: `${blob("litert", `moderation/litert/${runtime}`)}#.js`,
          modelBaseUrl: `${blob("filter", "moderation/model/moderator.tflite")}#`,
        });
      } else {
        moderatorInstance = await Moderator.load({
          litertWasmDir: here("moderation/litert/"),
          modelBaseUrl: here("moderation/model/"),
        }).catch(async () => {
          await resetLiteRt();
          return Moderator.load();
        });
      }
      console.log("[Moderation] Desert Ant Moderator loaded successfully on-device.");
      return moderatorInstance;
    } catch (err) {
      console.warn("[Moderation] Could not initialize @desert-ant-labs/moderator:", err);
      loadFailed = true;
      return null;
    }
  })();

  return loadPromise;
}

/** Loads the scanner again after a failure (a running or finished load is shared); resolves whether it is ready. */
export function retryModerator(): Promise<boolean> {
  if (loadFailed) {
    loadFailed = false;
    loadPromise = null;
  }
  clearHeavyFailure("filter");
  clearHeavyFailure("litert");
  return getModerator().then((m) => !!m);
}

/** What a Retry button runs after an unverified scan, or undefined when the scanner can never load here. */
export const scanRetry = (): (() => Promise<boolean>) | undefined =>
  heavyAvailable("filter") && heavyAvailable("litert") ? retryModerator : undefined;

const missing = (path: string): never => {
  throw new Error(`${path} missing from its container`);
};

export interface ImageModerationResult {
  isNSFW: boolean;
  score: number;
  label: string;
  /** The scan did not run (model missing or errored): the image is NOT verified safe. */
  unverified?: boolean;
  details?: Record<string, number>;
}

/** Up to `max` frame indexes of an animation of `count` frames, evenly spaced from the first to the last. */
export function sampleFrames(count: number, max = 6): number[] {
  const n = Math.min(count, max);
  return Array.from({ length: n }, (_, i) => (n === 1 ? 0 : Math.round((i * (count - 1)) / (n - 1))));
}

/** The worst of a GIF's sampled frames; stops at the first one that blocks it. */
async function scanGifFrames(gif: Blob, scan: (frame: VideoFrame) => Promise<ImageModerationResult>): Promise<ImageModerationResult> {
  const decoder = new ImageDecoder({ data: await gif.arrayBuffer(), type: "image/gif" });
  try {
    await decoder.tracks.ready;
    await decoder.completed; // the frame count is final only now
    let worst: ImageModerationResult | null = null;
    for (const frameIndex of sampleFrames(decoder.tracks.selectedTrack?.frameCount ?? 0)) {
      const { image } = await decoder.decode({ frameIndex });
      try {
        const res = await scan(image);
        if (!worst || res.score > worst.score) worst = res;
      } finally {
        image.close();
      }
      if (worst.score >= NSFW_BLOCK) break;
    }
    if (!worst) throw new Error("GIF has no frames");
    return worst;
  } finally {
    decoder.close();
  }
}

/**
 * Scans an image on-device using Desert Ant Moderator.
 * Accepts File, Blob, HTMLImageElement or a canvas (a video frame).
 * A GIF is scanned on several frames where the browser has `ImageDecoder`, else on its first one only.
 */
export async function analyzeImageFile(
  fileOrBlob: Blob | File | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas
): Promise<ImageModerationResult> {
  let bitmap: ImageBitmap | null = null;
  try {
    const mod = await getModerator();
    if (!mod) {
      return { isNSFW: false, score: 0, label: "Unmoderated", unverified: true };
    }

    const scan = async (target: ImageBitmapSource): Promise<ImageModerationResult> => {
      const res: Moderation = await mod.analyze(target, {
        threshold: 0.5,
        policy: "standard",
        quality: "balanced",
      });

      let topRegion = "";
      let maxRegionScore = 0;
      if (res.regions) {
        for (const [key, val] of Object.entries(res.regions)) {
          if (typeof val === "number" && val > maxRegionScore) {
            maxRegionScore = val;
            topRegion = key;
          }
        }
      }

      return {
        isNSFW: res.isNSFW,
        score: Math.round(res.score * 100) / 100,
        label: res.isNSFW ? `NSFW (${topRegion || "Explicit"})` : "Safe",
        details: res.regions as unknown as Record<string, number>,
      };
    };

    if (fileOrBlob instanceof Blob && fileOrBlob.type === "image/gif" && typeof ImageDecoder !== "undefined") {
      return await scanGifFrames(fileOrBlob, scan);
    }

    let target: ImageBitmapSource = fileOrBlob;
    if (typeof createImageBitmap !== "undefined" && (fileOrBlob instanceof Blob || fileOrBlob instanceof File)) {
      bitmap = await createImageBitmap(fileOrBlob);
      target = bitmap;
    }

    return await scan(target);
  } catch (err) {
    console.warn("[Moderation] Image analysis failed:", err);
    return { isNSFW: false, score: 0, label: "Check failed", unverified: true };
  } finally {
    bitmap?.close();
  }
}

// the scanner misreads pale animals and faces (seal 70%, ferret 71%, a clothed face 53%): 50-80% posts blurred, 80%+ is refused
export const NSFW_SENSITIVE = 0.5;
export const NSFW_BLOCK = 0.8;
/** Post videos: the worst of many frames decides, and the model rates plain slides up to 0.53, so 0.5 marks harmless clips. */
export const NSFW_SENSITIVE_VIDEO = 0.6;
/** GIFs in chats and comments, which have no blur: refused from here. The worst frame decides, as for videos (4 of 12 harmless GIFs pass 0.5). */
export const NSFW_GIF_NO_BLUR = 0.6;

/** True when a post's media is marked sensitive by default (`video`: the score is a video's worst frame). */
export const isSensitiveScore = (score: number, video = false): boolean => score >= (video ? NSFW_SENSITIVE_VIDEO : NSFW_SENSITIVE);

/** Upload image gate. `block` null = the image may be uploaded; otherwise the toast text explaining why not. Fails closed.
 * `retry` (only when the scan did not run): loads the scanner again; the image must then be checked again.
 * `limit`: a lower score that refuses a GIF where it cannot be blurred (chats, comments). */
export async function checkUploadImage(
  file: Blob,
  scan: (f: Blob) => Promise<ImageModerationResult> = analyzeImageFile,
  limit = NSFW_BLOCK,
): Promise<{ block: string | null; score: number; retry?: () => Promise<boolean> }> {
  const res = await scan(file).catch(() => null);
  if (!res || res.unverified) return { block: t("The on-device scanner is unavailable, so this image cannot be verified."), score: 0, retry: scanRetry() };
  if (res.score >= NSFW_BLOCK) return { block: t("Image flagged for adult content."), score: res.score };
  if (res.score >= limit) return { block: t("This GIF may be sensitive, and it cannot be blurred here."), score: res.score };
  return { block: null, score: res.score };
}

export interface TextCensorshipResult {
  censoredText: string;
  hasCensoredPII: boolean;
  hasCensoredProfanity: boolean;
  details: string[];
}

export interface TextModerationResult {
  isToxic: boolean;
  containsPII: boolean;
  /** English: show `t(warning)`. */
  warnings: string[];
}

// ponytail: pre-compile regexes once at module load instead of 57 RegExp allocations + double .test/.replace passes per call
const URL_RE = /(?:\b(?:https?:\/\/|www\.)|(?:^|(?<=\s))(?:#(?:join_room|river_invite)=|\/v[12]\/contract\/))[^\s<>"']+/gi;
const CC_RE = /\b(?:\d[ -]*?){13,19}\b/g;
const IBAN_RE = /\b[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}\b/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const CF_RE = /\b[A-Z]{6}[0-9]{2}[A-Z][0-9]{2}[A-Z][0-9]{3}[A-Z]\b/gi;
const PHONE_RE = /(?:\+?39[\s.-]?)?(?:3\d{2}[\s.-]?\d{3}[\s.-]?\d{4}|0\d{1,4}[\s.-]?\d{5,8}|\b(?:\+?\d{1,3}[-.\s]?)?\(?\d{2,4}\)?[-.\s]?\d{3,4}[-.\s]?\d{3,4}\b)/g;

const BAD_WORDS = [
  // Italiano
  "cazzo", "cazzi", "cazzata", "cazzate", "incazzare", "incazzato", "incazzata", "incazzati",
  "merda", "merde", "merdoso", "merdosa", "stronzo", "stronza", "stronzi", "stronze",
  "vaffanculo", "fanculo", "puttana", "puttane", "troia", "troie", "mignotta", "zoccola", "zoccole",
  "bastardo", "bastardi", "bastarda", "bastarde", "frocio", "froci", "finocchio", "negro", "negri",
  "coglione", "coglioni", "cogliona", "deficiente", "deficienti", "cretino", "cretina", "cretini",
  "idiota", "idioti", "porco dio", "porca madonna", "dio cane", "dio porco",
  // English
  "fuck", "fucking", "fucked", "fucker", "fuckers", "shit", "shitty", "bitch", "bitches",
  "asshole", "assholes", "bastard", "bastards", "nigger", "nigga", "faggot", "fag",
  "cunt", "dick", "pussy", "whore", "whores", "slut", "sluts", "nazi", "hitler",
  "kill yourself", "kys", "motherfucker",
];
const BAD_WORDS_RE = new RegExp(`\\b(?:${BAD_WORDS.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})\\b`, "gi");

const PROFANITY_DETAIL = msg("Inappropriate language / profanity");

/** Bad words as asterisks: applied when reading (the reader's choice), never to what the author publishes. */
const URL_OR_BAD_RE = new RegExp(`${URL_RE.source}|${BAD_WORDS_RE.source}`, "gi");
export const maskProfanity = (text: string): string =>
  text.replace(URL_OR_BAD_RE, (m) => (/^(?:https?:\/\/|www\.|\/v[12]\/contract\/|#(?:join_room|river_invite)=)/i.test(m) ? m : "*".repeat(m.length))); // a link stays whole

/** The kinds of personal data in a text (email, phone, card…), to ask the author before it is published. English: show `t(kind)`. */
export const personalDataIn = (text: string): string[] => censorTextAndPII(text).details.filter((d) => d !== PROFANITY_DETAIL);

/**
 * Automatically censors sensitive personal data (PII) like emails, phone numbers,
 * credit cards, IBANs, tax IDs, and bad words/profanities (Italian & English).
 */
export function censorTextAndPII(text: string): TextCensorshipResult {
  // Links are set aside while the patterns run: ids and dates in a URL look like phone or card numbers.
  // shortcut: a phone number written inside a URL's query string is left alone
  const urls: string[] = [];
  let censored = text.replace(URL_RE, (u) => `\uE000${urls.push(u) - 1}\uE001`);
  const details: string[] = [];
  let hasCensoredPII = false;
  let hasCensoredProfanity = false;

  // 1. Credit Card numbers (13 to 19 digits)
  let prev = censored;
  censored = censored.replace(CC_RE, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 13 && digits.length <= 19) {
      hasCensoredPII = true;
      return "[💳 CARD DATA REDACTED]";
    }
    return match;
  });
  if (censored !== prev) details.push(msg("Credit card / payment details"));

  // 2. IBAN numbers (IT + European formats)
  prev = censored;
  censored = censored.replace(IBAN_RE, "[🏦 IBAN REDACTED]");
  if (censored !== prev) {
    hasCensoredPII = true;
    details.push(msg("Bank IBAN number"));
  }

  // 3. Email addresses
  prev = censored;
  censored = censored.replace(EMAIL_RE, "[📧 EMAIL REDACTED]");
  if (censored !== prev) {
    hasCensoredPII = true;
    details.push(msg("Email address"));
  }

  // 4. Italian Codice Fiscale / Tax IDs (16 characters)
  prev = censored;
  censored = censored.replace(CF_RE, "[🪪 TAX ID REDACTED]");
  if (censored !== prev) {
    hasCensoredPII = true;
    details.push(msg("Tax ID / Codice Fiscale"));
  }

  // 5. Phone numbers (Italian + international)
  prev = censored;
  censored = censored.replace(PHONE_RE, (match) => {
    const digits = match.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      hasCensoredPII = true;
      return "[📱 PHONE NUMBER REDACTED]";
    }
    return match;
  });
  if (censored !== prev) details.push(msg("Phone number"));

  // 6. Bad words / profanities / hate speech (Italian + English)
  prev = censored;
  censored = maskProfanity(censored);
  if (censored !== prev) {
    hasCensoredProfanity = true;
    details.push(PROFANITY_DETAIL);
  }

  return {
    censoredText: urls.length ? censored.replace(/\uE000(\d+)\uE001/g, (_, i) => urls[Number(i)]) : censored,
    hasCensoredPII,
    hasCensoredProfanity,
    details,
  };
}

/**
 * Fast on-device check for Personally Identifiable Information (PII)
 * and severe toxic / abusive language.
 */
export function analyzeTextContent(text: string): TextModerationResult {
  const result = censorTextAndPII(text);
  return {
    isToxic: result.hasCensoredProfanity,
    containsPII: result.hasCensoredPII,
    warnings: result.details,
  };
}
