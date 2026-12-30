// Telegram pictures for the Radica room (tasks/168-telegram-images.md): download, check on this machine, seal, publish.
// The other way (tasks/169-radica-images-to-telegram.md): find the tag, fetch, open, make it a JPEG, the same check.
// Fails closed: whatever is not a still image scored under NSFW_BLOCK is refused, and the message keeps its fallback line.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { blake3Hex, MAX_IMAGE_BYTES, NSFW_BLOCK, toJpeg as sharpToJpeg } from "../../attester/src/imageScan.js";

export const MAX_IMAGE = MAX_IMAGE_BYTES - 28; // the media contract's cap is on the sealed bytes: 12 of IV, 16 of tag
const SCAN_TIMEOUT_MS = 30_000;
const GET_TIMEOUT_MS = 10_000;
const ANSWERS_MAX = 500;
const IMG_TAG_RE = /\[radica-cm1:img:[^:\]]*:([0-9a-f]{64}):([0-9a-f]{64}):[^\]]*\]/i;

/** MIME type of a still JPEG, WebP or PNG, else "": the scanner sees only the first frame of an animated one. */
function stillMime(b) {
  const head = b.toString("latin1", 0, 16);
  if (head.startsWith("\xff\xd8\xff")) return "image/jpeg";
  if (/^RIFF[^]{4}WEBPVP8[ LX]/.test(head)) return head[15] === "X" && b[20] & 0x02 ? "" : "image/webp";
  // a plain search, not a chunk walk: it can refuse a still PNG by chance, never miss an animated one
  if (head.startsWith("\x89PNG\r\n\x1a\n")) return b.includes("acTL") ? "" : "image/png";
  return "";
}

/** 12-byte IV, then AES-256-GCM ciphertext and tag: what `sealWithKey` in ui/src/fecWorker.ts writes. */
function seal(bytes, key) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  return Buffer.concat([iv, c.update(bytes), c.final(), c.getAuthTag()]);
}

/** The bytes `seal` was given; throws on a wrong key or changed bytes. */
function unseal(sealed, key) {
  const d = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12)).setAuthTag(sealed.subarray(-16));
  return Buffer.concat([d.update(sealed.subarray(12, -16)), d.final()]);
}

async function withLimit(promise, ms) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("image scan timeout")), ms); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{fetchFile: (id: string, maxBytes: number) => Promise<Uint8Array|null>, log?: (...a: any[]) => void,
 *          loadScan: () => Promise<((bytes: Uint8Array) => Promise<number>)|null>, toJpeg?: (bytes: Uint8Array) => Promise<Buffer>}} opts
 * An answer is the attachment tag, or "" for a refused image. `cached(uid)` = the answer already given in this run, or
 * undefined; `make(image, put)` finds it, `put(bytes)` publishes and returns the hash. A throw = try again later.
 * Radica to Telegram: `find(text)` = the first image tag as `{hash, key, rest}`, or null; `open(tag, get)` = the JPEG to
 * send, "" for a refused image, null when `get(hash)` does not have it yet. A throw = the scanner failed.
 */
export function createImages({ fetchFile, loadScan, toJpeg = sharpToJpeg, log = () => {} }) {
  const answers = new Map(); // file_unique_id -> answer, oldest first

  async function allowed(bytes, scan) {
    const score = await withLimit(scan(bytes), SCAN_TIMEOUT_MS);
    if (score >= 0 && score < NSFW_BLOCK) return true;
    log("[bridge] an image is not shown: explicit content or not readable, score", score);
    return false;
  }

  async function answer(image, scan, put) {
    const file = await fetchFile(image.id, MAX_IMAGE);
    const bytes = file && Buffer.from(file);
    const mime = bytes && stillMime(bytes);
    if (!mime) {
      log("[bridge] a Telegram image is not shown: too big, animated or not a JPEG, WebP or PNG");
      return "";
    }
    if (!(await allowed(bytes, scan))) return "";
    const key = randomBytes(32);
    const hash = await put(seal(bytes, key));
    const side = (n) => Math.max(0, Math.min(9999, Math.round(n)));
    return `[radica-cm1:img:${mime}:${hash}:${key.toString("hex")}:${side(image.w)}x${side(image.h)}]`;
  }

  return {
    cached: (uid) => answers.get(uid),
    async make(image, put) {
      const scan = await loadScan();
      if (!scan) return ""; // not kept: it says nothing about the image
      const tag = await answer(image, scan, put);
      answers.set(image.uid, tag);
      if (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value);
      return tag;
    },
    find(text) {
      const m = IMG_TAG_RE.exec(text);
      // a space, never nothing: the text around the tag could join into a link command
      return m && { hash: m[1].toLowerCase(), key: m[2], rest: text.replace(m[0], " ") };
    },
    async open({ hash, key }, get) {
      const scan = await loadScan();
      if (!scan) return "";
      let sealed;
      try {
        sealed = await withLimit(get(hash), GET_TIMEOUT_MS);
      } catch {}
      if (!sealed) return null;
      let jpeg;
      try {
        if (sealed.length > 28 && sealed.length <= MAX_IMAGE_BYTES && blake3Hex(sealed) === hash) {
          const bytes = unseal(Buffer.from(sealed), Buffer.from(key, "hex"));
          const mime = stillMime(bytes);
          // Radica's are mostly WebP, which `sendPhoto` may not take; before the scan, so what is scanned is what is sent
          if (mime) jpeg = mime === "image/jpeg" ? bytes : await withLimit(toJpeg(bytes), SCAN_TIMEOUT_MS);
        }
      } catch {}
      if (!jpeg) {
        log("[bridge] a Radica image is not shown: too big, damaged, animated or not a JPEG, WebP or PNG");
        return "";
      }
      return (await allowed(jpeg, scan)) ? jpeg : "";
    },
  };
}
