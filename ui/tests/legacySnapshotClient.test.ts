// TASK-154 test-2: the real `FreenetClient` with an injected copy of the old records (loader hooks as in dmWakeup.test.ts;
// the node's secret store is a Map).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import type { SnapshotFile } from "../src/legacySnapshot.ts";
import type { FeedState, UserIdentity } from "../src/types.ts";
import type { LogEntry } from "../src/logfold.ts";
import { AI_REPORTERS, RADICA_MAINTAINER } from "../src/types.ts";
import { safeStorage } from "../src/storage.ts";
import { keyed, newEntry, newPost, oldComment, oldEntry, oldLike, person, snapshot } from "./legacyFixtures.ts";

const node = new Map<string, string>();
(globalThis as any).__node = node;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "./delegate.ts") return { url: "stub:node", shortCircuit: true };
    if (spec === "@desert-ant-labs/moderator") return { url: "stub:model", shortCircuit: true };
    if (/\.(wasm|css)$|\?url$|\.wasm\?/.test(spec)) return { url: "stub:asset", shortCircuit: true };
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".")) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
  load(url, ctx, next) {
    if (url === "stub:asset") return { format: "module", source: "export default ''", shortCircuit: true };
    if (url === "stub:model") return { format: "module", source: "export const Moderator = { load: async () => ({ analyze: async () => ({}) }) };", shortCircuit: true };
    if (url === "stub:node")
      return {
        format: "module",
        source: `const n = globalThis.__node;
          export const nodeGet = async (k) => n.get(k) ?? null, nodeRead = nodeGet, nodePut = async (k, v) => void n.set(k, v), nodeAppKey = async () => null;`,
        shortCircuit: true,
      };
    return next(url, ctx);
  },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
const { FreenetClient } = await import("../src/freenet.ts");
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = ((fn: () => void, ms = 0) => {
  const timer = realTimeout(fn, ms);
  if (ms > 5_000) timer.unref(); // `setIdentity` starts long waits for the node, which would keep the process open
  return timer;
}) as typeof setTimeout;

let seed = 60;
/** A new person's client, offline unless `online`, with `file` as the shipped copy; `fail(true)`: it does not load. */
function client(file: SnapshotFile, me: UserIdentity = person(++seed), online = false) {
  for (const k of safeStorage.keys()) safeStorage.removeItem(k);
  node.clear();
  const c = new FreenetClient() as any;
  const pushed: { id: string; value: any }[] = [];
  let failing = false;
  c.legacy.deps.load = async () => {
    if (failing) throw new Error("no chunk");
    return file;
  };
  c.logs.scheduleRetry = () => 0;
  c.feeds.deps.net = { getText: async () => null, push: async (id: string, value: any) => void pushed.push({ id, value }), liveAge: () => null, liveIds: () => [] };
  c.logs.deps.net = { get: async () => null, push: async (id: string, value: any) => void pushed.push({ id, value }), liveAge: () => null };
  c.refreshLog = async () => {};
  c.isConnected = online;
  c.me = me.pubkey;
  c.identity = me;
  c.joinedReady = Promise.resolve();
  return { c, me, pushed, fail: (on: boolean) => void (failing = on), mine: (log: string) => stored(log).filter((e) => e.author === me.pubkey).map((e) => JSON.parse(e.body)) };
}
const stored = (log: string): LogEntry[] => Object.values(JSON.parse(safeStorage.getItem(`freenet_log_${log}`) || "{}"));
const settle = () => new Promise((r) => setTimeout(r, 150)); // logAppend waits 30 ms, then grinds
const OWNER = person(50);
const create = (s: UserIdentity, id: string) => oldEntry("communities", s, `create-${id}`, { type: "community_create", community: { id, name: id, description: "" } });
const join = (s: UserIdentity, id: string, ts = 150) => oldEntry("communities", s, `join-${id}`, { type: "community_join", community_id: id }, ts);

test("an old community keeps its owner, moderators and bans, and its name cannot be taken", async () => {
  const thief = person(51);
  const mod = person(52);
  const { c, mine } = client(
    snapshot({
      communities: [
        await create(OWNER, "c_garden"),
        await oldEntry("communities", OWNER, "m", { type: "community_mod_add", community_id: "c_garden", target: mod.pubkey }, 160),
        await oldEntry("communities", mod, "b", { type: "community_ban", community_id: "c_garden", target: thief.pubkey }, 170),
      ],
    }),
    thief,
  );
  await assert.rejects(c.createCommunity(thief, "Garden", "garden", "mine now"), /already exists/);
  const garden = await c.getCommunity("garden");
  assert.equal(garden.creator, OWNER.pubkey);
  assert.deepEqual(garden.moderators, [OWNER.pubkey, mod.pubkey]);
  assert.deepEqual(garden.banned_members, [thief.pubkey]);
  // one written straight to the network later does not win either
  await c.logs.take("communities", keyed(await newEntry("communities", thief, "steal", { type: "community_create", community: { id: "c_garden", name: "stolen" } }, 900)));
  assert.equal((await c.getCommunity("garden")).creator, OWNER.pubkey);
  assert.deepEqual(mine("communities").map((b: any) => b.community.name), ["stolen"], "only what the test put there");
});

test("createCommunity fails while the copy cannot be loaded, and works once it can", async () => {
  const { c, me, mine, fail } = client(snapshot({ communities: [await create(OWNER, "c_garden")] }));
  fail(true);
  await assert.rejects(c.createCommunity(me, "Garden", "garden", "x"), /could not load its copy of the old communities/);
  await assert.rejects(c.createCommunity(me, "Fresh", "fresh", "x"), /could not load/);
  assert.deepEqual(mine("communities"), []);
  fail(false);
  await assert.rejects(c.createCommunity(me, "Garden", "garden", "x"), /already exists/);
  await c.createCommunity(me, "Fresh", "fresh", "x");
  assert.equal((await c.getCommunity("fresh")).creator, me.pubkey);
});

test("setIdentity publishes a community of mine only when neither the network nor the copy has it", async () => {
  const me = person(53);
  const local = JSON.stringify(["c_old", "c_unsent"].map((id) => ({ id, name: id, slug: id.slice(2), description: "", creator: me.pubkey })));
  const r = client(snapshot({ communities: [await create(me, "c_old")] }), me);
  const published = () => r.mine("communities").filter((b: any) => b.type === "community_create").map((b: any) => b.community.id);
  safeStorage.setItem("freenet_communities", local);

  r.fail(true);
  r.c.setIdentity(me);
  await settle();
  assert.deepEqual(published(), [], "the copy did not load: an old one would look unpublished");

  r.fail(false);
  r.c.setIdentity(me);
  await settle();
  assert.deepEqual(published(), ["c_unsent"]);
});

test("setIdentity publishes nothing when the identity changed while the copy loaded", async () => {
  const [me, next] = [person(54), person(55)];
  const r = client(snapshot(), me);
  safeStorage.setItem("freenet_communities", JSON.stringify([{ id: "c_mine", name: "m", creator: me.pubkey }]));
  let release!: (f: SnapshotFile) => void;
  r.c.legacy.deps.load = () => new Promise<SnapshotFile>((ok) => (release = ok));
  r.c.setIdentity(me);
  r.c.setIdentity(next);
  release(snapshot());
  await settle();
  assert.deepEqual(stored("communities"), []);
});

const onNode = (me: UserIdentity) => JSON.parse(node.get(`joined:${me.pubkey}`) ?? "null");
/** The network's log comes in with something new (an unchanged one does not run `checkJoined`). */
let news = 0;
const take = async (c: any) => {
  const before = Object.fromEntries(stored("communities").map((e) => [`${e.author}:${e.id}`, e]));
  await c.logs.take("communities", { ...before, ...keyed(await newEntry("communities", OWNER, `n${++news}`, { type: "community_leave", community_id: "c_none" })) });
};

test("checkJoined: an old join is not a lost one; a lost one is joined again", async () => {
  const me = person(56);
  const { c, mine } = client(snapshot({ communities: [await create(OWNER, "c_a"), await create(OWNER, "c_b"), await join(me, "c_a")] }), me);
  c.joinedOnNode = new Set(["c_a", "c_b"]);
  c.logs.markLoaded("post-edits");
  await take(c);
  await settle();
  assert.deepEqual(mine("communities"), [{ type: "community_join", community_id: "c_b" }]);
});

test("checkJoined touches neither the log nor the node's list when the copy does not load, or my removal is not known", async () => {
  const me = person(57);
  const r = client(snapshot({ communities: [await create(OWNER, "c_a"), await join(me, "c_a")] }), me);
  const keep = JSON.stringify(["c_a", "c_zz"]);
  node.set(`joined:${me.pubkey}`, keep);
  r.c.joinedOnNode = new Set(["c_a", "c_zz"]);
  r.fail(true);
  await take(r.c);
  await settle();
  assert.equal(r.c.communitiesLoaded, false);
  r.fail(false);
  await take(r.c); // c_zz looks lost, and post-edits (my removal) has not answered
  await settle();
  assert.equal(node.get(`joined:${me.pubkey}`), keep);
  assert.deepEqual(r.mine("communities"), []);
});

test("once the copy loads after a failure, a lost join and an unpublished community of mine are sent, once", async () => {
  const me = person(71);
  const r = client(snapshot({ communities: [await create(OWNER, "c_a")] }), me);
  safeStorage.setItem("freenet_communities", JSON.stringify([{ id: "c_mine", name: "m", creator: me.pubkey }]));
  r.fail(true);
  r.c.setIdentity(me);
  r.c.joinedReady = Promise.resolve();
  r.c.joinedOnNode = new Set(["c_a"]);
  r.c.logs.markLoaded("post-edits");
  await take(r.c);
  await settle();
  assert.deepEqual(r.mine("communities"), []);
  r.fail(false);
  await r.c.legacy.ready();
  await settle();
  assert.equal(r.c.communitiesLoaded, true);
  assert.deepEqual(r.mine("communities").map((b: any) => b.type).sort(), ["community_create", "community_join"]);
});

test("removing my old records: count, one signed entry, old joins forgotten and not published again", async () => {
  const me = person(58);
  const { c, mine, pushed } = client(
    snapshot({
      communities: [await create(me, "c_own"), await create(OWNER, "c_a"), await join(me, "c_a")],
      "post-edits": [await oldEntry("post-edits", me, "ed", { type: "edit", post: "p1", caption: "second" })],
      directory: [await oldEntry("directory", me, "h", { type: "hello", display_name: "me" })],
    }),
    me,
    true,
  );
  assert.equal(await c.legacyRecordCount(), 2); // the join and the hello
  c.joinedOnNode = new Set(["c_a"]);
  c.logs.markLoaded("post-edits");
  c.logs.markLoaded("communities");
  assert.deepEqual((await c.getCommunity("a")).members.includes(me.pubkey), true);
  await c.removeLegacyRecords();
  await settle();
  assert.equal(await c.legacyRecordCount(), 0);
  assert.deepEqual(mine("post-edits"), [{ type: "legacy_remove" }]);
  assert.deepEqual(pushed.map((p) => [p.id, Object.values(p.value.entries).length]), [["log:post-edits", 1]], "nothing else is sent");
  assert.equal((await c.getCommunity("a")).members.includes(me.pubkey), false);
  assert.equal((await c.getCommunity("own")).creator, me.pubkey, "what I run stays mine");
  assert.deepEqual(onNode(me), ["c_own"]);
  assert.deepEqual(c.logEntries("directory"), []);
  assert.equal(c.logEntries("post-edits").length, 2, "my old edit still shows");
  await take(c); // the next network read
  c.joinedOnNode = new Set(["c_a"]); // another device's older list
  await take(c);
  await settle();
  assert.deepEqual(mine("communities"), []);
  await c.toggleJoinCommunity(me, "c_a"); // joining again by hand works
  assert.equal((await c.getCommunity("a")).members.includes(me.pubkey), true);
});

test("removing offline keeps the request on the device, hides the records at once and says it is unsent", async () => {
  const me = person(59);
  const { c, mine, pushed } = client(snapshot({ directory: [await oldEntry("directory", me, "h", { type: "hello" })] }), me);
  assert.equal(await c.legacyRecordCount(), 1);
  await c.removeLegacyRecords();
  assert.equal(await c.legacyRecordCount(), 0);
  assert.equal(c.hasUnsentLog("post-edits"), true);
  assert.deepEqual(mine("post-edits"), [{ type: "legacy_remove" }]);
  assert.deepEqual(pushed, []);
});

test("deleting, editing and un-liking an old record writes a new one that wins; no old one is stored, sent or backed up", async () => {
  const [me, other] = [person(50 + 32), person(83)];
  const post = await newPost(OWNER, "p1");
  const reactions = `reactions/${me.pubkey}`;
  const file = snapshot(
    { [reactions]: [await oldEntry(reactions, other, "r", { type: "comment_like" })], communities: [await create(OWNER, "c_a")], "post-edits": [await oldEntry("post-edits", other, "e", { type: "edit", post: "x", caption: "old caption" })] },
    {
      [OWNER.pubkey]: {
        p1: {
          comments: keyed(await oldComment(me, "p1", "c1"), await oldComment(me, "p1", "c2"), await oldComment(other, "p1", "c3")),
          likes: { [me.pubkey]: await oldLike(me, OWNER, "p1"), [other.pubkey]: await oldLike(other, OWNER, "p1") },
        },
      },
      [me.pubkey]: { mine: { comments: keyed(await oldComment(other, "mine", "c4")) } },
    },
  );
  const { c, pushed } = client(file, me, true);
  const key = `freenet_feed_${OWNER.pubkey}`;
  safeStorage.setItem(key, JSON.stringify({ owner: OWNER.pubkey, posts: { p1: post }, following: [] } satisfies FeedState));
  safeStorage.setItem(`freenet_feed_${me.pubkey}`, JSON.stringify({ owner: me.pubkey, posts: { mine: await newPost(me, "mine") }, following: [] } satisfies FeedState));
  await c.legacy.ready();
  const shown = async () => (await c.getFeed(OWNER.pubkey)).posts.p1;
  assert.equal(Object.keys((await shown()).comments).length, 3);

  assert.equal(await c.deleteComment(me, OWNER.pubkey, "p1", `${me.pubkey}:c1`), true);
  assert.equal(await c.editComment(me, OWNER.pubkey, "p1", `${me.pubkey}:c2`, "better"), true);
  assert.equal(await c.toggleLike(me, OWNER.pubkey, "p1"), false);
  assert.equal(await c.deleteComment(me, OWNER.pubkey, "p1", `${other.pubkey}:c3`), false, "not mine");
  await settle();

  const now = await shown();
  assert.equal(now.comments[`${me.pubkey}:c1`].text, "");
  assert.equal(now.comments[`${me.pubkey}:c2`].text, "better");
  assert.equal(now.comments[`${other.pubkey}:c3`].text, "text c3");
  assert.deepEqual([now.likes[me.pubkey].liked, now.likes[other.pubkey].liked], [false, true]);

  assert.ok((await c.getFeed(me.pubkey)).posts.mine.comments[`${other.pubkey}:c4`], "shown on my own feed");
  assert.equal(c.logEntries(reactions).length, 1);
  const saved = JSON.parse(safeStorage.getItem(key)!).posts.p1;
  assert.deepEqual(Object.keys(saved.comments).sort(), [`${me.pubkey}:c1`, `${me.pubkey}:c2`]);
  assert.deepEqual(Object.keys(saved.likes), [me.pubkey]);
  // a write to a log on the list, then everything that leaves the device
  await c.toggleJoinCommunity(me, "c_a");
  await c.logAppend("post-edits", { type: "edit", post: "mine", caption: "z" }, { flush: true });
  const backup = JSON.stringify(c.exportBackup());
  assert.ok(backup.includes("community_join") && pushed.length >= 5, "there was something to look at");
  for (const [what, text] of [["storage", JSON.stringify(safeStorage.keys().map((k: string) => safeStorage.getItem(k)))], ["push", JSON.stringify(pushed)], ["backup", backup]])
    for (const secret of [other.pubkey, "old caption", "text c"]) assert.equal(text.includes(secret), false, `${what} holds ${secret}`);
});

test("moderation still applies to old comments: held (also by an old hold), reported and hidden authors go; an author still sees their own", async () => {
  const [me, ann, bob, cat, dan] = [84, 85, 86, 87, 88].map(person);
  const by = (author: string, log: string, id: string, body: object): LogEntry => ({ author, id, ts: 50, sig: "s", body: JSON.stringify(body) });
  const comments = keyed(...(await Promise.all([me, ann, bob, cat, dan].map((s, i) => oldComment(s, "p1", `c${i}`)))));
  const { c } = client(
    snapshot({ reports: [by(AI_REPORTERS[0], "reports", "h1", { type: "report", target: `${ann.pubkey}:c1`, hold: true }), by(AI_REPORTERS[0], "reports", "h0", { type: "report", target: `${me.pubkey}:c0`, hold: true })] }, { [OWNER.pubkey]: { p1: { comments } } }),
    me,
  );
  safeStorage.setItem(`freenet_feed_${OWNER.pubkey}`, JSON.stringify({ owner: OWNER.pubkey, posts: { p1: await newPost(OWNER, "p1") }, following: [] }));
  const list = `blocklist/${RADICA_MAINTAINER}`;
  c.logs.save(list, [by(RADICA_MAINTAINER, list, "r", { type: "report", target: `${bob.pubkey}:c2` }), by(RADICA_MAINTAINER, list, "b", { type: "block", target: cat.pubkey, on: true })]);
  await c.legacy.ready();
  const shown = Object.values<any>((await c.getFeed(OWNER.pubkey)).posts.p1.comments);
  assert.equal(shown.length, 5);
  const policy = c.moderationPolicy();
  assert.deepEqual(shown.filter((x) => !policy.isCommentHidden(x)).map((x) => x.id).sort(), ["c0", "c4"]);
});
