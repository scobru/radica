import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as R from "./relay.js";
import { linkLine, matrixToRadica } from "../../shared/bridge.js";
import { bridgeLinkMessage } from "../../shared/protocol.js";

const C = "c".repeat(64); // creator
const M = "d".repeat(64); // moderator
const U = "e".repeat(64); // member
const X = "f".repeat(64); // non-member
const ME = "b".repeat(64); // this bridge
const B2 = "a".repeat(64); // another bridge
const RID = "privroom_r";
const NOW = 1_000_000_000;

const room = { id: RID, creator: C, moderators: [M], members: [C, M, U, ME, B2], bridges: { [ME]: C, [B2]: C } };
let n = 0;
const chat = (sender, id, ts, extra = {}) => ({ id: `e${++n}`, author: sender, ts, body: JSON.stringify({ type: "chat", message: { id, room_id: RID, sender, text: "sym:x", timestamp: ts, ...extra } }) });
const del = (author, messageId, ts) => ({ id: `e${++n}`, author, ts, body: JSON.stringify({ type: "chat_delete", roomId: RID, messageId }) });
const rs0 = () => ({ floor: NOW - 100, cursor: NOW - 100, seen: [], mx2rad: {}, announced: true, keyProof: "" });

describe("normalizeState / roomState", () => {
  it("normalizes garbage and keeps valid fields", () => {
    assert.deepEqual(R.normalizeState(null), { since: null, rooms: {}, queue: [], badgeTs: 0, revoke: [] });
    assert.deepEqual(R.normalizeState("x"), { since: null, rooms: {}, queue: [], badgeTs: 0, revoke: [] });
    const s = R.normalizeState({
      since: "s1",
      rooms: { a: { floor: 5, seen: ["x", 3], mx2rad: { $e: "m" }, announced: true, keyProof: "p" }, bad: { floor: "no" }, nul: null },
      queue: [{ room: "a", eventId: "$1", text: "t" }, { room: "a", eventId: "$2", del: "m" }, { room: "a", eventId: "$3" }, null, { room: 1, eventId: "$4", text: "t" }],
    });
    assert.equal(s.since, "s1");
    assert.deepEqual(Object.keys(s.rooms), ["a"]);
    assert.deepEqual(s.rooms.a, { floor: 5, cursor: 5, seen: ["x"], mx2rad: { $e: "m" }, announced: true, keyProof: "p", links: {}, used: {}, codes: [], gap: 0 });
    assert.equal(s.queue.length, 2);
  });
  it("an old bridge.json loads without `mod`; a saved one survives, a broken one is cleaned (TASK-164)", () => {
    const old = { since: "s1", rooms: { a: { floor: 5 } }, queue: [], badgeTs: 0, revoke: [] };
    assert.deepEqual(Object.keys(R.normalizeState(old)), ["since", "rooms", "queue", "badgeTs", "revoke"]);
    const mod = { used: { day: "2026-12-30", requests: 4, reports: 0, holds: 0 }, announced: ["-1"], warned: ["-1:7"] };
    assert.deepEqual(R.normalizeState({ ...old, mod }).mod, mod);
    assert.deepEqual(R.normalizeState({ mod: { used: { day: "2026-12-30", requests: "x" }, announced: ["-1", 3], warned: [null] } }).mod, { used: null, announced: ["-1"], warned: [] });
    for (const bad of ["x", null, {}, { announced: ["-1"] }]) assert.equal("mod" in R.normalizeState({ mod: bad }), false);
  });
  it("a queued picture and the crash count survive a restart; malformed ones are dropped (TASK-168)", () => {
    const image = { id: "", uid: "", fallback: "(sticker)", w: 512, h: 0, tries: 2 };
    const item = { room: "a", eventId: "$1", text: "t", ext: "7", image };
    const load = (raw) => R.normalizeState(JSON.parse(JSON.stringify(raw)));
    assert.deepEqual(load({ queue: [item] }).queue, [item]);
    for (const bad of [{ id: 1 }, { uid: null }, { fallback: "" }, { fallback: 5 }, { w: "9" }, { h: null }, { tries: -1 }, { tries: 0.5 }, { tries: undefined }]) {
      assert.deepEqual(load({ queue: [{ ...item, image: { ...image, ...bad } }, { ...item, image: undefined }] }).queue, [{ room: "a", eventId: "$1", text: "t", ext: "7" }], JSON.stringify(bad));
    }
    for (const bad of [null, "x", 0, []]) assert.equal(load({ queue: [{ ...item, image: bad }] }).queue.length, 0, JSON.stringify(bad));

    assert.deepEqual(load({ imageRuns: { n: 3, at: 9, more: 1 } }).imageRuns, { n: 3, at: 9 });
    for (const bad of [null, "x", {}, { n: 1 }, { n: 1.5, at: 9 }, { n: -1, at: 9 }, { n: "3", at: 9 }, { n: 3, at: "9" }]) {
      assert.equal("imageRuns" in load({ imageRuns: bad }), false, JSON.stringify(bad));
    }
  });
  it("caps seen to SEEN_MAX", () => {
    const seen = Array.from({ length: R.SEEN_MAX + 10 }, (_, i) => `m${i}`);
    assert.equal(R.normalizeState({ rooms: { a: { floor: 1, seen } } }).rooms.a.seen.length, R.SEEN_MAX);
  });
  it("roomState creates floor = cursor = now once", () => {
    const s = R.normalizeState(null);
    const rs = R.roomState(s, RID, NOW);
    assert.equal(rs.floor, NOW);
    assert.equal(rs.cursor, NOW);
    assert.equal(R.roomState(s, RID, NOW + 999), rs);
    assert.equal(rs.floor, NOW);
  });
});

describe("inactiveReason", () => {
  it("requires a native group with bridges[me]", () => {
    assert.match(R.inactiveReason(null, ME), /not found/);
    assert.match(R.inactiveReason({ ...room, river: {} }, ME), /native/);
    assert.match(R.inactiveReason({ ...room, is_channel: true }, ME), /native/);
    assert.match(R.inactiveReason({ ...room, members: [C] }, ME), /not a member/);
    assert.match(R.inactiveReason({ ...room, bridges: {} }, ME), /room_bridge/);
    assert.match(R.inactiveReason({ ...room, bridges: undefined }, ME), /room_bridge/);
    assert.equal(R.inactiveReason(room, ME), "");
  });
});

describe("selectOutbound", () => {
  it("sends member messages after the floor, oldest first; no backfill", () => {
    const entries = [chat(U, "late", NOW - 10), chat(C, "early", NOW - 20), chat(U, "old", NOW - 500)];
    const { send, skip } = R.selectOutbound(entries, room, rs0(), ME, NOW);
    assert.deepEqual(send.map((m) => m.id), ["early", "late"]);
    assert.deepEqual(skip, []);
    assert.equal(send[0].sender, C);
    assert.equal(send[0].text, "sym:x");
  });
  it("loop guard: own skipped; other bridges' messages tagged bridged, also case-insensitive", () => {
    const entries = [chat(ME, "mine", NOW - 10), chat(B2, "other", NOW - 9), chat(B2.toUpperCase(), "upper", NOW - 8), chat(U, "user", NOW - 7)];
    const { send, skip } = R.selectOutbound(entries, room, rs0(), ME, NOW);
    assert.deepEqual(send.map((m) => [m.id, m.bridged]), [["other", true], ["upper", true], ["user", undefined]]);
    assert.deepEqual(skip, ["mine"]);
  });
  it("another bridge keeps the member and delete guards", () => {
    const kicked = { ...room, members: [C, M, U, ME] };
    assert.deepEqual(R.selectOutbound([chat(B2, "k", NOW - 10)], kicked, rs0(), ME, NOW), { send: [], skip: ["k"] });
    assert.deepEqual(R.selectOutbound([chat(B2, "d", NOW - 10), del(B2, "d", NOW - 5)], room, rs0(), ME, NOW), { send: [], skip: ["d"] });
  });
  it("non-members skipped; forged sender (author mismatch) and wrong room ignored", () => {
    const forged = chat(U, "forged", NOW - 10);
    forged.author = X;
    const other = chat(U, "elsewhere", NOW - 10, { room_id: "privroom_other" });
    const { send, skip } = R.selectOutbound([chat(X, "stranger", NOW - 10), forged, other], room, rs0(), ME, NOW);
    assert.deepEqual(send, []);
    assert.deepEqual(skip, ["stranger"]);
  });
  it("deleted by sender or by a moderator skipped; a plain member cannot delete another's", () => {
    const entries = [chat(U, "bySelf", NOW - 10), chat(C, "byMod", NOW - 10), chat(C, "byOther", NOW - 10), del(U, "bySelf", NOW - 5), del(M, "byMod", NOW - 5), del(U, "byOther", NOW - 5)];
    const { send, skip } = R.selectOutbound(entries, room, rs0(), ME, NOW);
    assert.deepEqual(send.map((m) => m.id), ["byOther"]);
    assert.deepEqual(skip.sort(), ["byMod", "bySelf"]);
  });
  it("seen messages are not selected again", () => {
    const rs = rs0();
    rs.seen = ["a"];
    assert.deepEqual(R.selectOutbound([chat(U, "a", NOW - 10)], room, rs, ME, NOW).send, []);
  });
  it("future timestamps are clamped to now so the cursor cannot jump ahead", () => {
    const { send } = R.selectOutbound([chat(U, "future", NOW + 1e9)], room, rs0(), ME, NOW);
    assert.equal(send[0].ts, NOW);
    const rs = rs0();
    R.markSent(rs, send[0]);
    assert.equal(rs.cursor, NOW);
  });
  it("messages older than cursor - LATE_MS are dropped", () => {
    const rs = { ...rs0(), floor: 0, cursor: NOW };
    const { send } = R.selectOutbound([chat(U, "late", NOW - R.LATE_MS), chat(U, "ok", NOW - R.LATE_MS + 1)], room, rs, ME, NOW);
    assert.deepEqual(send.map((m) => m.id), ["ok"]);
  });
  it("markSent moves cursor forward only; markSkipped leaves it", () => {
    const rs = rs0();
    R.markSent(rs, { id: "a", ts: NOW });
    R.markSent(rs, { id: "b", ts: NOW - 50 });
    assert.equal(rs.cursor, NOW);
    R.markSkipped(rs, "c");
    R.markSkipped(rs, "c");
    assert.deepEqual(rs.seen, ["a", "b", "c"]);
    assert.equal(rs.cursor, NOW);
  });
});

describe("crossRelay", () => {
  it("forwards the other network's line with name and network, both directions", () => {
    assert.deepEqual(R.crossRelay("[Telegram] alice: hi\nthere: x", "Matrix"), { name: "alice (Telegram)", text: "hi\nthere: x" });
    assert.deepEqual(R.crossRelay("[Matrix] bob: yo", "Telegram"), { name: "bob (Matrix)", text: "yo" });
  });
  it("null for the same network, announcement, plain text and echo markers", () => {
    assert.equal(R.crossRelay("[Matrix] bob: yo", "Matrix"), null);
    assert.equal(R.crossRelay("[Telegram] bob: yo", "Telegram"), null);
    assert.equal(R.crossRelay(R.ANNOUNCEMENT, "Telegram"), null);
    assert.equal(R.crossRelay("just chatter", "Matrix"), null);
    assert.equal(R.crossRelay("[Telegram] relaybot: alice (Matrix): hi", "Matrix"), null);
    assert.equal(R.crossRelay("[Matrix] relaybot: al (Telegram): hi", "Telegram"), null);
  });
  it("the longest name is cut so cleanName keeps the suffix", () => {
    // parseRelay caps names at 64 UTF-16 units, hence 32 astral characters.
    for (const long of ["n".repeat(64), "\u{1F331}".repeat(32), "n".repeat(52) + " tail"]) {
      const { name } = R.crossRelay(`[Telegram] ${long}: hi`, "Matrix");
      assert.ok(name.endsWith(" (Telegram)"));
      assert.ok(Array.from(name).length <= 64);
    }
  });
});

describe("planInbound / enqueue", () => {
  const BOT = "@bot:hs";
  const ev = (id, content, extra = {}) => ({ type: "m.room.message", event_id: id, sender: "@al:hs", origin_server_ts: NOW, content, ...extra });
  it("plans text events, drops pre-floor, already relayed and guarded ones", () => {
    const rs = { ...rs0(), mx2rad: { $done: "m0" } };
    const view = {
      names: { "@al:hs": "Al" },
      events: [
        ev("$a", { msgtype: "m.text", body: "hi" }),
        ev("$old", { msgtype: "m.text", body: "x" }, { origin_server_ts: NOW - 1000 }),
        ev("$done", { msgtype: "m.text", body: "x" }),
        ev("$own", { msgtype: "m.text", body: "x" }, { sender: BOT }),
        ev("$loop", { msgtype: "m.text", body: "x", "org.radica.bridge": {} }),
        ev("$n", { msgtype: "m.notice", body: "x" }),
        { type: "m.room.message", content: { msgtype: "m.text", body: "no id" } },
        { type: "m.room.redaction", event_id: "$r1", origin_server_ts: NOW, redacts: "$x" },
        { type: "m.room.redaction", event_id: "$r2", origin_server_ts: NOW, content: { redacts: "$y" } },
      ],
    };
    assert.deepEqual(R.planInbound(view, rs, BOT, RID), [
      { room: RID, eventId: "$a", text: "[Matrix] Al: hi", ext: "@al:hs" },
      { room: RID, redacts: "$x" },
      { room: RID, redacts: "$y" },
    ]);
    assert.deepEqual(R.planInbound(undefined, rs, BOT, RID), []);
  });
  it("enqueue: dedupe, redaction of queued drops it, of relayed queues del, else ignored", () => {
    const s = R.normalizeState({ rooms: { [RID]: { floor: 1, mx2rad: { $sent: "m1" } } } });
    R.enqueue(s, [{ room: RID, eventId: "$q", text: "a" }, { room: RID, eventId: "$q", text: "a" }]);
    assert.equal(s.queue.length, 1);
    R.enqueue(s, [{ room: RID, redacts: "$q" }]);
    assert.equal(s.queue.length, 0);
    R.enqueue(s, [{ room: RID, redacts: "$sent" }, { room: RID, redacts: "$sent" }, { room: RID, redacts: "$unknown" }]);
    assert.deepEqual(s.queue, [{ room: RID, eventId: "$sent", del: "m1" }]);
  });
  it("enqueue caps the queue at QUEUE_MAX dropping the oldest", () => {
    const s = R.normalizeState(null);
    const items = Array.from({ length: R.QUEUE_MAX + 3 }, (_, i) => ({ room: RID, eventId: `$${i}`, text: "t" }));
    // dedupe is O(n^2); keep the test fast by preloading most of the queue
    s.queue = items.slice(0, R.QUEUE_MAX);
    assert.equal(R.enqueue(s, items.slice(R.QUEUE_MAX)), 3);
    assert.equal(s.queue.length, R.QUEUE_MAX);
    assert.equal(s.queue[0].eventId, "$3");
  });
  it("remember caps mx2rad", () => {
    const rs = rs0();
    for (let i = 0; i < R.MAP_MAX + 5; i++) R.remember(rs, `$${i}`, `m${i}`);
    assert.equal(Object.keys(rs.mx2rad).length, R.MAP_MAX);
    assert.equal(rs.mx2rad.$0, undefined);
    assert.equal(rs.mx2rad[`$${R.MAP_MAX + 4}`], `m${R.MAP_MAX + 4}`);
  });
  it("leftRooms", () => {
    assert.deepEqual(R.leftRooms({ rooms: { leave: { "!a:hs": {} } } }), ["!a:hs"]);
    assert.deepEqual(R.leftRooms({}), []);
  });
});

describe("takeToken", () => {
  it("burst of perMin, then refills over time, per key", () => {
    const b = new Map();
    for (let i = 0; i < 3; i++) assert.equal(R.takeToken(b, "k", 3, NOW), true);
    assert.equal(R.takeToken(b, "k", 3, NOW), false);
    assert.equal(R.takeToken(b, "other", 3, NOW), true);
    assert.equal(R.takeToken(b, "k", 3, NOW + 19_000), false);
    assert.equal(R.takeToken(b, "k", 3, NOW + 20_000), true);
    assert.equal(R.takeToken(b, "k", 3, NOW + 10 * 60_000), true);
    assert.equal(b.get("k").tokens, 2, "refill capped at perMin");
  });
});

describe("account links: a code seen in public is used up", () => {
  const TTL = 10 * 60_000;
  const secret = "5".repeat(32);
  const h = createHash("sha256").update(bridgeLinkMessage(RID, ME, U, secret)).digest("hex");
  const line = linkLine(secret, h);
  const net = { toRadica: matrixToRadica, userOf: (e) => e.sender };
  const ctx = (now) => ({ me: ME, net: "matrix", now, acctOf: (x) => `acct ${x}`, sign: () => "sig" });
  const info = (exp = NOW + TTL) => ({ requests: { [U]: { h, exp, badge: true, user: true, ts: NOW } } });
  const say = (sender, body, extra = {}) => ({ type: "m.room.message", sender, content: { msgtype: "m.text", body }, ...extra });
  const start = () => {
    const s = R.normalizeState(null);
    R.roomState(s, RID, NOW - 1000);
    return { s, rs: s.rooms[RID], take: (events, now = NOW) => R.takeLinkLines(s, RID, { events, names: {} }, "@bot:hs", net, now) };
  };
  const owners = (rs) => Object.entries(rs.links).map(([m, l]) => [m, l.ext]);

  it("the first account wins, state survives a restart, a copy later does nothing", () => {
    const w = start();
    w.take([say("@al:hs", line), say("@eve:hs", line)]);
    assert.equal(R.settleLinks(w.s, room, { requests: {} }, ctx(NOW)).length, 0, "request not read yet");
    const s = R.normalizeState(JSON.parse(JSON.stringify(w.s)));
    assert.deepEqual(R.settleLinks(s, room, info(), ctx(NOW)), [{ member: U, h, name: "al" }]);
    assert.deepEqual(owners(s.rooms[RID]), [[U, "@al:hs"]]);
    assert.equal(s.rooms[RID].links[U].badge.user, "@al:hs");
    R.takeLinkLines(s, RID, { events: [say("@al:hs", "radica-unlink"), say("@eve:hs", line)] }, "@bot:hs", net, NOW);
    assert.equal(R.settleLinks(s, room, info(), ctx(NOW)).length, 0);
    assert.deepEqual(owners(s.rooms[RID]), []);
    assert.deepEqual(s.revoke.map((r) => r.acct), ["acct @al:hs"]);
  });
  it("a code from a sender that cannot link, or inside an edit or a longer message, is not left for a copier", () => {
    const edit = say("@al:hs", "* x");
    edit.content["m.new_content"] = { body: line };
    for (const [first, owner] of [[say("@al:hs", line, { refused: true }), null], [edit, null], [say("@al:hs", `here: ${line} ok`), "@al:hs"]]) {
      const w = start();
      w.take([first, say("@eve:hs", line)]);
      R.settleLinks(w.s, room, info(), ctx(NOW));
      assert.deepEqual(owners(w.rs), owner ? [[U, owner]] : []);
    }
  });
  it("a request too far ahead is refused for good, also once its time would be right", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    R.settleLinks(w.s, room, info(NOW + 3 * TTL), ctx(NOW));
    w.take([say("@eve:hs", line)], NOW + 2 * TTL);
    R.settleLinks(w.s, room, info(NOW + 3 * TTL), ctx(NOW + 2 * TTL));
    assert.deepEqual(owners(w.rs), []);
  });
  it("a code refused because the list is full counts as a gap", () => {
    const w = start();
    const junk = (i) => say("@eve:hs", `radica-link ${String(i).padStart(48, "0")}`);
    w.take([...Array.from({ length: R.CODES_MAX }, (_, i) => junk(i)), say("@al:hs", line)]);
    w.rs.codes = [];
    w.take([say("@eve:hs", line)]);
    R.settleLinks(w.s, room, info(), ctx(NOW));
    assert.deepEqual(owners(w.rs), []);
  });

  const hash = (member, sec = secret, bridge = ME, r = RID) => createHash("sha256").update(bridgeLinkMessage(r, bridge, member, sec)).digest("hex");
  const req = (hh, extra = {}) => ({ h: hh, exp: NOW + TTL, badge: true, user: false, ts: NOW, ...extra });
  const settle = (s, requests, now = NOW, r = room) => R.settleLinks(s, r, { requests }, ctx(now));
  const reload = (s) => R.normalizeState(JSON.parse(JSON.stringify(s)));

  it("a second member who reuses the hash, or hashes the same secret, gets nothing", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    // M's requests come first in the log: only the recomputed hash and the prefix tell whose line it is
    assert.deepEqual(settle(w.s, { [M]: req(h), [U]: req(h) }), [{ member: U, h, name: "al" }]);
    const w2 = start();
    w2.take([say("@al:hs", line)]);
    assert.deepEqual(settle(w2.s, { [M]: req(hash(M)) }), [], "the line names the hash it serves");
    assert.deepEqual(owners(w2.rs), []);
    assert.equal(settle(w2.s, { [M]: req(hash(M)), [U]: req(h) }).length, 1, "and still works for its owner");
  });
  it("a code for another bridge or another room is no code here", () => {
    for (const other of [hash(U, secret, B2), hash(U, secret, ME, "privroom_other")]) {
      const w = start();
      w.take([say("@al:hs", linkLine(secret, other))]);
      settle(w.s, { [U]: req(other) });
      assert.deepEqual(owners(w.rs), []);
    }
  });
  it("only a current member of the room is linked", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h) }, NOW, { ...room, members: room.members.filter((m) => m !== U) });
    assert.deepEqual(owners(w.rs), []);
  });
  it("exp is the limit: valid until the last millisecond, refused after it, also for a line that came in time", () => {
    for (const [at, n] of [[NOW + TTL, 1], [NOW + TTL + 1, 0]]) {
      const w = start();
      w.take([say("@al:hs", line)]);
      assert.equal(settle(w.s, { [U]: req(h) }, at).length, n, String(at - NOW));
    }
  });
  it("a used code never works again: after an unlink, a renewed request, a restart", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h) });
    settle(w.s, { [U]: req("") }); // unlinked from Radica
    assert.deepEqual(owners(w.rs), []);
    assert.equal(w.s.revoke.length, 1);
    const s = reload(w.s);
    R.takeLinkLines(s, RID, { events: [say("@eve:hs", line)] }, "@bot:hs", net, NOW);
    settle(s, { [U]: req(h, { ts: NOW + 5 }) }); // the same body written again
    assert.deepEqual(owners(s.rooms[RID]), []);
  });
  it("a request made before a gap is refused, one made after it works", () => {
    for (const [gap, n] of [[NOW, 0], [NOW - 1, 1]]) {
      const w = start();
      w.rs.gap = gap;
      w.take([say("@eve:hs", line)]);
      assert.equal(settle(w.s, { [U]: req(h) }).length, n);
      assert.equal(w.rs.used[U], h, "used up either way");
    }
  });
  it("a code nobody asked for is forgotten after 20 minutes", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    settle(w.s, {}, NOW + 2 * TTL);
    assert.equal(w.rs.codes.length, 1);
    settle(w.s, {}, NOW + 2 * TTL + 1);
    assert.equal(w.rs.codes.length, 0);
  });
  it("one account, one key: linking it again moves it, in every room, and revokes the old badge below the new one", () => {
    const w = start();
    R.roomState(w.s, "privroom_2", NOW - 1000);
    w.s.rooms.privroom_2.links[M] = { ext: "@al:hs", h: hash(M), badge: { acct: "acct @al:hs", user: "", ts: NOW + 50, sig: "s" } };
    w.s.rooms.privroom_2.links[C] = { ext: "@other:hs", h: hash(C) };
    w.s.badgeTs = NOW + 50;
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h) });
    assert.deepEqual(owners(w.s.rooms.privroom_2), [[C, "@other:hs"]]);
    assert.deepEqual(owners(w.rs), [[U, "@al:hs"]]);
    const [rev] = w.s.revoke;
    assert.ok(rev.ts > NOW + 50 && w.rs.links[U].badge.ts > rev.ts, "badge times only grow");
  });
  it("radica-unlink: only the whole message, only from the linked account, and a waiting code of it goes too", () => {
    const linked = () => {
      const w = start();
      w.take([say("@al:hs", line)]);
      settle(w.s, { [U]: req(h) });
      return w;
    };
    for (const [ev, left] of [
      [say("@al:hs", " Radica-Unlink\n"), 0],
      [say("@al:hs", "> <@bot:hs> Send radica-unlink here.\n\nradica-unlink"), 0],
      [say("@al:hs", "Not you? Send radica-unlink here."), 1],
      [say("@eve:hs", "radica-unlink"), 1],
      [say("@al:hs", "radica-unlink", { refused: true }), 1],
    ]) {
      const w = linked();
      w.take([ev]);
      assert.equal(owners(w.rs).length, left, ev.content.body);
    }
    const w = start();
    w.take([say("@al:hs", line), say("@al:hs", "radica-unlink")]);
    assert.equal(settle(w.s, { [U]: req(h) }).length, 0);
  });
  it("signs a badge only when the request asks for one", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h, { badge: false }) });
    assert.deepEqual(w.rs.links[U], { ext: "@al:hs", h });
  });
  it("a request that was evicted keeps the link", () => {
    const w = start();
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h) });
    settle(w.s, {});
    assert.deepEqual(owners(w.rs), [[U, "@al:hs"]]);
  });
  it("no link that would push the entry past its size limit", () => {
    const w = start();
    const sig = "s".repeat(128);
    for (let i = 0; i < 200; i++) w.rs.links[String(i).padStart(64, "0")] = { ext: `@u${i}:hs`, h, badge: { acct: "a".repeat(32), user: "", ts: NOW, sig } };
    w.take([say("@al:hs", line)]);
    settle(w.s, { [U]: req(h) });
    assert.equal(w.rs.links[U], undefined);
  });
});
