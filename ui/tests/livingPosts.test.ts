import test from "node:test";
import assert from "node:assert/strict";
import { countWaterings, createLivingPosts, DAY_MS, isLivingPost, LIFE_MS, lifeOf, linfaIndex, livingUntil, orderKey, type LivingPostsDeps } from "../src/livingPosts.ts";
import { linfaOf, type Trust } from "../src/linfa.ts";
import { foldWaterings, stateSlotFor, utcDay, type LogEntry, type Watering } from "../src/logfold.ts";
import type { Post } from "../src/types.ts";

const H = 3_600_000;
const T0 = Date.UTC(2027, 0, 4, 10);
const post = (author: string, id: string, timestamp: number, extra: Partial<Post> = {}): Post =>
  ({ id, author, category: "thought", caption: id, timestamp, sig: "", likes: {}, comments: {}, ...extra }) as Post;
const living = (author: string, id: string, timestamp = T0): Post => post(author, id, timestamp, { event_date: livingUntil(timestamp) });
const w = (by: string, ts: number, postId = "p"): Watering => ({ by, postId, ts });
const entry = (author: string, ts: number, postId: string, day = utcDay(ts), id?: string): LogEntry => {
  const body = { type: "post_water", postId, day };
  return { author, id: id ?? stateSlotFor(body)!, ts, body: JSON.stringify(body), sig: "" };
};
const trust: Trust = (k) => (k.startsWith("friend") || k === "me" ? 1 : k.startsWith("fof") ? 2 : 0);
const yes = () => true;
const P = { author: "a", timestamp: T0 };

test("marker: exactly timestamp + 7 days, never on an event, no throw on an absurd time", () => {
  assert.ok(isLivingPost(living("a", "p")));
  assert.ok(!isLivingPost({ ...living("a", "p"), category: "event" }));
  assert.ok(!isLivingPost(post("a", "p", T0)));
  assert.ok(!isLivingPost({ ...living("a", "p"), timestamp: T0 + 1 }));
  assert.ok(!isLivingPost({ ...living("a", "p"), timestamp: 1e300 }));
});

test("fold: an entry outside the slot of its own signed day is ignored", () => {
  const ok = entry("x", T0, "p");
  const list = [ok, entry("y", T0, "p", utcDay(T0) - 1), entry("z", T0, "p", utcDay(T0), "free-id")];
  assert.deepEqual(foldWaterings(list), [{ by: "x", postId: "p", ts: T0 }]);
});

test("one a day across logs: the earliest, in any order; a new day starts at UTC midnight", () => {
  const midnight = Date.UTC(2027, 0, 6);
  const logs: [string, Watering[]][] = [["b", [w("x", midnight - 2), w("x", midnight)]], ["a", [w("x", midnight - 1)]]];
  for (const l of [logs, [...logs].reverse()]) {
    const got = countWaterings(l, midnight + H);
    assert.deepEqual(got.get("b:p")?.map((x) => x.ts), [midnight - 2, midnight]);
    assert.equal(got.get("a:p"), undefined);
  }
  assert.equal(countWaterings([["a", [w("x", midnight + H)]]], midnight).size, 0, "a future one");
});

test("life: weights, cap of 7 days ahead, before the post and by its author do not count, no return", () => {
  const end0 = T0 + LIFE_MS;
  const day3 = T0 + 3 * DAY_MS;
  assert.equal(lifeOf(P, [w("friend", day3)], trust, yes).end, end0 + DAY_MS);
  assert.equal(lifeOf(P, [w("fof", day3)], trust, yes).end, end0 + DAY_MS / 2);
  assert.equal(lifeOf(P, Array.from({ length: 50 }, (_, i) => w(`friend${i}`, day3)), trust, yes).end, day3 + LIFE_MS);
  assert.deepEqual(lifeOf(P, [w("friend", T0 - 1), w("a", day3)], trust, yes), { end: end0, counted: [] });
  assert.equal(lifeOf(P, [w("friend", end0 + 1), w("friend2", end0 + 2)], trust, yes).end, end0);
  // backdating: on time it counts, but never more than 7 days after its own date
  assert.equal(lifeOf(P, [w("friend", T0 + H)], trust, yes).end, end0 + H);
});

test("strangers: 10 or 1,000 give one day, Linfa is not asked once it is spent, without it they give nothing", () => {
  for (const n of [10, 1000]) {
    let asked = 0;
    const list = Array.from({ length: n }, (_, i) => w(`s${i}`, T0 + 3 * DAY_MS + i));
    assert.equal(lifeOf(P, list, trust, () => (asked++, true)).end, T0 + LIFE_MS + DAY_MS);
    assert.equal(asked, 10);
    assert.equal(lifeOf(P, list, trust, () => false).end, T0 + LIFE_MS);
  }
});

test("order key: lifts, falls to the timestamp in 24 h, never drops on a new watering, strangers do not lift", () => {
  const at = T0 + 3 * DAY_MS;
  const life = (...l: Watering[]) => lifeOf(P, l, trust, yes);
  const key = (now: number, ...l: Watering[]) => orderKey(P, life(...l), now);
  assert.equal(key(at, w("friend", at)), at - 3 * H);
  assert.equal(key(at, w("friend", at), w("friend2", at)), at - 1.5 * H);
  assert.equal(key(at, w("fof", at)), at - 6 * H);
  assert.equal(key(at + DAY_MS, w("friend", at)), T0);
  assert.equal(key(at, w("stranger", at)), T0);
  for (let h = 0; h < 24; h++) {
    assert.ok(key(at + h * H, w("friend", at), w("fof", at + h * H)) >= key(at + h * H, w("friend", at)));
    assert.ok(key(at + h * H, w("friend", at)) > key(at + (h + 1) * H, w("friend", at)));
  }
});

function holder(over: Partial<LivingPostsDeps> = {}) {
  const s = { now: T0, version: 0, logs: [] as [string, Watering[]][], loaded: new Set<string>(), posts: [] as Post[], wot: { trustTier: trust } };
  const h = createLivingPosts({
    logs: () => s.logs, version: () => s.version, hasLoaded: (k) => s.loaded.has(k), wot: () => s.wot,
    hidden: () => (k) => k === "friendHidden", posts: () => s.posts, me: () => "me", now: () => s.now, ...over,
  });
  return { s, h };
}

test("holder: checking until the log is read, then alive or withered; hidden waterers left out; my watering of today", () => {
  const { s, h } = holder();
  const p = living("a", "p");
  assert.equal(h.life(post("a", "n", T0)), null);
  assert.equal(h.orderKey(post("a", "n", T0)), T0);
  assert.equal(h.life(p)?.state, "alive");
  s.now = T0 + LIFE_MS + H;
  assert.equal(h.life(p)?.state, "checking");
  assert.ok(h.isGone(p));
  s.loaded.add("a");
  assert.equal(h.life(p)?.state, "withered");
  s.logs = [["a", [w("me", T0 + 2 * DAY_MS), w("friendHidden", T0 + 2 * DAY_MS)]]];
  s.version++;
  assert.equal(h.life(p)?.state, "alive");
  assert.deepEqual(h.life(p)?.waterers, ["me"]);
  assert.equal(h.wateredToday(), null);
  s.now = T0 + 2 * DAY_MS + H;
  assert.equal(h.wateredToday(), "a:p");
  assert.ok(h.life(p)?.mine);
  assert.ok(!h.life(living("a", "q"))?.mine);
});

test("holder: a stranger counts only with Linfa, the same by the index as over all posts", () => {
  const { s, h } = holder();
  const comment = (author: string) => ({ c: { id: "c", post_id: "x", author, text: "hi", timestamp: T0, sig: "" } });
  const held = [living("a", "p"), post("friend", "x", T0, { comments: comment("s1") }), post("s2", "y", T0 - DAY_MS), post("friend", "z", T0, { likes: { s3: { liked: true, ts: T0, sig: "" } } })];
  s.posts = held;
  s.now = T0 + 3 * DAY_MS;
  s.logs = [["a", ["s1", "s2", "s3", "s4"].map((k) => w(k, s.now))]];
  assert.deepEqual(h.life(held[0])?.waterers.sort(), ["s1", "s2"]);
  const index = linfaIndex([...held, ...held]);
  for (const k of ["s1", "s2", "s3", "s4", "a", "friend"]) assert.equal(linfaOf(index.get(k) ?? [], k, trust, s.now).total, linfaOf(held, k, trust, s.now).total);
});

test("holder: logs to refresh are bounded, rotate, and a silent log waits its turn", () => {
  const { s, h } = holder();
  s.posts = Array.from({ length: 25 }, (_, i) => living(i === 24 ? "friend" : `s${i}`, "p", T0 + i));
  const first = h.logsToRefresh();
  assert.equal(first.length, 10);
  assert.equal(first[0], "reactions/friend");
  assert.equal(new Set([...first, ...h.logsToRefresh(), ...h.logsToRefresh()]).size, 25);
  assert.deepEqual(h.logsToRefresh(), []);
  s.loaded.add("friend");
  assert.deepEqual(h.logsToRefresh(), ["reactions/friend"]);
  s.now += 60_000;
  assert.equal(h.logsToRefresh().length, 11);
});
