import test from "node:test";
import assert from "node:assert/strict";
import * as ed from "@noble/ed25519";
import {
  MAX_LOG_BODY_BYTES,
  MAX_LOG_ID_BYTES,
  MAX_PER_AUTHOR_CHAT,
  MAX_PER_AUTHOR_SHARED,
  MAX_PER_AUTHOR_SHARED_BOT,
  dmParticipants,
  logOwner,
  perAuthorCap,
  sanitizeLegacyFeedState,
  sanitizeLegacyLogEntries,
  survivesStrictVerify,
} from "../../shared/legacyFilter.js";
import { MAX_LOG_SKEW_MS } from "../../shared/protocol.js";

const A = "aa".repeat(32);
const B = "bb".repeat(32);
const C = "cc".repeat(32);

test("legacyFilter: dmParticipants, logOwner, and perAuthorCap match log v4", () => {
  assert.deepEqual(dmParticipants(`dm/${A}:${B}`), [A, B]);
  assert.deepEqual(dmParticipants(`dm/${A}:${A}`), [A, A]);
  assert.deepEqual(dmParticipants(`dm/secret_${A}_${B}`), [A, B]);
  assert.equal(dmParticipants(`dm/room_short`), null);
  assert.equal(dmParticipants(`room/privroom_1`), null);
  assert.equal(dmParticipants(`dm/${A.toUpperCase()}:${B}`), null);

  assert.equal(logOwner(`inbox/${A}`), A);
  assert.equal(logOwner(`notices/${A}`), A);
  assert.equal(logOwner(`dm/${A}:${B}`), null);
  assert.equal(logOwner("handles"), null);

  assert.equal(perAuthorCap(`dm/${A}:${B}`), null);
  assert.equal(perAuthorCap(`inbox/${A}`), MAX_PER_AUTHOR_CHAT);
  assert.equal(perAuthorCap("room/x"), MAX_PER_AUTHOR_CHAT);
  assert.equal(perAuthorCap("community-chat/c1"), MAX_PER_AUTHOR_CHAT);
  assert.equal(perAuthorCap("handles"), MAX_PER_AUTHOR_SHARED_BOT);
  assert.equal(perAuthorCap("supporter-receipts"), MAX_PER_AUTHOR_SHARED_BOT);
  assert.equal(perAuthorCap("reports"), MAX_PER_AUTHOR_SHARED_BOT);
  assert.equal(perAuthorCap("directory"), MAX_PER_AUTHOR_SHARED);
});

test("legacyFilter: sanitizeLegacyLogEntries enforces DM ACL, v2-only non-owner, size bounds, and future pruning", () => {
  const now = 1_700_000_000_000;
  const dmLog = `dm/${A}:${B}`;
  const dmFiltered = sanitizeLegacyLogEntries(dmLog, {
    [`${A}:ok`]: { author: A, id: "ok", ts: now, body: "{}", sig: "s1", v: 2 },
    [`${B}:ok2`]: { author: B, id: "ok2", ts: now, body: "{}", sig: "s2", v: 2 },
    [`${C}:intruder`]: { author: C, id: "intruder", ts: now, body: "{}", sig: "s3", v: 2 },
    [`${A}:v1`]: { author: A, id: "v1", ts: now, body: "{}", sig: "s4" },
    [`${A}:future`]: { author: A, id: "future", ts: now + MAX_LOG_SKEW_MS + 1, body: "{}", sig: "s5", v: 2 },
    [`${A.toUpperCase()}:upper`]: { author: A.toUpperCase(), id: "upper", ts: now, body: "{}", sig: "s6", v: 2 },
    [`${A}:`]: { author: A, id: "", ts: now, body: "{}", sig: "s7", v: 2 },
    [`${A}:${"x".repeat(MAX_LOG_ID_BYTES + 1)}`]: { author: A, id: "x".repeat(MAX_LOG_ID_BYTES + 1), ts: now, body: "{}", sig: "s8", v: 2 },
    [`${A}:big`]: { author: A, id: "big", ts: now, body: "x".repeat(MAX_LOG_BODY_BYTES + 1), sig: "s9", v: 2 },
  } as any, now);
  assert.deepEqual(Object.keys(dmFiltered), [`${A}:ok`, `${B}:ok2`]);

  // Owned log preserves owner legacy v1 (and owner future ts), drops stranger legacy v1 and stranger future ts
  const ownedFiltered = sanitizeLegacyLogEntries(`inbox/${A}`, {
    [`${A}:own_v1`]: { author: A, id: "own_v1", ts: now + 999_999_999, body: "{}", sig: "s1" },
    [`${B}:stranger_v1`]: { author: B, id: "stranger_v1", ts: now, body: "{}", sig: "s2" },
    [`${B}:stranger_fut`]: { author: B, id: "stranger_fut", ts: now + MAX_LOG_SKEW_MS + 1, body: "{}", sig: "s3", v: 2 },
    [`${B}:stranger_v2`]: { author: B, id: "stranger_v2", ts: now, body: "{}", sig: "s4", v: 2 },
  } as any, now);
  assert.deepEqual(Object.keys(ownedFiltered), [`${A}:own_v1`, `${B}:stranger_v2`]);

  // Secret DM uses underscore format
  const sdmFiltered = sanitizeLegacyLogEntries(`dm/secret_${A}_${B}`, {
    [`${A}:m1`]: { author: A, id: "m1", ts: now, body: "{}", sig: "s1", v: 2 },
    [`${C}:m2`]: { author: C, id: "m2", ts: now, body: "{}", sig: "s2", v: 2 },
  } as any, now);
  assert.deepEqual(Object.keys(sdmFiltered), [`${A}:m1`]);
});

test("legacyFilter: sanitizeLegacyLogEntries trims non-owner authors past cap newest-first by (ts, sig, key)", () => {
  const now = 1_700_000_000_000;
  // Owned log: owner A keeps all 4 entries; non-owner B is trimmed to cap=2 keeping (ts=20, sig=z) and (ts=20, sig=m, key=k2)
  const owned = sanitizeLegacyLogEntries(`inbox/${A}`, {
    [`${A}:o1`]: { author: A, id: "o1", ts: 1, body: "{}", sig: "a", v: 2 },
    [`${A}:o2`]: { author: A, id: "o2", ts: 2, body: "{}", sig: "b", v: 2 },
    [`${A}:o3`]: { author: A, id: "o3", ts: 3, body: "{}", sig: "c", v: 2 },
    [`${A}:o4`]: { author: A, id: "o4", ts: 4, body: "{}", sig: "d", v: 2 },
    [`${B}:old`]: { author: B, id: "old", ts: 10, body: "{}", sig: "z", v: 2 },
    [`${B}:k1`]: { author: B, id: "k1", ts: 20, body: "{}", sig: "m", v: 2 },
    [`${B}:k2`]: { author: B, id: "k2", ts: 20, body: "{}", sig: "m", v: 2 },
    [`${B}:top`]: { author: B, id: "top", ts: 20, body: "{}", sig: "z", v: 2 },
  } as any, now, 2);
  assert.deepEqual(Object.keys(owned).sort(), [
    `${A}:o1`, `${A}:o2`, `${A}:o3`, `${A}:o4`, `${B}:k2`, `${B}:top`,
  ].sort());

  // Shared log: every author is capped
  const shared = sanitizeLegacyLogEntries("directory", {
    [`${A}:1`]: { author: A, id: "1", ts: 10, body: "{}", sig: "s1", v: 2 },
    [`${A}:2`]: { author: A, id: "2", ts: 20, body: "{}", sig: "s2", v: 2 },
    [`${A}:3`]: { author: A, id: "3", ts: 30, body: "{}", sig: "s3", v: 2 },
  } as any, now, 2);
  assert.deepEqual(Object.keys(shared).sort(), [`${A}:2`, `${A}:3`]);
});

test("legacyFilter: sanitizeLegacyFeedState preserves owner legacy posts/profile and strips non-v3/future/mismatched comments & likes", () => {
  const now = 1_700_000_000_000;
  const raw = {
    owner: A,
    profile: { display_name: "Alice", bio: "", avatar_url: "", updated_at: 1, sig: "ps" },
    posts: {
      p1: {
        id: "p1",
        author: A,
        category: "thought",
        caption: "legacy owner post",
        is_nsfw: false,
        timestamp: 10,
        sig: "s",
        comments: {
          [`${B}:leg`]: { id: "leg", post_id: "p1", author: B, text: "old", timestamp: 20, sig: "c1" },
          [`${B}:v3`]: { id: "v3", post_id: "p1", author: B, text: "ok", timestamp: now, sig: "c2", v: 3 },
          [`${B}:fut`]: { id: "fut", post_id: "p1", author: B, text: "fut", timestamp: now + MAX_LOG_SKEW_MS + 1, sig: "c3", v: 3 },
          [`${A}:own_fut`]: { id: "own_fut", post_id: "p1", author: A, text: "own", timestamp: now + 999_999_999, sig: "c4", v: 3 },
          [`${B.toUpperCase()}:up`]: { id: "up", post_id: "p1", author: B.toUpperCase(), text: "up", timestamp: now, sig: "c5", v: 3 },
          [`${B}:wrongkey`]: { id: "other", post_id: "p1", author: B, text: "badkey", timestamp: now, sig: "c6", v: 3 },
          [`${B}:wrongpost`]: { id: "wrongpost", post_id: "p2", author: B, text: "badpost", timestamp: now, sig: "c7", v: 3 },
        },
        likes: {
          [B]: { liked: true, ts: 20, sig: "l1" },
          [C]: { liked: true, ts: now, sig: "l2", v: 3 },
          [A]: { liked: true, ts: now + 999_999_999, sig: "l3", v: 3 },
        },
      },
    },
  };
  const clean = sanitizeLegacyFeedState(raw, A, now);
  assert.ok(clean.profile);
  assert.equal(clean.posts.p1.caption, "legacy owner post");
  assert.deepEqual(Object.keys(clean.posts.p1.comments), [`${B}:v3`, `${A}:own_fut`]);
  assert.deepEqual(Object.keys(clean.posts.p1.likes), [C, A]);
});

// Small-order y encodings, little-endian: 0, 1, the two order-8 values, p-1, p, p+1.
const SMALL_ORDER = [
  "00".repeat(32),
  "01" + "00".repeat(31),
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "ec" + "ff".repeat(30) + "7f",
  "ed" + "ff".repeat(30) + "7f",
  "ee" + "ff".repeat(30) + "7f",
];
const signBit = (h: string) => h.slice(0, 62) + (parseInt(h.slice(62), 16) | 0x80).toString(16);
const KEY = "58" + "66".repeat(31); // the base point: not small-order
const SIG = KEY + "11".repeat(32);
const certFor = (appKey: string, nonce = "deadbeef") => ({ base: "b", challenge: `wd1.${appKey}.${nonce}`, ts: 7, sig: "c" });
const IDENTITY_R = SMALL_ORDER[1] + "11".repeat(32);
/** 2^53+1 as a client gets it: rounded by `JSON.parse`. */
const ROUNDED = JSON.parse("9007199254740993") as number;

const REFUSED: [string, Record<string, unknown>][] = [
  ...SMALL_ORDER.flatMap((y) => [y, signBit(y)]).flatMap((h): [string, Record<string, unknown>][] => [
    [`app key ${h}`, { sig: SIG, cert: certFor(h) }],
    [`R ${h}`, { sig: h + "11".repeat(32), cert: certFor(KEY) }],
  ]),
  ["uppercase app key", { sig: SIG, cert: certFor(SMALL_ORDER[2].toUpperCase()) }],
  ["uppercase R", { sig: SMALL_ORDER[3].toUpperCase() + "11".repeat(32), cert: certFor(KEY) }],
  ["non-hex challenge nonce", { sig: SIG, cert: certFor(SMALL_ORDER[1], "n1") }],
  ["nonce 2^53+1", { sig: SIG, nonce: ROUNDED }],
  ["cert.ts 2^53+1", { sig: SIG, cert: { ...certFor(KEY), ts: ROUNDED } }],
];
const KEPT: [string, Record<string, unknown>][] = [
  ["direct", { sig: SIG }],
  ["direct, null cert, largest safe nonce", { sig: SIG, cert: null, nonce: Number.MAX_SAFE_INTEGER }],
  ["delegated", { sig: SIG, cert: certFor(KEY), nonce: 5 }],
  ["delegated, non-hex challenge nonce", { sig: SIG, cert: certFor(KEY, "n1") }],
];

test("legacyFilter: the small-order list is right, and only those delegated records are refused", () => {
  for (const y of SMALL_ORDER) assert.equal(ed.Point.fromHex(y, true).isSmallOrder(), true, y);
  assert.equal(ed.Point.fromHex(KEY, true).isSmallOrder(), false);
  for (const [name, rec] of REFUSED) assert.equal(survivesStrictVerify(rec), false, name);
  for (const [name, rec] of KEPT) assert.equal(survivesStrictVerify(rec), true, name);
});

test("legacyFilter: sanitizers leave out only the records strict verification refuses", () => {
  const now = 1_700_000_000_000;
  for (const [records, kept] of [[REFUSED, false], [KEPT, true]] as const) {
    for (const [name, rec] of records) {
      const e = { author: B, id: "x", ts: 1, body: "{}", v: 2, ...rec };
      const good = { author: C, id: "g", ts: 1, body: "{}", v: 2, sig: SIG };
      const log = sanitizeLegacyLogEntries("handles", { [`${B}:x`]: e, [`${C}:g`]: good } as any, now);
      assert.deepEqual(Object.keys(log), kept ? [`${B}:x`, `${C}:g`] : [`${C}:g`], `log: ${name}`);

      const post = (id: string, r: object) => ({ id, author: A, category: "thought", caption: "", timestamp: 1, ...r });
      const feed: any = sanitizeLegacyFeedState({
        owner: A,
        profile: { display_name: "A", updated_at: 1, ...rec },
        following: [B],
        following_updated_at: 1,
        following_sig: rec.sig,
        following_cert: rec.cert,
        following_v: 3,
        deleted: { bad: { v: 3, ...rec }, good: { v: 3, sig: SIG } },
        posts: {
          own: post("own", rec),
          p: post("p", {
            sig: SIG,
            comments: { [`${B}:x`]: { id: "x", post_id: "p", author: B, text: "", timestamp: 1, v: 3, ...rec }, [`${C}:g`]: { id: "g", post_id: "p", author: C, text: "", timestamp: 1, v: 3, sig: SIG } },
            likes: { [B]: { liked: true, ts: 1, v: 3, ...rec }, [C]: { liked: true, ts: 1, v: 3, sig: SIG } },
          }),
        },
      }, A, now);
      assert.deepEqual(Object.keys(feed.posts), kept ? ["own", "p"] : ["p"], `post: ${name}`);
      assert.deepEqual(Object.keys(feed.posts.p.comments), kept ? [`${B}:x`, `${C}:g`] : [`${C}:g`], `comment: ${name}`);
      assert.deepEqual(Object.keys(feed.posts.p.likes), kept ? [B, C] : [C], `like: ${name}`);
      assert.deepEqual(Object.keys(feed.deleted), kept ? ["bad", "good"] : ["good"], `deletion: ${name}`);
      assert.equal("profile" in feed, kept, `profile: ${name}`);
      // a following list carries no nonce, so that case does not touch it
      const followingKept = kept || "nonce" in rec;
      for (const k of ["following", "following_updated_at", "following_sig", "following_cert", "following_v"]) assert.equal(k in feed, followingKept, `${k}: ${name}`);
    }
  }
});

test("legacyFilter: a refused entry does not use up its author's cap; absent feed fields stay absent", () => {
  const e = (id: string, ts: number, r: object = {}) => [`${B}:${id}`, { author: B, id, ts, body: "{}", v: 2, sig: SIG, ...r }];
  const out = sanitizeLegacyLogEntries("directory", Object.fromEntries([
    e("old", 1), e("mid", 2), e("bad", 3, { sig: IDENTITY_R, cert: certFor(KEY) }),
  ]) as any, 1_700_000_000_000, 2);
  assert.deepEqual(Object.keys(out), [`${B}:old`, `${B}:mid`]);
  assert.deepEqual(sanitizeLegacyFeedState({ owner: A, posts: {} }, A), { owner: A, posts: {} });
});
