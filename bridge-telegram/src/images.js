// Telegram pictures for the Radica room (tasks/168-telegram-images.md): download, check on this machine, seal, publish.
// Fails closed: whatever is not a still image scored under NSFW_BLOCK is refused, and the message keeps its fallback line.
import { createCipheriv, randomBytes } from "node:crypto";
import { MAX_IMAGE_BYTES, NSFW_BLOCK } from "../../attester/src/imageScan.js";

export const MAX_IMAGE = MAX_IMAGE_BYTES - 28; // the media contract's cap is on the sealed bytes: 12 of IV, 16 of tag
const SCAN_TIMEOUT_MS = 30_000;
const ANSWERS_MAX = 500;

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

async function withLimit(promise) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("image scan timeout")), SCAN_TIMEOUT_MS); })]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * @param {{fetchFile: (id: string, maxBytes: number) => Promise<Uint8Array|null>, log?: (...a: any[]) => void,
 *          loadScan: () => Promise<((bytes: Uint8Array) => Promise<number>)|null>}} opts
 * An answer is the attachment tag, or "" for a refused image. `cached(uid)` = the answer already given in this run, or
 * undefined; `make(image, put)` finds it, `put(bytes)` publishes and returns the hash. A throw = try again later.
 */
export function createImages({ fetchFile, loadScan, log = () => {} }) {
  const answers = new Map(); // file_unique_id -> answer, oldest first

  async function answer(image, scan, put) {
    const file = await fetchFile(image.id, MAX_IMAGE);
    const bytes = file && Buffer.from(file);
    const mime = bytes && stillMime(bytes);
    if (!mime) {
      log("[bridge] a Telegram image is not shown: too big, animated or not a JPEG, WebP or PNG");
      return "";
    }
    const score = await withLimit(scan(bytes));
    if (!(score >= 0 && score < NSFW_BLOCK)) {
      log("[bridge] a Telegram image is not shown: explicit content or not readable, score", score);
      return "";
    }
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
  };
}
