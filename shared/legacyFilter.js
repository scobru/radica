// Zero-dependency carry-forward sanitizer for legacy feed & log states moving to v5 feed / v4 log contracts (TASK-148).
// Mirrors the stricter admission rules in `contract/src/lib.rs` and `log-contract/src/lib.rs` so `fromLegacy` and the
// attester sweep never stall on an old state holding records the new contract rejects.

import { MAX_LOG_SKEW_MS } from "./protocol.js";

const LOWER_HEX64 = /^[0-9a-f]{64}$/;
const ENC = new TextEncoder();

export const MAX_LOG_ID_BYTES = 100;
export const MAX_LOG_BODY_BYTES = 64 * 1024;
export const MAX_PER_AUTHOR_CHAT = 2_000;
export const MAX_PER_AUTHOR_SHARED = 500;
export const MAX_PER_AUTHOR_SHARED_BOT = 5_000;

// y of every small-order Ed25519 point, sign bit cleared, little-endian hex (as libsodium's blocklist).
const SMALL_ORDER_Y = new Set([
  "00".repeat(32), // 0 (order 4)
  "01" + "00".repeat(31), // 1 (identity)
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05", // order 8
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a", // order 8
  "ec" + "ff".repeat(30) + "7f", // p-1 (order 2)
  "ed" + "ff".repeat(30) + "7f", // p (0, non-canonical)
  "ee" + "ff".repeat(30) + "7f", // p+1 (1, non-canonical)
]);

function isSmallOrder(hex) {
  const h = hex.toLowerCase();
  const top = (parseInt(h.slice(62, 64), 16) & 0x7f).toString(16).padStart(2, "0");
  return SMALL_ORDER_Y.has(h.slice(0, 62) + top);
}

/**
 * False for a record feed v5 / log v4 refuse though earlier contracts and the JS verifiers may take it: a delegated
 * signature with a small-order app key or R (`verify_strict`), or a u64 that `JSON.parse` may have rounded.
 */
export function survivesStrictVerify(rec) {
  if (rec.nonce !== undefined && !Number.isSafeInteger(rec.nonce)) return false;
  const cert = rec.cert;
  if (cert === undefined || cert === null) return true;
  if (!Number.isSafeInteger(cert.ts) || typeof cert.challenge !== "string" || typeof rec.sig !== "string") return false;
  // Any nonce: the contracts do not require hex there.
  const appKey = cert.challenge.split(".")[1];
  return appKey !== undefined && !isSmallOrder(appKey) && !isSmallOrder(rec.sig.slice(0, 64));
}

/** Allowed authors for `dm/<pkA>:<pkB>` (including Notes `dm/<pk>:<pk>`) and `dm/secret_<pkA>_<pkB>`. */
export function dmParticipants(logName) {
  if (typeof logName !== "string" || !logName.startsWith("dm/")) return null;
  const rest = logName.slice(3);
  if (rest.startsWith("secret_")) {
    const pair = rest.slice("secret_".length);
    const sep = pair.indexOf("_");
    if (sep < 0) return null;
    const a = pair.slice(0, sep);
    const b = pair.slice(sep + 1);
    return LOWER_HEX64.test(a) && LOWER_HEX64.test(b) ? [a, b] : null;
  }
  const sep = rest.indexOf(":");
  if (sep < 0) return null;
  const a = rest.slice(0, sep);
  const b = rest.slice(sep + 1);
  return LOWER_HEX64.test(a) && LOWER_HEX64.test(b) ? [a, b] : null;
}

/** Owner hex pubkey of `<name>/<64-hex key>`, or null for shared/chat logs. */
export function logOwner(logName) {
  if (typeof logName !== "string" || !logName.includes("/")) return null;
  const last = logName.slice(logName.lastIndexOf("/") + 1);
  return LOWER_HEX64.test(last) ? last : null;
}

/** Per-author cap applied to non-owner entries in log v4 (`log-contract/src/lib.rs` `kind`). */
export function perAuthorCap(logName) {
  if (typeof logName !== "string") return MAX_PER_AUTHOR_SHARED;
  if (logName.startsWith("dm/")) return null;
  const owner = logOwner(logName);
  const chat = logName.startsWith("room/") || logName.startsWith("community-chat/");
  if (owner !== null || chat) return MAX_PER_AUTHOR_CHAT;
  if (logName === "handles" || logName === "supporter-receipts" || logName === "reports") {
    return MAX_PER_AUTHOR_SHARED_BOT;
  }
  return MAX_PER_AUTHOR_SHARED;
}

function cmpDesc(a, b) {
  return a > b ? -1 : a < b ? 1 : 0;
}

/**
 * Filter legacy log entries before pushing them to log v4 (`TASK-148`, `TASK-066`):
 * drops malformed/oversized entries, non-participants in DM/Secret/Notes logs, non-owner legacy v1 (`v !== 2`),
 * entries failing `survivesStrictVerify`, v2 entries with non-lowercase-hex64 author, non-owner entries dated past `now + MAX_LOG_SKEW_MS`,
 * and non-owner entries exceeding the log's per-author cap (keeping newest by `(ts, sig, key)`).
 */
export function sanitizeLegacyLogEntries(logName, entries, now = Date.now(), capOverride = undefined) {
  const owner = logOwner(logName);
  const dm = dmParticipants(logName);
  const maxTs = Number.isFinite(now) ? now + MAX_LOG_SKEW_MS : Infinity;
  const out = {};
  for (const [k, e] of Object.entries(entries ?? {})) {
    if (!e || typeof e !== "object") continue;
    if (typeof e.author !== "string" || typeof e.id !== "string" || typeof e.ts !== "number" || typeof e.body !== "string") continue;
    if (typeof e.sig !== "string") continue;
    if (!survivesStrictVerify(e)) continue;
    if (e.id.length === 0 || ENC.encode(e.id).length > MAX_LOG_ID_BYTES) continue;
    if (ENC.encode(e.body).length > MAX_LOG_BODY_BYTES) continue;
    if (k !== `${e.author}:${e.id}`) continue;
    const isOwner = owner !== null && e.author === owner;
    if (dm && e.author !== dm[0] && e.author !== dm[1]) continue;
    if (!isOwner) {
      if (e.v !== 2) continue;
      if (!LOWER_HEX64.test(e.author)) continue;
      if (e.ts > maxTs) continue;
    } else if (e.v !== undefined && e.v !== null) {
      if (e.v !== 2 || !LOWER_HEX64.test(e.author)) continue;
    }
    out[k] = e;
  }
  const cap = capOverride !== undefined ? capOverride : perAuthorCap(logName);
  if (cap !== null) {
    const byAuthor = new Map();
    for (const [key, e] of Object.entries(out)) {
      if (owner !== null && e.author === owner) continue;
      let list = byAuthor.get(e.author);
      if (!list) {
        list = [];
        byAuthor.set(e.author, list);
      }
      list.push({ ts: e.ts, sig: e.sig, key });
    }
    for (const list of byAuthor.values()) {
      if (list.length <= cap) continue;
      list.sort((a, b) => cmpDesc(a.ts, b.ts) || cmpDesc(a.sig, b.sig) || cmpDesc(a.key, b.key));
      for (let i = cap; i < list.length; i++) {
        delete out[list[i].key];
      }
    }
  }
  return out;
}

/**
 * Filter a legacy feed state before pushing it to feed v5 (`TASK-148`):
 * preserves owner records (posts, profile, following, deletions, including legacy owner format) that pass
 * `survivesStrictVerify`,
 * while dropping post comments and likes that fail it, are not v3, lack lowercase-hex64 authors/likers,
 * mismatch their key/post_id, or are dated by non-owners beyond `now + MAX_LOG_SKEW_MS`.
 */
export function sanitizeLegacyFeedState(feed, ownerHex, now = Date.now()) {
  if (!feed || typeof feed !== "object") return feed;
  const owner = typeof ownerHex === "string" ? ownerHex.toLowerCase() : "";
  const maxTs = Number.isFinite(now) ? now + MAX_LOG_SKEW_MS : Infinity;
  const rawPosts = feed.posts && typeof feed.posts === "object" ? feed.posts : {};
  const posts = {};
  for (const [postId, post] of Object.entries(rawPosts)) {
    if (!post || typeof post !== "object" || !survivesStrictVerify(post)) continue;
    const comments = {};
    if (post.comments && typeof post.comments === "object") {
      for (const [ck, c] of Object.entries(post.comments)) {
        if (!c || typeof c !== "object" || c.v !== 3 || !survivesStrictVerify(c)) continue;
        if (typeof c.author !== "string" || typeof c.id !== "string" || !LOWER_HEX64.test(c.author)) continue;
        if (ck !== `${c.author}:${c.id}` || c.post_id !== postId) continue;
        if (c.author !== owner && (typeof c.timestamp !== "number" || c.timestamp > maxTs)) continue;
        comments[ck] = c;
      }
    }
    const likes = {};
    if (post.likes && typeof post.likes === "object" && !Array.isArray(post.likes)) {
      for (const [liker, l] of Object.entries(post.likes)) {
        if (!l || typeof l !== "object" || l.v !== 3 || !survivesStrictVerify(l)) continue;
        if (!LOWER_HEX64.test(liker)) continue;
        if (liker !== owner && (typeof l.ts !== "number" || l.ts > maxTs)) continue;
        likes[liker] = l;
      }
    }
    posts[postId] = { ...post, comments, likes };
  }
  const out = { ...feed, posts };
  if (feed.profile && !survivesStrictVerify(feed.profile)) delete out.profile;
  if (!survivesStrictVerify({ sig: feed.following_sig, cert: feed.following_cert })) {
    delete out.following;
    delete out.following_updated_at;
    delete out.following_sig;
    delete out.following_cert;
    delete out.following_v;
  }
  if (feed.deleted && typeof feed.deleted === "object") {
    out.deleted = Object.fromEntries(Object.entries(feed.deleted).filter(([, d]) => d && survivesStrictVerify(d)));
  }
  return out;
}
