import test from "node:test";
import assert from "node:assert/strict";
import { foldTrackComments, trackCommentsLog, TRACK_COMMENT_MAX_AT, type LogEntry, type TrackComment } from "../src/logfold.ts";
import { logMsg2 } from "../src/crypto.ts";
import { LogStore, type LogNetworkAdapter, type LogStorageLike } from "../src/logStore.ts";

const REL = "FhT3HnNwsKk7aa5MaGh9dtLFMcAHD8KdwYV2Sw7RVezY";
const [owner, alice, bob, mallory] = ["aa", "bb", "cc", "dd"].map((c) => c.repeat(32));
const params = owner + "11".repeat(16) + "2f";
const T = "trackAddr1";

let n = 0;
const entry = (author: string, ts: number, body: object | string, id = `e${n++}`): LogEntry => ({ author, id, ts, body: typeof body === "string" ? body : JSON.stringify(body), sig: "", v: 2, nonce: 0 });
const say = (author: string, ts: number, text: string, extra: object = {}, track = T) => entry(author, ts, { type: "ft_comment", track, text, ...extra });
const texts = (m: Map<string, TrackComment[]>, track = T) => (m.get(track) ?? []).map((c) => c.text);

test("trackComments: the log name comes from the release id and the owner in params", () => {
  assert.equal(trackCommentsLog(REL, params), `ftcomments/${REL}/${owner}`);
  assert.equal(trackCommentsLog(REL, owner.toUpperCase() + "zz"), `ftcomments/${REL}/${owner}`); // owner lowercased
  assert.equal(trackCommentsLog(REL, "zz" + owner.slice(2)), null); // owner is not hex
  assert.equal(trackCommentsLog(REL, owner.slice(1)), null); // too short
  assert.equal(trackCommentsLog(REL, ""), null);
  assert.equal(trackCommentsLog("../x", params), null); // release id with a path in it
  assert.equal(trackCommentsLog("a/b", params), null);
  assert.equal(trackCommentsLog("", params), null);
});

test("trackComments: a valid comment is kept, trimmed, keyed author:id, per track", () => {
  const m = foldTrackComments([say(alice, 10, "  nice drop  ", { at: 83_000 }, "t1"), say(bob, 20, "hi", {}, "t2")], owner);
  assert.deepEqual(m.get("t1"), [{ key: `${alice}:${m.get("t1")![0].id}`, author: alice, id: m.get("t1")![0].id, track: "t1", at: 83_000, text: "nice drop", ts: 10 }]);
  assert.deepEqual(texts(m, "t2"), ["hi"]);
  assert.equal(m.get("t3"), undefined);
});

test("trackComments: bad text, track or shape is dropped", () => {
  const long = "x".repeat(501);
  const m = foldTrackComments([
    say(alice, 1, "ok"),
    say(alice, 2, ""), say(alice, 3, "   "), say(alice, 4, long), say(alice, 5, "bad\u0000byte"), say(alice, 6, "esc\u001b[0m"),
    say(alice, 7, "ok", {}, ""), say(alice, 8, "ok", {}, "t".repeat(101)),
    entry(alice, 9, { type: "ft_comment", track: 5, text: "ok" }),
    entry(alice, 10, { type: "ft_comment", track: T, text: 5 }),
    entry(alice, 11, { type: "ft_comment", track: T }),
    entry(alice, 12, "{not json"),
    entry(alice, 13, { type: "other", track: T, text: "ok" }),
    { ...say(alice, 14, "nan"), ts: Number.NaN },
    say(alice, 15, "line\nbreak"), say(alice, 16, "x".repeat(500)),
  ], owner);
  assert.deepEqual(texts(m), ["ok", "line\nbreak", "x".repeat(500)]);
  assert.equal(m.get("t".repeat(101)), undefined);
});

test("trackComments: a bad at makes the comment untimed, it is not dropped", () => {
  const bads = [-1, 1.5, "5", null, TRACK_COMMENT_MAX_AT + 1, 1e30, true, [3], {}];
  const m = foldTrackComments([...bads.map((at, i) => say(alice, i, `bad${i}`, { at })), say(bob, 100, "zero", { at: 0 }), say(bob, 101, "max", { at: TRACK_COMMENT_MAX_AT }), say(bob, 102, "none")], owner);
  const by = new Map(m.get(T)!.map((c) => [c.text, c]));
  for (let i = 0; i < bads.length; i++) assert.equal("at" in by.get(`bad${i}`)!, false, `bad${i}`);
  assert.equal(by.get("zero")!.at, 0);
  assert.equal(by.get("max")!.at, TRACK_COMMENT_MAX_AT);
  assert.equal("at" in by.get("none")!, false);
});

test("trackComments: removal by the author or the release owner works, a stranger's is ignored", () => {
  const a1 = say(alice, 1, "mine"), a2 = say(alice, 2, "owner removes me"), a3 = say(alice, 3, "stranger tries"), a4 = say(alice, 4, "survivor");
  const rm = (by: string, c: LogEntry) => entry(by, 50, { type: "ft_comment_remove", target: `${c.author}:${c.id}` });
  const log = [a1, a2, a3, a4, rm(alice, a1), rm(owner, a2), rm(mallory, a3), rm(bob, a4)];
  assert.deepEqual(texts(foldTrackComments(log, owner)), ["stranger tries", "survivor"]);
  // a removal that arrives before the comment, in any order, still holds
  assert.deepEqual(texts(foldTrackComments([...log].reverse(), owner)), ["stranger tries", "survivor"]);
  // case does not matter for the owner; an unknown owner gives nobody the right
  assert.deepEqual(texts(foldTrackComments(log, owner.toUpperCase())), ["stranger tries", "survivor"]);
  assert.deepEqual(texts(foldTrackComments(log, "")), ["owner removes me", "stranger tries", "survivor"]);
  // a malformed target removes nothing
  const junk = [a4, entry(alice, 60, { type: "ft_comment_remove", target: 5 }), entry(alice, 61, { type: "ft_comment_remove" })];
  assert.deepEqual(texts(foldTrackComments(junk, owner)), ["survivor"]);
});

test("trackComments: at most 30 per author per track (newest), 500 per track", () => {
  const spam = Array.from({ length: 35 }, (_, i) => say(mallory, i, `m${i}`));
  const m = foldTrackComments([...spam, say(mallory, 1, "other track", {}, "t2")], owner);
  assert.equal(m.get(T)!.length, 30);
  assert.deepEqual(texts(m).slice(0, 2), ["m5", "m6"]); // the 5 oldest dropped
  assert.equal(texts(m, "t2").length, 1); // the cap is per track

  const crowd = Array.from({ length: 17 }, (_, a) => Array.from({ length: 30 }, (_, i) => say(`${a}`.padStart(2, "0").repeat(32), a * 100 + i, `c${a}-${i}`))).flat();
  assert.equal(foldTrackComments(crowd, owner).get(T)!.length, 500);
});

test("trackComments: the result is the same in any arrival order, sorted by ts then key", () => {
  const log = [
    say(alice, 5, "a", { at: 3_000 }), say(bob, 5, "b"), say(alice, 1, "first", { at: 1_000 }), say(bob, 9, "last"),
    entry(owner, 20, { type: "ft_comment_remove", target: `${bob}:gone` }), say(bob, 7, "gone"),
    ...Array.from({ length: 40 }, (_, i) => say(mallory, i, `s${i}`)),
  ];
  log[log.length - 1].id = "x";
  const want = foldTrackComments(log, owner);
  for (const shuffled of [[...log].reverse(), [...log].sort((a, b) => (a.id < b.id ? -1 : 1)), [...log.slice(7), ...log.slice(0, 7)]]) {
    assert.deepEqual(foldTrackComments(shuffled, owner), want);
  }
  const list = want.get(T)!;
  for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].ts < list[i].ts || (list[i - 1].ts === list[i].ts && list[i - 1].key < list[i].key));
});

test("trackComments: at is covered by the signed message, so a relay cannot move it", () => {
  const body = (at: number) => JSON.stringify({ type: "ft_comment", track: T, at, text: "hi" });
  const name = trackCommentsLog(REL, params)!;
  const m = (b: string, nonce = 0) => logMsg2(name, alice, "id1", 1000, b, nonce);
  assert.notEqual(m(body(83_000)), m(body(84_000)));
  assert.equal(m(body(83_000)), m(body(83_000)));
  assert.notEqual(m(body(83_000), 1), m(body(83_000), 2));
});

test("trackComments: the owner's log skips proof of work in LogStore, others grind", async () => {
  const name = trackCommentsLog(REL, params)!;
  const run = async (me: string) => {
    const map = new Map<string, string>();
    const storage: LogStorageLike = { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => void map.set(k, v) };
    const net: LogNetworkAdapter = { get: async () => ({ entries: {} }), push: async () => {}, liveAge: () => null };
    let grinds = 0;
    const store = new LogStore({
      storage, net, isConnected: () => true, identity: () => ({ pubkey: me, sign: async () => "sig" }),
      onApplied: () => {}, onChanged: () => {}, grind: () => { grinds++; return 7; },
    });
    await store.append(name, { type: "ft_comment", track: T, at: 5_000, text: "hello" }, { flush: true });
    const [e] = store.entries(name);
    store.dispose();
    return { grinds, e };
  };
  const mine = await run(owner);
  assert.equal(mine.grinds, 0);
  const theirs = await run(alice);
  assert.equal(theirs.grinds, 1);
  assert.equal(theirs.e.nonce, 7);
  assert.equal(theirs.e.v, 2);
  // what a store wrote folds back into the comment
  const got = foldTrackComments([theirs.e], owner).get(T)!;
  assert.equal(got[0].at, 5_000);
  assert.equal(got[0].text, "hello");
});
