import test from "node:test";
import assert from "node:assert/strict";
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
