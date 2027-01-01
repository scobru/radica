// Reads GIFs and pictures from GIFShare, another Freenet app: its public contracts only, never its scripts, and never a
// write. Every field is written by strangers. No DOM here (the picker is gifPicker.ts).
import { sha256 } from "@noble/hashes/sha2.js";
import { keyOf } from "./contractKey.ts";
import { bytesToHex } from "./crypto.ts";
import { fediPictureType } from "./fediFeed.ts";
import { NSFW_BLOCK, NSFW_SENSITIVE, type ImageModerationResult } from "./moderation.ts";

/** State of a contract by instance id, null when the network has none. `urgent` false: background queue, 10 s. */
export type GetContract = (instance: string, urgent?: boolean) => Promise<Uint8Array | null>;
export interface GifShareItem {
  id: string;
  seq: number;
  title: string;
  /** SHA-256 of the file, hex. */
  blob: string;
  size: number;
}

export const GIFSHARE_SITE = "gifsKZZ2A8P3KGNRc2KQ1exwEJRJoAbTVqTyePX1131";

// if GIFShare rebuilds its contracts these change, and the list throws until they are updated
const MAIN_CODE = "1bef22c00b2114da39e908658258db7f333f7459bce8349dd6895f7299b55d81";
const PREVIEW_CODE = "e8c946a9bf8995ca6b341b8ca76b29561d80c1b83ea49a9c1847cb3f731a83f5";

const CATEGORIES = 7;
const MAX_SEGMENTS = 64;
const SHARD_CAPACITY = 500;
const SHARDS_READ = 2; // shortcut: the newest ~1000 per category, page older shards when GIFShare grows past that
const MAX_SIZE = 768 * 1024; // Radica's media contract takes no more
const PREVIEW_MAGIC = "GSPV2\0";

// the params are hashed as written: the order of the fields matters
const instance = (code: string, params: object): string => keyOf(code, new TextEncoder().encode(JSON.stringify(params))).encode();

export const gifShareInstances = {
  root: (): string => instance(MAIN_CODE, { kind: "root", maxSegments: MAX_SEGMENTS, dirSegmentCap: 64 }),
  shard: (category: number, index: number): string => instance(MAIN_CODE, { kind: "shard", category, index, capacity: SHARD_CAPACITY }),
  blob: (sha256: string, size: number): string => instance(MAIN_CODE, { kind: "blob", sha256, size }),
  preview: (sha256: string): string => instance(PREVIEW_CODE, { kind: "preview", sourceSha256: sha256, rev: "preview-gif64-img128-v2" }),
};

async function readJson(get: GetContract, id: string): Promise<any> {
  const bytes = await get(id);
  if (!bytes) throw new Error("GIFShare contract not found");
  return JSON.parse(new TextDecoder().decode(bytes));
}

/** A shard entry as a listed item, or null: malformed, deleted, a video or too large. */
function itemOf(e: any): GifShareItem | null {
  if (!e || typeof e !== "object" || e.delete_sig) return null;
  if (typeof e.id !== "string" || !/^[\w-]{1,64}$/.test(e.id)) return null;
  if (!Number.isSafeInteger(e.seq) || e.seq < 0) return null;
  if (typeof e.blob !== "string" || !/^[0-9a-f]{64}$/.test(e.blob)) return null;
  if (!Number.isInteger(e.size) || e.size < 1 || e.size > MAX_SIZE) return null;
  const tokens: unknown[] = Array.isArray(e.tokens) ? e.tokens : [e.tokens];
  if (tokens.some((s) => typeof s === "string" && /#video\b/.test(s))) return null;
  return { id: e.id, seq: e.seq, title: typeof e.title === "string" ? e.title.slice(0, 120) : "", blob: e.blob, size: e.size };
}

/** GIFShare's GIFs and pictures, newest first. Throws when the root or every shard cannot be read. */
export async function listGifShare(get: GetContract): Promise<GifShareItem[]> {
  const counts: unknown = (await readJson(get, gifShareInstances.root()))?.shardCounts;
  if (!Array.isArray(counts) || counts.length !== CATEGORIES || !counts.every(Number.isInteger)) throw new Error("GIFShare root is malformed");

  const reads: Promise<unknown[]>[] = [];
  counts.forEach((n: number, i) => {
    const count = Math.min(Math.max(n, 0), MAX_SEGMENTS);
    for (let index = Math.max(0, count - SHARDS_READ); index < count; index++) {
      reads.push(
        readJson(get, gifShareInstances.shard(i + 1, index)).then((s) => {
          if (!Array.isArray(s?.entries)) throw new Error("GIFShare shard is malformed");
          return s.entries.slice(0, SHARD_CAPACITY);
        })
      );
    }
  });
  const shards = await Promise.allSettled(reads);
  const read = shards.flatMap((s) => (s.status === "fulfilled" ? [s.value] : []));
  if (shards.length && !read.length) throw new Error("No GIFShare shard could be read");

  const items = read.flat().map(itemOf).filter((i) => i !== null).sort((a, b) => b.seq - a.seq);
  const seen = new Set<string>();
  return items.filter((i) => !seen.has(i.blob) && seen.add(i.blob));
}

export function searchGifShare(items: GifShareItem[], query: string): GifShareItem[] {
  const q = query.trim().toLowerCase();
  return items.filter((i) => i.title.toLowerCase().includes(q));
}

/** The picture in a preview contract's state (magic, u16 LE meta length, meta, picture; or the bare picture). */
function previewPicture(state: Uint8Array): Uint8Array {
  const at = PREVIEW_MAGIC.length;
  if (String.fromCharCode(...state.subarray(0, at)) !== PREVIEW_MAGIC) return state;
  // a header or meta cut short leaves nothing after it
  return state.subarray(at + 2 + (state[at] | (state[at + 1] << 8)));
}

/** A small preview, or the whole (verified) file when GIFShare has none. Not scanned: scan it before showing it. Throws
 *  for a whole PNG or WebP: it may be animated, and the scanner samples the frames of GIFs only. */
export async function gifSharePreview(get: GetContract, item: GifShareItem): Promise<Blob> {
  const state = await get(gifShareInstances.preview(item.blob), false);
  const picture = state && previewPicture(state);
  const type = picture && fediPictureType(picture);
  if (type === "image/gif" || type === "image/jpeg") return new Blob([picture as BlobPart], { type });
  const file = await gifShareFile((id) => get(id, false), item);
  if (file.type !== "image/gif" && file.type !== "image/jpeg") throw new Error("GIFShare has no preview");
  return file;
}

/** The item's file, checked against its size and SHA-256; its type and name never come from the entry. */
export async function gifShareFile(get: GetContract, item: GifShareItem): Promise<File> {
  const bytes = await get(gifShareInstances.blob(item.blob, item.size));
  if (!bytes) throw new Error("GIFShare file not found");
  if (bytes.length !== item.size || bytesToHex(sha256(bytes)) !== item.blob) throw new Error("GIFShare file does not match its hash");
  const type = fediPictureType(bytes);
  if (!type) throw new Error("GIFShare file is not a picture");
  return new File([bytes as BlobPart], `GIFShare.${type === "image/jpeg" ? "jpg" : type.slice(6)}`, { type });
}

/** What the picker does with a scanned preview; "unverified" stays hidden. */
export function previewVerdict(scan: ImageModerationResult): "show" | "blur" | "drop" | "unverified" {
  if (scan.unverified) return "unverified";
  if (scan.score >= NSFW_BLOCK) return "drop";
  return scan.score >= NSFW_SENSITIVE ? "blur" : "show";
}
