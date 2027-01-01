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

test("life: a person's own day is spent even on a post where it gives nothing, and arrival order never matters", () => {
  // the earliest of the day went to a post by themself: the later one, to somebody else, does not count either
  const at = T0 + 3 * DAY_MS;
  const got = countWaterings([["friend", [w("friend", at, "own")]], ["a", [w("friend", at + H)]]], at + DAY_MS);
  assert.equal(got.get("a:p"), undefined);
  const list = [w("friend", at), w("fof", at + H), w("s1", at + 2 * H), w("friend2", at + DAY_MS), w("s2", T0 + 8 * DAY_MS)];
  const end = lifeOf(P, list, trust, yes).end;
  for (let i = 0; i < list.length; i++) assert.equal(lifeOf(P, [...list.slice(i), ...list.slice(0, i)].reverse(), trust, yes).end, end);
});

test("life: never more than 7 days ahead and never shorter, whatever is added", () => {
  let end = T0 + LIFE_MS;
  const list: Watering[] = [];
  for (let d = 0; d < 40; d++) {
    const ts = T0 + d * DAY_MS + H;
    list.push(w("friend", ts), w("s" + d, ts + 1));
    const next = lifeOf(P, list, trust, yes).end;
    assert.ok(next >= end && next <= ts + 1 + LIFE_MS, `day ${d}`);
    end = next;
  }
});

// Known limit (spec): `ts` is the signer's. One friend can sign a whole chain of past days at once.
test("backdating: days nobody used can be filled later, one a day each, and never past 7 days from the last date", () => {
  const now = T0 + 30 * DAY_MS;
  const chain = Array.from({ length: 30 }, (_, d) => w("friend", T0 + d * DAY_MS + H));
  assert.equal(lifeOf(P, [], trust, yes).end < now, true);
  assert.ok(lifeOf(P, chain, trust, yes).end <= chain.at(-1)!.ts + LIFE_MS);
  // a stranger's chain is worth one day in all, so it cannot bring the post back
  assert.equal(lifeOf(P, chain.map((x) => ({ ...x, by: "s1" })), trust, yes).end <= T0 + LIFE_MS + DAY_MS, true);
});

test("order key: a crowd of friends stays under the watering's own time, a fresh post is not pushed down, an old watering is no lift", () => {
  const at = T0 + 3 * DAY_MS;
  const crowd = Array.from({ length: 200 }, (_, i) => w(`friend${i}`, at));
  assert.ok(orderKey(P, lifeOf(P, crowd, trust, yes), at) < at);
  assert.equal(orderKey(P, lifeOf(P, [w("friend", T0 + H)], trust, yes), T0 + H), T0);
  assert.equal(orderKey(P, lifeOf(P, [w("friend", at)], trust, yes), at + 5 * DAY_MS), T0);
});

test("holder: offline a post past its end stays unknown, and a new web of trust or a hidden waterer changes the life", () => {
  const { s, h } = holder();
  const p = living("a", "p");
  s.logs = [["a", [w("x", T0 + 3 * DAY_MS)]]];
  s.now = T0 + LIFE_MS + 12 * H;
  for (let i = 0; i < 5; i++, s.now += H) assert.equal(h.life(p)?.state, "checking"); // the log never loads
  s.now = T0 + LIFE_MS + 12 * H;
  s.loaded.add("a");
  assert.equal(h.life(p)?.state, "withered");
  s.wot = { trustTier: (k) => (k === "x" ? 1 : 0) };
  assert.equal(h.life(p)?.state, "alive");
});

test("holder: loaded logs are asked again for at most 50 authors, hidden authors never", () => {
  const { s, h } = holder();
  s.posts = [...Array.from({ length: 80 }, (_, i) => living(`s${i}`, "p", T0 + i)), living("friendHidden", "p"), post("normal", "n", T0)];
  for (const p of s.posts) s.loaded.add(p.author);
  const got = h.logsToRefresh();
  assert.equal(got.length, 50);
  assert.ok(!got.includes("reactions/friendHidden") && !got.includes("reactions/normal"));
});

/** A holder that counts how often the held posts and logs are read. */
function floodHolder(waterings: Watering[], posts: Post[]) {
  const runs = { posts: 0, logs: 0 };
  const { s, h } = holder({
    posts: () => (runs.posts++, s.posts),
    logs: () => (runs.logs++, s.logs),
  });
  s.posts = posts;
  s.logs = [["a", waterings]];
  return { s, h, runs };
}

test("flood: 5,000 strangers without Linfa over 500 living posts: one index, one fold, a day at most", () => {
  const at = T0 + 3 * DAY_MS;
  const posts = Array.from({ length: 500 }, (_, i) => living("a", `p${i}`, T0 + i));
  const { s, h, runs } = floodHolder(Array.from({ length: 5000 }, (_, i) => w(`s${i}`, at + i, `p${i % 500}`)), posts);
  s.now = at + H;
  for (let redraw = 0; redraw < 10; redraw++) for (const p of posts) assert.deepEqual(h.life(p)?.waterers, []);
  assert.deepEqual({ posts: runs.posts, logs: runs.logs }, { posts: 1, logs: 1 });
});

test("flood: strangers with Linfa are asked only until their day is spent", () => {
  const at = T0 + 3 * DAY_MS;
  let asked = 0;
  const list = Array.from({ length: 5000 }, (_, i) => w(`s${i}`, at + i));
  const span = lifeOf(P, list, trust, () => (asked++, true));
  assert.equal(span.end, T0 + LIFE_MS + DAY_MS);
  assert.equal(asked, 10);
  assert.equal(span.counted.length, 10);
});

test("flood: strangers on a post whose 7 days are still full spend their day too", () => {
  let asked = 0;
  const span = lifeOf(P, Array.from({ length: 5000 }, (_, i) => w(`s${i}`, T0 + i)), trust, () => (asked++, true));
  assert.ok(span.end - T0 - LIFE_MS < 5000);
  assert.deepEqual([asked, span.counted.length], [10, 10]);
});
