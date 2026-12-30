// TASK-154 test-3: scripts/legacy-snapshot.mjs on fixtures (no node).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as ed from "@noble/ed25519";
import { capture, captureFeed, captureLog, pruneFile, publishable, reader, serialize } from "../scripts/legacy-snapshot.mjs";
import { bytesToHex, formatCommentSignatureMessage, formatLikeSignatureMessage, formatLogEntryMessage, verifyAuthorSignature } from "../src/crypto.ts";
import { CURRENT, LEGACY } from "../src/legacy.ts";
import { isSnapshotLog, type SnapshotFile } from "../src/legacySnapshot.ts";
import { foldCommunities, type LogEntry } from "../src/logfold.ts";
import { AI_REPORTERS, RADICA_MAINTAINER, type Comment, type UserIdentity } from "../src/types.ts";
import { appPath, connectMessage, toBase58 } from "../src/whoiam.ts";
import { survivesStrictVerify } from "../../shared/legacyFilter.js";
import { keyed, newEntry, newPost, oldComment, oldEntry, oldLike, person, snapshot } from "./legacyFixtures.ts";

const NOW = 10_000;
const [ALICE, BOB, CARL, ATTESTER] = [11, 12, 13, 14].map(person);
const ids = (es: { id: string }[]) => es.map((e) => e.id).sort();
const log = async (name: string, entries: Record<string, unknown>, ctx: object = {}): Promise<LogEntry[]> => captureLog(name, entries as Record<string, LogEntry>, { now: NOW, ...ctx });
const feed = async (posts: Record<string, unknown>, ctx: object = {}, more: object = {}) => captureFeed({ posts, ...more }, ALICE.pubkey, { now: NOW, ...ctx });

/** A signature "delegated" to the identity point: it passes the JS verifier for any message, `verify_strict` refuses it. */
async function weak(s: UserIdentity) {
  const base = `http://127.0.0.1:7509${appPath()}`;
  const challenge = `wd1.01${"00".repeat(31)}.cafe`;
  const cert = { base, challenge, ts: 1, sig: bytesToHex(await ed.signAsync(connectMessage(ed.etc.hexToBytes(s.pubkey), base, challenge, 1), s.secretKey!)) };
  return { sig: `58${"66".repeat(31)}01${"00".repeat(31)}`, cert }; // R = the base point, S = 1
}

describe("capture: log entries", () => {
  it("keeps an old-format entry with a valid signature, and only its known fields", async () => {
    const e = await oldEntry("directory", BOB, "h", { type: "hello" });
    assert.deepEqual(await log("directory", keyed({ ...e, extra: "x" } as LogEntry)), [e]);
  });

  it("leaves out bad signatures, weak keys, the current format, future dates, wrong keys and broken bodies", async () => {
    const ok = await oldEntry("directory", BOB, "ok", { type: "x" });
    const e = { ...ok, id: "weak", ...(await weak(BOB)) };
    assert.equal(await verifyAuthorSignature(formatLogEntryMessage("directory", e.author, e.id, e.ts, e.body), e.sig, e.author, e.cert), true, "the JS verifier alone would take it");
    const bad = {
      ...keyed(
        e,
        { ...ok, id: "forged" },
        { ...(await oldEntry("directory", BOB, "changed", { type: "x" })), body: '{"type":"evil"}' },
        await oldEntry("greenhouse", BOB, "otherlog", { type: "x" }),
        await newEntry("directory", BOB, "v2", { type: "x" }),
        await oldEntry("directory", BOB, "future", { type: "x" }, NOW + 1),
        await oldEntry("directory", BOB, "notjson", "{"),
        await oldEntry("directory", BOB, "x".repeat(101), { type: "x" }),
      ),
      [`${CARL.pubkey}:ok`]: ok,
    };
    assert.deepEqual(ids(await log("directory", { ...bad, ...keyed(ok) })), ["ok"]);
  });

  it("a newer entry it refuses does not take the good one with it; a newer one in the current format does", async () => {
    const ok = await oldEntry("directory", BOB, "ok", { type: "hello" });
    const refused = keyed(
      ok,
      await oldEntry("directory", BOB, "future", { type: "hello" }, NOW + 1),
      { ...ok, id: "forged", ts: 150 },
      { ...ok, id: "weak", ts: 160, ...(await weak(BOB)) },
    );
    assert.deepEqual(ids(await log("directory", refused)), ["ok"]);
    assert.deepEqual(await log("directory", { ...refused, ...keyed(await newEntry("directory", BOB, "v2", { type: "hello" })) }), []);
  });

  it("supporter receipts: only `receipt`; reports: only the AI helpers'", async () => {
    const receipts = keyed(await oldEntry("supporter-receipts", ATTESTER, "yes", { type: "receipt", donor: BOB.pubkey }), await oldEntry("supporter-receipts", ATTESTER, "no", { type: "rejected", donor: BOB.pubkey }));
    assert.deepEqual(ids(await log("supporter-receipts", receipts)), ["yes"]);
    assert.deepEqual(await log("reports", keyed(await oldEntry("reports", BOB, "r", { type: "report", target: "x:y", hold: true }))), []);
  });

  it("edits: not of a deleted or reported post; kept when the author's feed was not read", async () => {
    const edits = keyed(
      ...(await Promise.all(["kept", "deleted", "reported"].map((p) => oldEntry("post-edits", BOB, `e-${p}`, { type: "edit", post: p, caption: p })))),
      await oldEntry("post-edits", BOB, "rm", { type: "legacy_remove" }),
    );
    const reported = new Map([[`${BOB.pubkey}:reported`, ""]]);
    assert.deepEqual(ids(await log("post-edits", edits, { reported, postsOf: () => new Set(["kept", "reported"]) })), ["e-kept"]);
    assert.deepEqual(ids(await log("post-edits", edits, { reported })), ["e-deleted", "e-kept"]);
  });

  it("reactions: not the owner's own (they move), nor on a deleted post", async () => {
    const name = `reactions/${ALICE.pubkey}`;
    const entries = keyed(
      await oldEntry(name, ALICE, "own", { type: "post_dislike", postId: "p1" }),
      await oldEntry(name, BOB, "on", { type: "post_dislike", postId: "p1" }),
      await oldEntry(name, BOB, "off", { type: "post_dislike", postId: "deleted" }),
    );
    assert.deepEqual(ids(await log(name, entries, { postsOf: () => new Set(["p1"]) })), ["on"]);
  });
});

describe("capture: comments and likes", () => {
  it("leaves out what is not old, not theirs, reported, future, or ambiguous to the old signature", async () => {
    const good = await oldComment(BOB, "p1", "c1");
    const w = { ...good, id: "weak", ...(await weak(BOB)) };
    assert.equal(await verifyAuthorSignature(formatCommentSignatureMessage(w.id, "p1", w.author, w.text, w.timestamp), w.sig, w.author, w.cert), true);
    const comments = {
      ...keyed<Comment>(
        good,
        w,
        { ...good, id: "forged" },
        { ...(await oldComment(BOB, "p1", "v3")), v: 3 },
        await oldComment(BOB, "p1", "future", "x", NOW + 1),
        await oldComment(BOB, "p1", "a:b"),
        await oldComment(BOB, "p2", "otherpost"),
        await oldComment(BOB, "p1", "reported"),
        await oldComment(BOB, "p1", "long", "x".repeat(4001)),
      ),
      [`${CARL.pubkey}:c1`]: good,
    };
    const like = await oldLike(BOB, ALICE, "p1");
    const likes = {
      [BOB.pubkey]: like,
      [CARL.pubkey]: like, // signed by someone else
      [ATTESTER.pubkey]: { ...(await oldLike(ATTESTER, ALICE, "p1")), v: 3 },
      [person(15).pubkey]: await oldLike(person(15), ALICE, "p1", true, NOW + 1),
      [person(16).pubkey]: await oldLike(person(16), CARL, "p1"), // of another feed
      [person(17).pubkey]: { ...like, ...(await weak(person(17))) },
    };
    const reported = new Map([[`${BOB.pubkey}:reported`, ""]]);
    assert.deepEqual(await feed({ p1: { comments, likes } }, { reported }), { p1: { comments: { [`${BOB.pubkey}:c1`]: good }, likes: { [BOB.pubkey]: like } } });
  });

  it("no comments under a reported post or an id found in two feeds (likes name the feed and stay); nothing with `:` in the post id, or deleted", async () => {
    const post = async (id: string) => ({ comments: keyed(await oldComment(BOB, id, "c")), likes: { [BOB.pubkey]: await oldLike(BOB, ALICE, id) } });
    const posts = Object.fromEntries(await Promise.all(["ok", "rep", "twice", "a:b", "del", "empty"].map(async (id) => [id, id === "empty" ? {} : await post(id)])));
    const out = await feed(posts, { reported: new Map([[`${ALICE.pubkey}:rep`, ""]]), shared: new Set(["twice"]) }, { deleted: { del: {} } });
    assert.deepEqual(Object.keys(out), ["ok", "rep", "twice"]);
    assert.deepEqual(Object.values(out).map((p) => [Object.keys(p.comments!).length, Object.keys(p.likes!).length]), [[1, 1], [0, 1], [0, 1]]);
  });
});

describe("prune", () => {
  const e = (a: UserIdentity, id: string, body: object) => ({ author: a.pubkey, id, ts: 1, sig: "s", body: JSON.stringify(body) }) as LogEntry;
  const c = (a: UserIdentity, id: string) => ({ id, author: a.pubkey, post_id: "p", text: "", timestamp: 1, sig: "s" }) as Comment;
  const l = { liked: true, ts: 1, sig: "s" };
  const file = () =>
    snapshot(
      {
        communities: [e(BOB, "create", { type: "community_create", community: { id: "c_b" } }), e(BOB, "ban", { type: "community_ban", community_id: "c_b" }), e(BOB, "join", { type: "community_join", community_id: "c_x" })],
        "post-edits": [e(BOB, "edit", { type: "edit", post: "p", caption: "x" })],
        reports: [e(BOB, "report", { type: "report", target: "t" })],
        directory: [e(BOB, "hello", { type: "hello" }), e(CARL, "carl", { type: "hello" })],
        "supporter-receipts": [e(ATTESTER, "toBob", { type: "receipt", donor: BOB.pubkey }), e(ATTESTER, "toCarl", { type: "receipt", donor: CARL.pubkey })],
        [`reactions/${ALICE.pubkey}`]: [
          e(CARL, "likesBob", { type: "comment_like", commentKey: `${BOB.pubkey}:c` }),
          e(BOB, "bobs", { type: "post_dislike", postId: "p" }),
          e(CARL, "likesCarl", { type: "comment_like", commentKey: `${CARL.pubkey}:c` }),
        ],
        [`reactions/${CARL.pubkey}`]: [e(BOB, "onlyBob", { type: "post_dislike", postId: "p" })],
      },
      { [ALICE.pubkey]: { p: { comments: keyed(c(BOB, "c"), c(CARL, "c")), likes: { [BOB.pubkey]: l } }, q: { comments: {}, likes: { [BOB.pubkey]: l } } }, [CARL.pubkey]: { r: { comments: keyed(c(BOB, "c")), likes: {} } } },
    );
  const all = (f: SnapshotFile) => Object.values(f.logs).flatMap(ids).sort();
  const who = new Set([BOB.pubkey]);
  const none = new Set<string>();
  const others = ["carl", "likesCarl", "toCarl"];
  const feeds = { [ALICE.pubkey]: { p: { comments: keyed(c(CARL, "c")), likes: {} } } };

  it("who asked: everything of theirs, receipts to them and likes on their comments; edits, reports and communities stay", () => {
    const out = pruneFile(file(), who);
    assert.deepEqual(all(out), ["create", "ban", "edit", "report", ...others].sort());
    assert.deepEqual(out.feeds, feeds);
    assert.equal(`reactions/${CARL.pubkey}` in out.logs, false, "no empty log left");
  });

  it("--remove: everything, the community's creation too", () => {
    const out = pruneFile(file(), none, who);
    assert.deepEqual(all(out), [...others].sort());
    assert.deepEqual(out.feeds, feeds);
  });

  it("blocked: everything but the running of communities", () => {
    const out = pruneFile(file(), none, none, who);
    assert.deepEqual(all(out), ["create", "ban", ...others].sort());
    assert.deepEqual(out.feeds, feeds);
  });

  it("--remove wins over a block, and nobody to take out changes nothing", () => {
    assert.deepEqual(all(pruneFile(file(), none, who, who)), [...others].sort());
    assert.deepEqual(pruneFile(file(), none), file());
  });

  it("serialize gives the same text whatever the order", () => {
    const f = file();
    const back = (o: object) => Object.fromEntries(Object.entries(o).reverse());
    const mixed = { feeds: back(f.feeds), logs: back(Object.fromEntries(Object.entries(f.logs).map(([n, es]) => [n, [...es].reverse()]))), made: f.made, v: f.v } as SnapshotFile;
    assert.equal(serialize(mixed), serialize(f));
  });
});

/** A `read` over `states` ("log:<name>" or "feed:<key>"); what it lacks is not on the network. */
function network(states: Record<string, unknown>, current: Record<string, unknown> = {}) {
  const asked: string[] = [];
  const read = async (id: string, hashes?: string[]) => {
    asked.push(id);
    return ((hashes?.includes(CURRENT.log) ? current : states)[id] ?? null) as any;
  };
  return { read, asked };
}
const entries = (...es: LogEntry[]) => ({ entries: keyed(...es) });
const byMaintainer = (id: string, body: object) => ({ author: RADICA_MAINTAINER, id, ts: 1, sig: "s", body: JSON.stringify(body) }) as LogEntry;
const BLOCKLIST = `log:blocklist/${RADICA_MAINTAINER}`;

describe("capture, end to end with a stand-in for the node", () => {
  async function world() {
    const BLOCKED = person(21);
    const MODDED = person(22);
    const states = {
      [BLOCKLIST]: entries(byMaintainer("b", { type: "block", target: BLOCKED.pubkey, on: true }), byMaintainer("r", { type: "report", target: `${BOB.pubkey}:rude` })),
      "log:people": entries({ author: ALICE.pubkey, id: "a", ts: 1, sig: "s", body: "{}", v: 2 }),
      "log:communities": entries(
        await oldEntry("communities", BLOCKED, "create", { type: "community_create", community: { id: "c_blocked", name: "Blocked's" } }),
        await oldEntry("communities", BLOCKED, "mod", { type: "community_mod_add", community_id: "c_blocked", target: MODDED.pubkey }, 101),
        await oldEntry("communities", MODDED, "ban", { type: "community_ban", community_id: "c_blocked", target: CARL.pubkey }, 102),
        await oldEntry("communities", BLOCKED, "join", { type: "community_join", community_id: "c_other" }, 103),
        await oldEntry("communities", CARL, "asked-join", { type: "community_join", community_id: "c_blocked" }, 90),
      ),
      "log:post-edits": entries(await oldEntry("post-edits", BLOCKED, "ed", { type: "edit", post: "x", caption: "spam" }), await oldEntry("post-edits", BOB, "ed2", { type: "edit", post: "zz", caption: "of a deleted post" })),
      "log:directory": entries(await oldEntry("directory", BLOCKED, "h", { type: "hello" }), await oldEntry("directory", BOB, "h", { type: "hello" }), await oldEntry("directory", CARL, "h", { type: "hello" })),
      "log:supporter-receipts": entries(await oldEntry("supporter-receipts", ATTESTER, "r", { type: "receipt", donor: BLOCKED.pubkey })),
      [`log:reactions/${ALICE.pubkey}`]: entries(
        await oldEntry(`reactions/${ALICE.pubkey}`, BOB, "on-blocked", { type: "comment_like", commentKey: `${BLOCKED.pubkey}:c` }),
        await oldEntry(`reactions/${ALICE.pubkey}`, BOB, "on-p1", { type: "post_dislike", postId: "p1" }),
      ),
      [`feed:${ALICE.pubkey}`]: {
        posts: {
          p1: {
            ...(await newPost(ALICE, "p1", { caption: "alice's words" })),
            comments: keyed(await oldComment(BLOCKED, "p1", "c"), await oldComment(BOB, "p1", "fine"), await oldComment(BOB, "p1", "rude"), await oldComment(CARL, "p1", "asked")),
            likes: { [BLOCKED.pubkey]: await oldLike(BLOCKED, ALICE, "p1"), [BOB.pubkey]: await oldLike(BOB, ALICE, "p1") },
          },
          same: { ...(await newPost(ALICE, "same")), comments: keyed(await oldComment(BOB, "same", "s")) },
        },
      },
      [`feed:${BOB.pubkey}`]: { posts: { same: await newPost(BOB, "same") } },
    };
    // Carl asked for removal under the new contracts
    const current = { "log:post-edits": entries(await newEntry("post-edits", CARL, "rm", { type: "legacy_remove" })) };
    return { states, current, BLOCKED, MODDED };
  }

  it("blocked people keep only the running of their communities, whose names stay taken", async () => {
    const { states, current, BLOCKED, MODDED } = await world();
    const { file, people, missed, askedNew } = await capture(network(states, current).read, { now: NOW });
    assert.deepEqual(ids(file.logs.communities), ["ban", "create", "mod"]);
    const c = foldCommunities(file.logs.communities, []).find((x) => x.id === "c_blocked")!;
    assert.equal(c.creator, BLOCKED.pubkey);
    assert.deepEqual([c.moderators, c.banned_members], [[BLOCKED.pubkey, MODDED.pubkey], [CARL.pubkey]]);
    const rest = JSON.stringify({ ...file, logs: { ...file.logs, communities: [] } });
    assert.equal(rest.includes(BLOCKED.pubkey), false, "no comment, like, edit, receipt or like on their comment");
    assert.equal(rest.includes(CARL.pubkey), false, "asked for removal");
    assert.deepEqual(file.logs.directory.map((e: LogEntry) => e.author), [BOB.pubkey]);
    assert.equal("post-edits" in file.logs, false);
    assert.deepEqual(ids(file.logs[`reactions/${ALICE.pubkey}`]), ["on-p1"]);
    assert.deepEqual(Object.keys(file.feeds[ALICE.pubkey]), ["p1"], "`same` is a post id of two feeds");
    assert.deepEqual(Object.keys(file.feeds[ALICE.pubkey].p1.comments!), [`${BOB.pubkey}:fine`]);
    assert.deepEqual(Object.keys(file.feeds[ALICE.pubkey].p1.likes!), [BOB.pubkey]);
    assert.equal(serialize(file).includes("alice's words"), false, "posts themselves are not copied");
    assert.equal(askedNew, true);
    assert.deepEqual([people, missed.feeds], [6, 4]);
    await check(file);
  });

  it("--remove takes a blocked creator out completely", async () => {
    const { states, BLOCKED } = await world();
    const { file } = await capture(network(states).read, { now: NOW, remove: [BLOCKED.pubkey] });
    assert.deepEqual(ids(file.logs.communities), ["asked-join", "ban"]);
  });

  it("reads and writes no private log, and the same network gives the same file", async () => {
    const { states, current } = await world();
    const n = network({ ...states, [`log:dm/${ALICE.pubkey}:${BOB.pubkey}`]: entries(await oldEntry("dm/x", BOB, "secret", { type: "chat" })) }, current);
    const a = await capture(n.read, { now: NOW });
    const reversed = Object.fromEntries(Object.entries(states).map(([k, v]) => [k, "entries" in v ? { entries: Object.fromEntries(Object.entries(v.entries).reverse()) } : v]));
    const b = await capture(network(reversed, current).read, { now: NOW });
    assert.equal(serialize(a.file), serialize(b.file));
    assert.ok(n.asked.filter((id) => id.startsWith("log:")).every((id) => ["people", "handles"].includes(id.slice(4)) || id === BLOCKLIST || isSnapshotLog(id.slice(4))));
  });

  it("stops without the maintainer's blocklist", async () => {
    const { states } = await world();
    delete (states as Record<string, unknown>)[BLOCKLIST];
    await assert.rejects(capture(network(states).read, { now: NOW }), /blocklist/);
  });
});

describe("reader: the node's answers", () => {
  const text = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
  function net(getAt: (hash: string, params: string, i: number) => unknown) {
    const calls: string[] = [];
    let dials = 0;
    const n = {
      connect: async () => (dials++, {}),
      paramsOf: (name: string) => new TextEncoder().encode(name),
      feedParams: (pk: string) => new TextEncoder().encode(pk),
      getAt: async (_api: unknown, hash: string, params: Uint8Array) => (calls.push(hash), getAt(hash, new TextDecoder().decode(params), calls.length)),
    };
    return { read: reader(n), calls, dials: () => dials };
  }

  it("looks under older builds only while the newer ones hold nothing", async () => {
    const e = { entries: { "a:1": {} } };
    const n = net((hash) => {
      if (hash === LEGACY.log[0]) throw new Error("contract not found");
      return text(hash === LEGACY.log[1] ? { entries: {} } : e);
    });
    assert.deepEqual(await n.read("log:communities"), e);
    assert.deepEqual(n.calls, LEGACY.log.slice(0, 3));
    assert.equal(n.dials(), 1);
  });

  it("asks 3 times when there is no answer, and does not call that missing; another contract's error is no answer", async () => {
    for (const message of ["Freenet request timeout", `missing contract ${toBase58(new Uint8Array(32).fill(9))}`]) {
      const n = net(() => {
        throw new Error(message);
      });
      await assert.rejects(n.read("log:communities"), /no answer/);
      assert.equal(n.calls.length, 3);
    }
    const late = net((_h, _p, i) => {
      if (i < 3) throw new Error("Freenet request timeout");
      return text({ entries: { "a:1": {} } });
    });
    assert.ok(await late.read("log:communities"));
  });

  it("capture stops on a shared log without an answer, and counts a person's", async () => {
    const answer = (silent: RegExp) =>
      reader({
        connect: async () => ({}),
        paramsOf: (name: string) => new TextEncoder().encode(name),
        feedParams: (pk: string) => new TextEncoder().encode(`feed:${pk}`),
        getAt: async (_a: unknown, hash: string, params: Uint8Array) => {
          const id = new TextDecoder().decode(params);
          if (silent.test(id)) throw new Error("Freenet request timeout");
          if (id === `blocklist/${RADICA_MAINTAINER}`) return text(entries(byMaintainer("b", { type: "block", target: BOB.pubkey })));
          if (id === "directory" && hash !== CURRENT.log) return text(entries(await oldEntry("directory", ALICE, "h", { type: "hello" })));
          throw new Error("not found");
        },
      });
    await assert.rejects(capture(answer(/^communities$/), { now: NOW }), /did not answer for the "communities" log/);
    const { file, missed } = await capture(answer(/^(feed:|reactions)/), { now: NOW });
    assert.deepEqual(missed, { feeds: 1, reactions: 1 });
    assert.equal(file.logs.directory.length, 1);
  });
});

/** Requirement 6: shape, names, old format, valid signatures, no duplicates. */
async function check(f: SnapshotFile) {
  assert.deepEqual(Object.keys(f).sort(), ["feeds", "logs", "made", "v"]);
  assert.equal(f.v, 1);
  assert.ok(Number.isSafeInteger(f.made));
  const old = (r: object, keys: string[]) => {
    assert.deepEqual(Object.keys(r).filter((k) => k !== "cert").sort(), keys);
    assert.equal(survivesStrictVerify(r as any), true);
  };
  for (const [name, es] of Object.entries(f.logs)) {
    assert.equal(isSnapshotLog(name), true, name);
    assert.ok(es.length, `${name} is empty`);
    assert.equal(new Set(es.map((e) => `${e.author}:${e.id}`)).size, es.length, `duplicates in ${name}`);
    for (const e of es) {
      old(e, ["author", "body", "id", "sig", "ts"]);
      assert.equal(await verifyAuthorSignature(formatLogEntryMessage(name, e.author, e.id, e.ts, e.body), e.sig, e.author, e.cert), true, `${name} ${e.id}`);
      if (name === "reports") assert.ok(AI_REPORTERS.includes(e.author));
    }
  }
  for (const [owner, posts] of Object.entries(f.feeds)) {
    assert.match(owner, /^[0-9a-f]{64}$/);
    for (const [post, p] of Object.entries(posts)) {
      for (const [k, c] of Object.entries(p.comments ?? {})) {
        old(c, ["author", "id", "post_id", "sig", "text", "timestamp"]);
        assert.deepEqual([k, c.post_id], [`${c.author}:${c.id}`, post]);
        assert.equal(await verifyAuthorSignature(formatCommentSignatureMessage(c.id, post, c.author, c.text, c.timestamp), c.sig, c.author, c.cert), true, `comment ${c.id}`);
      }
      for (const [liker, l] of Object.entries(p.likes ?? {})) {
        old(l, ["liked", "sig", "ts"]);
        assert.equal(await verifyAuthorSignature(formatLikeSignatureMessage(owner, post, liker, l.liked, l.ts), l.sig, liker, l.cert), true, `like on ${post}`);
      }
    }
  }
}

it("what is published names no person's node, and Liliput's file only what it shows", async () => {
  const cert = { base: "http://a-node.example:7509/", challenge: "wd1", ts: 1, sig: "00" };
  const entry = await oldEntry("directory", BOB, "h", { type: "hello" });
  const comment = await oldComment(BOB, "p1", "c1"), like = await oldLike(BOB, ALICE, "p1");
  const key = `${BOB.pubkey}:c1`;
  const file = snapshot({ directory: [{ ...entry, cert }] }, { [ALICE.pubkey]: { p1: { comments: { [key]: { ...comment, cert } }, likes: { [BOB.pubkey]: { ...like, cert } } }, p2: {} } });
  const out = publishable(file);
  assert.equal(JSON.stringify(out).includes("a-node"), false);
  assert.deepEqual(out["legacy.json"].logs, { directory: [entry] });
  assert.deepEqual(out["legacy.json"].feeds[ALICE.pubkey].p1, { comments: { [key]: comment }, likes: { [BOB.pubkey]: like } });
  const own = { ...cert, base: "http://127.0.0.1:7509/v1/contract/web/x/" };
  assert.deepEqual(publishable(snapshot({ directory: [{ ...entry, cert: own }] }))["legacy.json"].logs, { directory: [{ ...entry, cert: own }] }, "needed to check a Viso signature");
  assert.deepEqual(publishable(snapshot({ directory: [{ ...entry, cert: { ...cert, base: "http://127.0.0.1.example/" } }] }))["legacy.json"].logs, { directory: [entry] });
  assert.deepEqual(out["liliput.json"], { feeds: { [ALICE.pubkey]: {
    p1: { comments: { [key]: { author: BOB.pubkey, text: "text c1", timestamp: 100 } }, likes: { [BOB.pubkey]: { liked: true, ts: 100 } } },
    p2: { comments: {}, likes: {} },
  } } });
});

it("getAt (attester/src/freenetLog.js) asks for a log under the given build, only reads, and passes the node's error on", async () => {
  const { openLogs } = await import("../../attester/src/freenetLog.js");
  const wasm = (f: string) => new URL(`../src/wasm/${f}`, import.meta.url);
  const net = await openLogs({ nodeWs: "ws://127.0.0.1:1", app: appPath(), logWasm: wasm("log.wasm"), feedWasm: wasm("contract.wasm"), log: () => {}, timeoutMs: 500 } as any);
  const asked: any[] = [];
  const api = { get: async (r: any) => (asked.push(r), { state: [1, 2] }) };
  assert.deepEqual(await net.getAt(api, CURRENT.log, net.paramsOf("communities")), new Uint8Array([1, 2]));
  await net.getAt(api, LEGACY.log[0], net.paramsOf("communities"));
  assert.equal(JSON.stringify(asked[0].key), JSON.stringify(net.keyOf("communities")), "the current build's key");
  assert.notEqual(JSON.stringify(asked[1].key), JSON.stringify(asked[0].key));
  await assert.rejects(net.getAt({ get: async () => { throw new Error("contract not found"); } }, CURRENT.log, net.paramsOf("x")), /not found/);
});
