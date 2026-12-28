// TASK-154 test-1: the shipped copy of the old public records: what readers get, and what an author's removal hides.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { foldLegacyRemoved, isSnapshotLog, keepOwnOldRecords, LegacySnapshot, removedWith, type SnapshotFile } from "../src/legacySnapshot.ts";
import { compactLog, foldPostEdits, type LogEntry } from "../src/logfold.ts";
import { snapshot } from "./legacyFixtures.ts";

const [A, B, ATTESTER] = ["a", "b", "c"].map((c) => c.repeat(64));
let seq = 0;
const e = (author: string, body: object | string): LogEntry => ({ author, id: `e${++seq}`, ts: seq, sig: `s${seq}`, body: typeof body === "string" ? body : JSON.stringify(body) });
const comment = (author: string, id: string) => ({ id, post_id: "p1", author, text: id, timestamp: 1, sig: "s" });
const like = { liked: true, ts: 1, sig: "s" };

function rig(file: SnapshotFile, load: () => Promise<SnapshotFile> = async () => file) {
  let gone = new Set<string>();
  let ready = 0;
  let loads = 0;
  const copy = new LegacySnapshot({ load: () => (loads++, load()), removed: () => gone, onReady: () => void ready++ });
  return { copy, remove: (...pks: string[]) => void (gone = new Set(pks)), readies: () => ready, loads: () => loads };
}
/** Run `fn` as another build of the app (a testnet's web address), where the copy does not apply. */
async function elsewhere(fn: () => Promise<void>) {
  const old = process.env.RADICA_WEB_URL;
  process.env.RADICA_WEB_URL = `http://127.0.0.1:7520/v1/contract/web/${"2".repeat(44)}/`;
  try {
    await fn();
  } finally {
    if (old === undefined) delete process.env.RADICA_WEB_URL;
    else process.env.RADICA_WEB_URL = old;
  }
}

const full = () =>
  snapshot(
    {
      communities: [
        e(A, { type: "community_create", community: { id: "c_old", name: "Old" } }),
        e(A, { type: "community_mod_add", community_id: "c_old", target: B }),
        e(A, { type: "community_join", community_id: "c_x" }),
        e(A, { type: "community_leave", community_id: "c_y" }),
        e(B, { type: "community_join", community_id: "c_old" }),
      ],
      "post-edits": [e(A, { type: "edit", post: "p1", caption: "second text" })],
      reports: [e(A, { type: "report", target: `${B}:p`, hold: true })],
      directory: [e(A, { type: "hello" }), e(B, { type: "hello" })],
      "supporter-receipts": [e(ATTESTER, { type: "receipt", donor: A.toUpperCase() }), e(ATTESTER, { type: "receipt", donor: B })],
      [`reactions/${B}`]: [e(A, { type: "comment_like", commentKey: `${B}:c1` })],
    },
    { [B]: { p1: { comments: { [`${A}:c1`]: comment(A, "c1"), [`${B}:c2`]: comment(B, "c2") }, likes: { [A]: like, [B]: like } } } },
  );

describe("legacySnapshot: the copy", () => {
  it("only public logs may be in it", () => {
    for (const n of ["communities", "reports", `reactions/${A}`]) assert.equal(isSnapshotLog(n), true, n);
    for (const n of [`dm/${A}:${B}`, "room/x", `inbox/${A}`, `mailbox/${A}`, `devices/${A}`, "reactions/", `reactions/${A}/x`, `reactions/${A.toUpperCase()}`, `x/reactions/${A}`, "handles"])
      assert.equal(isSnapshotLog(n), false, n);
  });

  it("a private log is not shown even when the file has one", async () => {
    const { copy } = rig(snapshot({ [`dm/${A}:${B}`]: [e(A, { type: "chat" })] }));
    await copy.ready();
    assert.deepEqual(copy.log(`dm/${A}:${B}`), []);
  });

  it("the first read starts the load, once; onReady fires once", async () => {
    const r = rig(full());
    assert.deepEqual(r.copy.log("directory"), []);
    assert.equal(r.copy.feed(B), undefined);
    assert.equal(await r.copy.ready(), true);
    assert.equal(r.copy.log("directory").length, 2);
    await r.copy.ready();
    assert.deepEqual([r.loads(), r.readies()], [1, 1]);
  });

  it("a failed load says so, readers do not hammer it, and the next ready() tries again", async () => {
    let ok = false;
    const r = rig(full(), async () => {
      if (!ok) throw new Error("offline");
      return full();
    });
    assert.equal(await r.copy.ready(), false);
    for (let i = 0; i < 5; i++) assert.deepEqual(r.copy.log("directory"), []);
    assert.deepEqual([r.loads(), r.readies()], [1, 0]);
    ok = true;
    assert.equal(await r.copy.ready(), true);
    assert.equal(r.copy.log("directory").length, 2);
    assert.equal(r.readies(), 1);
  });

  it("a minute after a failed load, a read tries again by itself", async (ctx) => {
    ctx.mock.timers.enable({ apis: ["Date"], now: 1_000 });
    let ok = false;
    const r = rig(full(), async () => {
      if (!ok) throw new Error("offline");
      return full();
    });
    assert.equal(await r.copy.ready(), false);
    ok = true;
    ctx.mock.timers.setTime(60_999);
    assert.deepEqual(r.copy.log("directory"), []);
    assert.equal(r.loads(), 1);
    ctx.mock.timers.setTime(61_000);
    for (let i = 0; i < 3; i++) assert.deepEqual(r.copy.log("directory"), []); // one load, however many reads
    await new Promise((done) => setImmediate(done));
    assert.deepEqual([r.loads(), r.readies(), r.copy.log("directory").length], [2, 1, 2]);
  });

  it("is off, and known to be empty, while no container key is set", async () => {
    let readies = 0;
    const copy = new LegacySnapshot({ removed: () => new Set(), onReady: () => void readies++ }); // the real load; this run defines no key
    assert.equal(await copy.ready(), true);
    assert.deepEqual([copy.log("communities"), copy.feed(B), copy.countOf(A), readies], [[], undefined, 0, 0]);
  });

  it("a file of another version is not used", async () => {
    const r = rig({ ...full(), v: 2 });
    assert.equal(await r.copy.ready(), false);
    assert.deepEqual(r.copy.log("directory"), []);
  });

  it("is off, and known to be empty, in another app than the published one", () =>
    elsewhere(async () => {
      const r = rig(full());
      assert.equal(await r.copy.ready(), true);
      assert.deepEqual(r.copy.log("communities"), []);
      assert.equal(r.copy.feed(B), undefined);
      assert.equal(r.copy.countOf(A), 0);
      assert.equal(r.loads(), 0);
    }));

  it("keeps the same references until the set of removed authors changes", async () => {
    const r = rig(full());
    await r.copy.ready();
    const [log, feed] = [r.copy.log("directory"), r.copy.feed(B)];
    assert.equal(r.copy.log("directory"), log);
    assert.equal(r.copy.feed(B), feed);
    r.remove(A);
    const [log2, feed2] = [r.copy.log("directory"), r.copy.feed(B)];
    assert.notEqual(log2, log);
    assert.notEqual(feed2, feed);
    r.remove(A); // an edit made the fold run again: the same authors in a new Set
    assert.equal(r.copy.log("directory"), log2);
    assert.equal(r.copy.feed(B), feed2);
  });
});

describe("legacySnapshot: removal by the author", () => {
  it("only a legacy_remove entry counts, for its own author; other readers of post-edits ignore it", () => {
    const edit = e(A, { type: "edit", post: "p1", caption: "new" });
    const entries = [edit, e(B, { type: "legacy_remove", author: A }), e(A, "not json"), e(A, "null")];
    assert.deepEqual([...foldLegacyRemoved(entries)], [B]);
    assert.deepEqual([...foldPostEdits(entries).keys()], [`${A}:p1`]);
    const all = Object.fromEntries(entries.map((x) => [`${x.author}:${x.id}`, x]));
    assert.deepEqual(compactLog("post-edits", all), all);
  });

  it("hides every record of that person and nobody else's; edits, reports and running a community stay", async () => {
    const r = rig(full());
    await r.copy.ready();
    assert.equal(r.copy.countOf(A), 7); // join, leave, hello, receipt, reaction, comment, like
    const edits = r.copy.log("post-edits");
    r.remove(A);
    assert.deepEqual(r.copy.log("communities").map((x) => [x.author, JSON.parse(x.body).type]), [[A, "community_create"], [A, "community_mod_add"], [B, "community_join"]]);
    assert.equal(r.copy.log("post-edits"), edits);
    assert.equal(r.copy.log("reports").length, 1);
    assert.deepEqual(r.copy.log("directory").map((x) => x.author), [B]);
    assert.deepEqual(r.copy.log("supporter-receipts").map((x) => JSON.parse(x.body).donor), [B]);
    assert.deepEqual(r.copy.log(`reactions/${B}`), []);
    assert.deepEqual(r.copy.feed(B), { p1: { comments: { [`${B}:c2`]: comment(B, "c2") }, likes: { [B]: like } } });
    assert.equal(r.copy.raw("communities").length, 5); // `checkJoined` still sees the removed joins
    assert.equal(r.copy.countOf(A), 0);
    assert.ok(r.copy.countOf(B) > 0);
  });

  it("countOf equals what a removal hides, and is 0 when only kept records are left", async () => {
    const r = rig(snapshot({ "post-edits": [e(A, { type: "edit", post: "p", caption: "x" })], communities: [e(A, { type: "community_create", community: { id: "c_z" } })] }));
    await r.copy.ready();
    assert.equal(r.copy.countOf(A), 0);
    assert.equal(r.copy.countOf(""), 0);
  });

  it("an unreadable body is its author's, and nobody else's", () => {
    assert.equal(removedWith("directory", e(A, "{"), A), true);
    assert.equal(removedWith("supporter-receipts", e(ATTESTER, "{"), A), false);
    assert.equal(removedWith("communities", e(A, "{"), A), false);
  });
});

it("keepOwnOldRecords puts only one's own old-format records aside, and keeps them when the stores have dropped them", () => {
  const mem = new Map<string, string>();
  const store = { keys: () => [...mem.keys()], getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const [mine, theirs, moved, owned] = [e(A, { n: 1 }), e(B, { n: 2 }), { ...e(A, { n: 3 }), v: 2 }, e(A, { n: 4 })];
  const c = comment(A, "c1");
  mem.set("freenet_log_directory", JSON.stringify({ a: mine, b: theirs, c: moved }));
  mem.set(`freenet_log_reactions/${A}`, JSON.stringify({ a: owned }));
  mem.set("freenet_log_broken", "{");
  mem.set(`freenet_feed_${B}`, JSON.stringify({ posts: {
    p1: { comments: { [`${A}:c1`]: c, [`${B}:c2`]: comment(B, "c2"), [`${A}:c3`]: { ...comment(A, "c3"), v: 3 } }, likes: { [A]: like, [B]: like } },
    p2: { comments: {}, likes: { [A]: { ...like, v: 3 } } },
  } }));
  const want = { logs: { directory: [mine] }, feeds: { [B]: { p1: { comments: { [`${A}:c1`]: c }, likes: { [A]: like } } } } };
  keepOwnOldRecords(store, A);
  assert.deepEqual(JSON.parse(mem.get(`radica_own_old_records_${A}`)!), want);
  for (const k of store.keys()) if (k.startsWith("freenet_")) mem.delete(k);
  keepOwnOldRecords(store, A);
  assert.deepEqual(JSON.parse(mem.get(`radica_own_old_records_${A}`)!), want);
  keepOwnOldRecords(store, ATTESTER);
  assert.equal(mem.has(`radica_own_old_records_${ATTESTER}`), false, "nothing to keep, nothing written");
});
