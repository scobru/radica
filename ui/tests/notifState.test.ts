import test from "node:test";
import assert from "node:assert/strict";
import { isDurableStorageKey, isHashSafeStorageKey, isSensitiveStorageKey } from "../src/storageKeys.ts";
import {
  MAX_TRACKED_NOTIF_IDS,
  applyNotifStateToList,
  computeNotifWatermark,
  effectiveNotifState,
  isNotificationRead,
  notifsClearUpToKey,
  notifsDismissedKey,
  notifsReadIdsKey,
  notifsReadUpToKey,
  readNotifIdList,
  readNotifMark,
  writeMaxNotifMark,
  writeNotifIdList,
  type NotifStorageLike,
} from "../src/notifState.ts";
import type { NotificationItem } from "../src/types.ts";

function mem(init: Record<string, string> = {}): NotifStorageLike {
  const m = new Map(Object.entries(init));
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, v),
  };
}

const notif = (id: string, timestamp: number, read = false): NotificationItem => ({
  id,
  type: "like",
  from: "a".repeat(64),
  text: "liked your post",
  timestamp,
  read,
});

test("notifState: read/clear notification keys are durable, non-sensitive, and non-hashSafe", () => {
  for (const k of [
    notifsReadIdsKey("me"),
    notifsReadUpToKey("me"),
    notifsClearUpToKey("me"),
    notifsDismissedKey("me"),
  ]) {
    assert.equal(isDurableStorageKey(k), true, `${k} must be durable`);
    assert.equal(isSensitiveStorageKey(k), false, `${k} must not be sensitive`);
    assert.equal(isHashSafeStorageKey(k), false, `${k} must not be hashSafe`);
  }
});

test("notifState: readNotifIdList and writeNotifIdList dedupe, cap newest, and survive corrupt JSON", () => {
  const store = mem({ k: "{not json" });
  assert.deepEqual(readNotifIdList(store, "k"), []);
  assert.equal(writeNotifIdList(store, "k", ["a", "", "b", "a"]), true);
  assert.deepEqual(readNotifIdList(store, "k"), ["a", "b"]);
  assert.equal(writeNotifIdList(store, "k", ["a", "b"]), false);
  assert.equal(writeNotifIdList(store, "k", ["c"], 2), true);
  assert.deepEqual(readNotifIdList(store, "k"), ["b", "c"]);

  const many = Array.from({ length: MAX_TRACKED_NOTIF_IDS + 20 }, (_, i) => `id_${i}`);
  const big = mem();
  assert.equal(writeNotifIdList(big, "big", many), true);
  const kept = readNotifIdList(big, "big");
  assert.equal(kept.length, MAX_TRACKED_NOTIF_IDS);
  assert.equal(kept[0], "id_20");
  assert.equal(kept.at(-1), `id_${MAX_TRACKED_NOTIF_IDS + 19}`);
});

test("notifState: readNotifMark and writeMaxNotifMark advance monotonically and ignore invalid inputs", () => {
  const store = mem();
  assert.equal(readNotifMark(store, "m"), 0);
  assert.deepEqual(writeMaxNotifMark(store, "m", NaN), { value: 0, changed: false });
  assert.deepEqual(writeMaxNotifMark(store, "m", Infinity), { value: 0, changed: false });
  assert.deepEqual(writeMaxNotifMark(store, "m", -5), { value: 0, changed: false });
  assert.deepEqual(writeMaxNotifMark(store, "m", 100), { value: 100, changed: true });
  assert.deepEqual(writeMaxNotifMark(store, "m", 80), { value: 100, changed: false });
  assert.deepEqual(writeMaxNotifMark(store, "m", 100), { value: 100, changed: false });
  assert.deepEqual(writeMaxNotifMark(store, "m", 250), { value: 250, changed: true });
  assert.equal(readNotifMark(store, "m"), 250);
  store.setItem("bad", "Infinity");
  assert.equal(readNotifMark(store, "bad"), 0);
});

test("notifState: effectiveNotifState takes Math.max for watermarks and unions IDs across durable and inbox", () => {
  const me = "a".repeat(64);
  const store = mem({
    [notifsReadUpToKey(me)]: "200",
    [notifsClearUpToKey(me)]: "50",
    [notifsReadIdsKey(me)]: JSON.stringify(["n1"]),
    [notifsDismissedKey(me)]: JSON.stringify(["d1"]),
  });
  // Inbox not loaded yet: durable state wins
  const durableOnly = effectiveNotifState(store, me);
  assert.equal(durableOnly.readUpTo, 200);
  assert.equal(durableOnly.clearUpTo, 50);
  assert.deepEqual([...durableOnly.readIds], ["n1"]);
  assert.deepEqual([...durableOnly.dismissedIds], ["d1"]);

  // Another device advanced clearUpTo and added IDs in inbox while local readUpTo is higher
  const merged = effectiveNotifState(store, me, {
    readUpTo: 120,
    clearUpTo: 90,
    readIds: new Set(["n2"]),
    dismissedIds: new Set(["d2"]),
  });
  assert.equal(merged.readUpTo, 200);
  assert.equal(merged.clearUpTo, 90);
  assert.deepEqual([...merged.readIds].sort(), ["n1", "n2"]);
  assert.deepEqual([...merged.dismissedIds].sort(), ["d1", "d2"]);
});

test("notifState: applyNotifStateToList preserves read marks across reload and reconciles early-stored notifications", () => {
  const me = "a".repeat(64);
  const store = mem();
  // Simulate marking n1 read and "Mark all read" up to ts=100, then wiping non-durable freenet_notifs_<me> on reload
  writeNotifIdList(store, notifsReadIdsKey(me), ["n_single"]);
  writeMaxNotifMark(store, notifsReadUpToKey(me), 100);
  writeMaxNotifMark(store, notifsClearUpToKey(me), 20);
  writeNotifIdList(store, notifsDismissedKey(me), ["n_gone"]);

  const incoming: NotificationItem[] = [
    notif("n_cleared", 20, false), // <= clearUpTo: dropped
    notif("n_gone", 150, false), // dismissed: dropped
    notif("n_early_before_inbox", 90, false), // stored before inbox loaded: promoted to read
    notif("n_single", 180, false), // individually marked read: stays read
    notif("n_fresh", 220, false), // newer and unread: stays unread
  ];
  const state = effectiveNotifState(store, me);
  assert.equal(isNotificationRead(incoming[3], state), true);
  assert.equal(isNotificationRead(incoming[4], state), false);

  const res = applyNotifStateToList(incoming, state);
  assert.equal(res.changed, true);
  assert.deepEqual(
    res.list.map((n) => [n.id, n.read]),
    [
      ["n_early_before_inbox", true],
      ["n_single", true],
      ["n_fresh", false],
    ],
  );

  // Re-applying is a no-op
  assert.equal(applyNotifStateToList(res.list, state).changed, false);
});

test("notifState: computeNotifWatermark merges list, extraTimestamps, and previous mark safely", () => {
  assert.equal(computeNotifWatermark([]), 0);
  assert.equal(computeNotifWatermark([], 50), 50);
  assert.equal(computeNotifWatermark([notif("a", 100), notif("b", NaN)], 50, [250, -10, Infinity]), 250);
});
