// Linked Telegram / Matrix accounts (TASK-162): which links count, what a forged one gets, badges, and the whole way
// Radica -> Telegram -> Radica with the real client, the real bridge loop and a fake Bot API.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import * as ed from "@noble/ed25519";
import { sha256, sha512 } from "@noble/hashes/sha2.js";
import { linkCodes } from "../../shared/bridge.js";
import { BRIDGE_ISSUERS, bridgeBadgeMessage, bridgeLinkMessage } from "../../shared/protocol.js";
import { foldBridgeLinks, liveBridgeLink, type BridgeBadge } from "../../shared/roomFold.js";
import { createBridge } from "../../bridge-matrix/src/main.js";
import { normalizeState } from "../../bridge-matrix/src/relay.js";
import { createTelegramClient, TELEGRAM_NET } from "../../bridge-telegram/src/telegram.js";
import { stateSlotId } from "../../attester/src/core.js";
import {
  BRIDGE_BADGES_LOG,
  badgeSlot,
  bridgeAccounts,
  createLinkCode,
  isRoomMessageHidden,
  trustedLinks,
  verifiedBridgeBadges,
  type BridgeNet,
} from "../src/bridge.ts";
import { bytesToHex } from "../src/crypto.ts";
import { foldChat, foldRoom, stateSlotFor, type LogEntry } from "../src/logfold.ts";
import { filterRoomMessagesForNotifs } from "../src/notifTrust.ts";
import { assertNoLinkCode, PrivateRoomManager } from "../src/privateRooms.ts";
import type { ChatMessage, PrivateRoom, UserIdentity } from "../src/types.ts";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));

const C = "c".repeat(64); // creator
const U = "e".repeat(64); // member
const M = "d".repeat(64); // another member
const B = "b".repeat(64); // Telegram bridge
const B2 = "a".repeat(64); // Matrix bridge
const RID = "privroom_l";
const H = "1".repeat(64);
const H2 = "2".repeat(64);
const DAY = 24 * 60 * 60 * 1000;

let ts = 1000;
const E = (author: string, body: object, at = ++ts): LogEntry => ({ author, id: `e${++ts}`, ts: at, body: JSON.stringify(body), sig: "", v: 2, nonce: 0 });
const room = { id: RID, creator: C, members: [C, U, M, B, B2], bridges: { [B]: C, [B2]: C } } as unknown as PrivateRoom;
const ask = (member: string, h: string, bridge = B, extra = {}) => E(member, { type: "bridge_link", roomId: RID, bridge, h, exp: 1, ...extra });
const confirm = (links: object, bridge = B, net = "telegram") => E(bridge, { type: "bridge_links", roomId: RID, net, links });
const isLive = (entries: LogEntry[], r: PrivateRoom = room, bridge = B, member = U) => !!liveBridgeLink(foldBridgeLinks(entries, r), bridge, member);
const line = (sender: string, linked?: unknown, id = "m1") => ({ id, room_id: RID, sender, text: "[Telegram] Ann: hi", timestamp: 5, ...(linked !== undefined && { linked }) }) as unknown as ChatMessage;

describe("a link counts only when member and bridge both say so", () => {
  it("needs the member's newest request and the same hash in the bridge's newest confirmation", () => {
    assert.equal(isLive([ask(U, H), confirm({ [U]: { h: H } })]), true);
    for (const [why, entries] of Object.entries({
      "request only": [ask(U, H), confirm({})],
      "bridge only: it cannot name a member who did not ask": [confirm({ [U]: { h: H } })],
      "asked another bridge": [ask(U, H, B2), confirm({ [U]: { h: H } })],
      "asked in another room": [E(U, { type: "bridge_link", roomId: "privroom_other", bridge: B, h: H, exp: 1 }), confirm({ [U]: { h: H } })],
      "confirmed in another room": [ask(U, H), E(B, { type: "bridge_links", roomId: "privroom_other", net: "telegram", links: { [U]: { h: H } } })],
      "another hash": [ask(U, H), confirm({ [U]: { h: H2 } })],
      unlinked: [ask(U, H), confirm({ [U]: { h: H } }), ask(U, "")],
      "asked again": [ask(U, H), confirm({ [U]: { h: H } }), ask(U, H2)],
      "dropped by the bridge": [ask(U, H), confirm({ [U]: { h: H } }), confirm({})],
      "empty hashes are not equal hashes": [ask(U, ""), confirm({ [U]: { h: "" } })],
      "confirmed by another member": [ask(U, H), E(M, { type: "bridge_links", roomId: RID, net: "telegram", links: { [U]: { h: H } } })],
      "confirmed by the other bridge": [ask(U, H), confirm({ [U]: { h: H } }, B2, "matrix")],
      "requested by someone else for U": [E(M, { type: "bridge_link", roomId: RID, bridge: B, h: H, exp: 1, member: U }), confirm({ [U]: { h: H } })],
    }))
      assert.equal(isLive(entries), false, why);
  });

  it("a bridge cannot be a linked member, and odd keys find nothing", () => {
    const entries = [E(B2, { type: "bridge_link", roomId: RID, bridge: B, h: H, exp: 1 }), confirm({ [B2]: { h: H } })];
    assert.equal(isLive(entries, room, B, B2), false);
    const links = foldBridgeLinks([ask(U, H), confirm({ [U]: { h: H } })], room);
    for (const odd of ["__proto__", "constructor", "", null, {}, U.toUpperCase()]) assert.equal(liveBridgeLink(links, B, odd), null);
    assert.equal(liveBridgeLink(links, "constructor", "name"), null);
  });

  it("ends when the member or the bridge is removed from the room", () => {
    const desc = E(C, { type: "private_room", room: { id: RID, creator: C, members: [C, U], encrypted_keys: {} } });
    const add = E(C, { type: "room_bridge", roomId: RID, on: true, target: B, encrypted_key: "k", inviter_enc_pub: C });
    const log = [desc, add, ask(U, H), confirm({ [U]: { h: H } })];
    const kick = (target: string) => E(C, { type: "room_kick", roomId: RID, target, encrypted_keys: {} });
    const msg = [line(B, U)];
    const linkedIn = (entries: LogEntry[]) => trustedLinks(msg, foldBridgeLinks(entries, foldRoom(entries, RID)))[0].linked;
    assert.equal(linkedIn(log), U);
    assert.equal(linkedIn([...log, kick(U)]), undefined);
    assert.equal(linkedIn([...log, kick(B)]), undefined);
    assert.equal(linkedIn([...log, E(U, { type: "room_leave", roomId: RID })]), undefined);
  });
});

describe("forged `linked`", () => {
  const links = foldBridgeLinks([ask(U, H), confirm({ [U]: { h: H } }), confirm({}, B2, "matrix")], room);
  const shown = (m: ChatMessage) => trustedLinks([m], links)[0].linked;

  it("is dropped from a member's message, from a bridge without that live link, and when it is no key", () => {
    assert.equal(shown(line(B, U)), U);
    for (const m of [line(M, U), line(U, U), line(C, M), line(B2, U), line(B, M), line(B, B), line(B, ""), line(B, null), line(B, { toString: U }), line(B, [U])]) assert.ok(!("linked" in trustedLinks([m], links)[0]), JSON.stringify(m));
    assert.equal(shown(line("f".repeat(64), U)), undefined, "not in the room");
  });

  it("a member cannot write a line in the bridge's name, and old lines stay as they are", () => {
    assert.deepEqual(foldChat([E(M, { type: "chat", message: line(B, U) })], RID), []);
    const old = [line(B), line(M)];
    assert.equal(trustedLinks(old, links), old);
  });
});

describe("moderation of a linked line", () => {
  const hide = (hidden: string[] = [], reported: string[] = []) => ({ isAuthorHidden: (a: string) => hidden.includes(a), isTargetReported: (t: string) => reported.includes(t) });

  it("acts on the member and on the bridge; the member always sees their own lines", () => {
    const m = line(B, U);
    const hidden = (policy = hide(), extra = {}) => isRoomMessageHidden(m, room, { policy, me: C, ...extra });
    assert.equal(hidden(), false);
    assert.equal(hidden(hide([U])), true);
    assert.equal(hidden(hide([B])), true);
    assert.equal(hidden(hide([M])), false);
    for (const a of [U, B]) {
      assert.equal(hidden(hide([], [`${a}:m1`])), true);
      assert.equal(hidden(hide(), { held: new Set([`${a}:m1`]) }), true);
    }
    assert.equal(hidden(hide([B, U], [`${U}:m1`]), { me: U }), false);
    assert.equal(isRoomMessageHidden(line(B), room, { policy: hide([U]), me: C }), false, "a line without the link is not U's");
  });

  it("no notification for my own linked line, nor for a hidden member's", () => {
    const got = (me: string, policy = hide()) => filterRoomMessagesForNotifs([line(B, U)], { me, lastSeen: 0, room, policy }).length;
    assert.deepEqual([got(C), got(U), got(C, hide([U]))], [1, 0, 0]);
  });
});

describe("codes and requests", () => {
  it("the hash is bound to room, bridge, member and secret; the line carries the secret and the start of the hash", () => {
    const a = createLinkCode(RID, B, U, 5);
    const [{ secret, prefix }] = linkCodes(a.line);
    assert.equal(a.h, bytesToHex(sha256(new TextEncoder().encode(bridgeLinkMessage(RID, B, U, secret)))));
    assert.ok(a.h.startsWith(prefix));
    assert.equal(a.exp, 5 + 10 * 60_000);
    assert.notEqual(createLinkCode(RID, B, U, 5).line, a.line);
    const msgs = [[RID, B, U, secret], ["privroom_x", B, U, secret], [RID, B2, U, secret], [RID, B, M, secret], [RID, B, U, "0".repeat(32)]] as const;
    assert.equal(new Set(msgs.map((x) => bridgeLinkMessage(...x))).size, msgs.length);
  });

  it("a code typed in Radica is refused, also inside a sentence; talking about it is not", () => {
    const { line: code } = createLinkCode(RID, B, U);
    for (const bad of [code, `use ${code}!`, code.toUpperCase()]) assert.throws(() => assertNoLinkCode(bad), /link code/);
    assertNoLinkCode("what is radica-link?");
  });

  it("one slot per bridge for a request, per network for a badge, per account for a revocation (same id as the bridge's)", () => {
    const id = (b: object) => stateSlotFor(b as { type: string });
    assert.equal(id({ type: "bridge_link", bridge: B, h: H }), id({ type: "bridge_link", bridge: B, h: "" }));
    assert.notEqual(id({ type: "bridge_link", bridge: B }), id({ type: "bridge_link", bridge: B2 }));
    assert.notEqual(id({ type: "bridge_badge", net: "matrix" }), id({ type: "bridge_badge", net: "telegram" }));
    assert.equal(id({ type: "bridge_badge", net: "telegram", acct: "x" }), stateSlotId("bridge_badge", "telegram|x"));
  });

  it("one row per bridge that announced support, with its state; pinned only for the key's own network", () => {
    const rows = (entries: LogEntry[], now = 0, r = room) => bridgeAccounts(foldBridgeLinks(entries, r), U, now).map((a) => [a.net, a.state, a.pinned]);
    assert.deepEqual(rows([ask(U, H)]), [], "an old bridge offers no link");
    assert.deepEqual(rows([confirm({})]), [["telegram", "none", false]]);
    assert.deepEqual(rows([confirm({}), ask(U, H)], 1), [["telegram", "waiting", false]]);
    assert.deepEqual(rows([confirm({}), ask(U, H)], 2), [["telegram", "expired", false]]);
    assert.deepEqual(rows([ask(U, H), confirm({ [U]: { h: H } })], 2), [["telegram", "linked", false]]);
    const { telegram: T } = BRIDGE_ISSUERS;
    const pinned = { ...room, members: [...room.members, T], bridges: { [T]: C } } as PrivateRoom;
    assert.deepEqual(rows([confirm({}, T)], 0, pinned), [["telegram", "none", true]]);
    assert.deepEqual(rows([confirm({}, T, "matrix")], 0, pinned), [["matrix", "none", false]]);
  });
});

const person = (seed: number) => {
  const secretKey = new Uint8Array(32).fill(seed);
  const pubkey = bytesToHex(ed.getPublicKey(secretKey));
  const sign = async (m: string) => bytesToHex(await ed.signAsync(new TextEncoder().encode(m), secretKey));
  return { pubkey, secretKey, encPub: pubkey, sign } as UserIdentity;
};

describe("badges", () => {
  const tg = person(11);
  const mx = person(12);
  const issuers = { telegram: tg.pubkey, matrix: mx.pubkey };
  const A1 = "a1".repeat(16);
  const sign = async (by: UserIdentity, member: string, net: BridgeNet, at: number, user = "", acct = A1): Promise<BridgeBadge> => {
    const b = { acct, user, ts: at };
    return { ...b, sig: await by.sign(bridgeBadgeMessage(member, net, b)) };
  };
  const publish = (author: string, net: BridgeNet, badge: BridgeBadge | null, extra = {}) => E(author, { type: "bridge_badge", net, badge, ...extra });
  const shown = async (...entries: LogEntry[]) => Object.fromEntries(await verifiedBridgeBadges(entries, issuers));

  it("the pinned keys are the two bridges', one network each, and cannot be changed at run time", () => {
    assert.deepEqual(BRIDGE_ISSUERS, {
      matrix: "9ce92944af4b0aec84c6f5b6262d6bd03b43639f6c9a1f66ccd1f5e1ea268be0",
      telegram: "5efefe9c0764923f9ebddb74ef09d435dc65ce37592494272a666630b40a1ba5",
    });
    assert.ok(Object.isFrozen(BRIDGE_ISSUERS));
  });

  it("counts when signed by the network's pinned key for its own author", async () => {
    const good = await sign(tg, U, "telegram", 5, "ann_tg");
    assert.deepEqual(await shown(publish(U, "telegram", good)), { [U]: { telegram: { user: "ann_tg", ts: 5 } } });
    assert.deepEqual(await verifiedBridgeBadges([publish(U, "telegram", good)]), new Map(), "the default is the pinned list");
  });

  it("does not count: unpinned key, the other network's key, moved to the other network, copied, changed", async () => {
    const good = await sign(tg, U, "telegram", 5, "ann_tg");
    for (const [why, entry] of Object.entries({
      "own signature": publish(U, "telegram", await sign(person(13), U, "telegram", 5)),
      "Matrix bridge for Telegram": publish(U, "telegram", await sign(mx, U, "telegram", 5)),
      "Telegram badge shown as Matrix": publish(U, "matrix", good),
      "copied by another member": publish(M, "telegram", good),
      "another username": publish(U, "telegram", { ...good, user: "elon" }),
      "a later time": publish(U, "telegram", { ...good, ts: 9 }),
      "another account": publish(U, "telegram", { ...good, acct: "b2".repeat(16) }),
      "no badge": publish(U, "telegram", null),
      "not a badge": publish(U, "telegram", { ...good, ts: "5" } as unknown as BridgeBadge),
    }))
      assert.deepEqual(await shown(entry), {}, why);
  });

  it("a copied or forged newer badge does not take the owner's away", async () => {
    const good = publish(U, "telegram", await sign(tg, U, "telegram", 5));
    const forged = publish(M, "telegram", await sign(person(13), M, "telegram", 99));
    assert.deepEqual(Object.keys(await shown(good, forged)), [U]);
  });

  it("one account, one badge: the newest signature wins, and a revocation leaves nobody, whatever the entry order or time", async () => {
    const old = publish(U, "telegram", await sign(tg, U, "telegram", 5));
    const moved = publish(M, "telegram", await sign(tg, M, "telegram", 7));
    const revoked = publish(tg.pubkey, "telegram", await sign(tg, tg.pubkey, "telegram", 6), { acct: A1 });
    assert.deepEqual(Object.keys(await shown(old, moved)), [M]);
    assert.deepEqual(Object.keys(await shown(moved, old)), [M]);
    assert.deepEqual(await shown(revoked, old), {}, "published again after the revocation");
    assert.deepEqual(await shown(old, revoked), {});
    assert.deepEqual(Object.keys(await shown(old, revoked, moved)), [M], "linked again later");
    const other = publish(M, "telegram", await sign(tg, M, "telegram", 3, "", "c3".repeat(16)));
    assert.deepEqual(Object.keys(await shown(old, revoked, other)), [M], "a revocation is for one account");
  });

  it("two revocations by one bridge are two slots: the second does not undo the first", async () => {
    const A2 = "c3".repeat(16);
    const own = tg.pubkey;
    const got = await shown(
      publish(U, "telegram", await sign(tg, U, "telegram", 1)),
      publish(M, "telegram", await sign(tg, M, "telegram", 2, "", A2)),
      publish(own, "telegram", await sign(tg, own, "telegram", 3), { acct: A1 }),
      publish(own, "telegram", await sign(tg, own, "telegram", 4, "", A2), { acct: A2 }),
    );
    assert.deepEqual(got, {});
  });

  it("a username that is not one is not shown, the badge is", async () => {
    for (const [net, by, bad, ok] of [["telegram", tg, "<b>x</b>", "ann_tg"], ["matrix", mx, "@a b:hs", "@ann:hs.org"]] as const) {
      assert.deepEqual((await shown(publish(U, net, await sign(by, U, net, 5, bad))))[U], { [net]: { user: "", ts: 5 } });
      assert.equal((await shown(publish(U, net, await sign(by, U, net, 5, ok))))[U][net]!.user, ok);
    }
  });

  it("a removed badge keeps its time", async () => {
    const good = await sign(tg, U, "telegram", 5);
    const removed = [publish(U, "telegram", good), publish(U, "telegram", null, { after: 5 })];
    assert.deepEqual(badgeSlot(removed, U, "telegram"), { badge: null, ts: 5 });
    assert.deepEqual(await shown(...removed), {});
  });
});

/** Shared logs, keyed like the contract: the newest entry of an author under an id wins. */
class Logs {
  readonly all = new Map<string, LogEntry[]>();
  private n = 0;
  entries = (name: string) => this.all.get(name) ?? [];
  put(name: string, e: LogEntry) {
    const cur = this.entries(name).find((x) => x.author === e.author && x.id === e.id);
    if (!cur || e.ts > cur.ts) this.all.set(name, [...this.entries(name).filter((x) => x !== cur), e]);
  }
  as(who: UserIdentity, now: () => number, issuers: Record<BridgeNet, string>, over = {}) {
    const store = new Map<string, string>();
    return new PrivateRoomManager({
      storage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => void store.set(k, v), removeItem: (k) => void store.delete(k) },
      flushStorage: () => {},
      logEntries: this.entries,
      logAppend: async (name, body) => {
        const id = stateSlotFor(body as { type: string }) ?? `u${++this.n}`;
        const last = this.entries(name).at(-1)?.ts ?? 0;
        this.put(name, { author: who.pubkey, id, ts: Math.max(now(), last + 1), body: JSON.stringify(body), sig: String(++this.n), v: 2, nonce: 0 });
      },
      refreshLog: async () => {},
      hasLoadedLog: () => true,
      logOfRoom: (id) => `room/${id}`,
      nodeGet: async () => null,
      nodePut: async () => {},
      readKeysReady: async () => {},
      encPubOf: async (pk) => pk,
      isConnected: () => true,
      me: () => who.pubkey,
      visibleChat: (id) => foldChat(this.entries(`room/${id}`), id),
      computeLogJoins: () => [],
      plain: async (_k, fn) => fn(),
      broadcast: () => {},
      addNotification: () => {},
      notifyListeners: () => {},
      now,
      bridgeIssuers: issuers,
      ...over,
    } as ConstructorParameters<typeof PrivateRoomManager>[0]);
  }
  bodies = (name: string, author: string, type: string) => this.entries(name).filter((e) => e.author === author).map((e) => ({ ts: e.ts, ...JSON.parse(e.body) })).filter((b) => b.type === type);
}

describe("the client keeps its own link", () => {
  const me = person(21);
  const tgKey = person(22);
  const issuers = { telegram: tgKey.pubkey, matrix: "0".repeat(64) };
  const NOW = 1_800_000_000_000;
  const mine = { ...room, members: [me.pubkey, tgKey.pubkey, B2], bridges: { [tgKey.pubkey]: C, [B2]: C } } as PrivateRoom;
  const log = `room/${RID}`;
  const setup = async (req: object, over = {}) => {
    const logs = new Logs();
    const badge = { acct: "a1".repeat(16), user: "", ts: 50 };
    const signed = { ...badge, sig: await tgKey.sign(bridgeBadgeMessage(me.pubkey, "telegram", badge)) };
    logs.put(log, { ...E(tgKey.pubkey, { type: "bridge_links", roomId: RID, net: "telegram", links: { [me.pubkey]: { h: H, badge: signed } } }, NOW - 8 * DAY) });
    const request = { type: "bridge_link", roomId: RID, bridge: tgKey.pubkey, h: H, exp: 777, ...req };
    logs.put(log, { ...E(me.pubkey, request, NOW - 8 * DAY), id: stateSlotFor(request)! });
    const mgr = logs.as(me, () => NOW, issuers, over);
    return { logs, mgr, requests: () => logs.bodies(log, me.pubkey, "bridge_link"), badges: () => logs.bodies(BRIDGE_BADGES_LOG, me.pubkey, "bridge_badge") };
  };

  it("renews a request older than 7 days with the same hash and the original exp, once", async () => {
    const w = await setup({ badge: true });
    await w.mgr.syncBridgeLinks(me, mine);
    assert.equal(w.requests().length, 1);
    const { ts: at, ...body } = w.requests()[0];
    assert.equal(at, NOW);
    assert.deepEqual(body, { type: "bridge_link", roomId: RID, bridge: tgKey.pubkey, h: H, exp: 777, badge: true });
    await w.mgr.syncBridgeLinks(me, mine);
    assert.equal(w.requests()[0].ts, NOW);
  });

  it("does not renew what another device unlinked meanwhile", async () => {
    const w = await setup({}, { refreshLog: async () => void w.logs.put(log, { ...E(me.pubkey, { type: "bridge_link", roomId: RID, bridge: tgKey.pubkey, h: "", exp: 0 }, NOW - DAY), id: stateSlotFor({ type: "bridge_link", bridge: tgKey.pubkey })! }) });
    await w.mgr.syncBridgeLinks(me, mine);
    assert.deepEqual(w.requests().map((r) => r.h), [""]);
  });

  it("publishes the badge only if asked for, and not again after it was removed", async () => {
    const no = await setup({});
    await no.mgr.syncBridgeLinks(me, mine);
    assert.deepEqual(no.badges(), []);
    const w = await setup({ badge: true });
    await w.mgr.syncBridgeLinks(me, mine);
    assert.equal(w.badges()[0].badge.ts, 50);
    await w.mgr.removeBridgeBadge(me, "telegram");
    await w.mgr.syncBridgeLinks(me, mine);
    assert.deepEqual(w.badges().map((b) => [b.badge, b.after]), [[null, 50]]);
  });

  it("an unpinned bridge is never asked for a badge", async () => {
    const w = await setup({});
    w.logs.put(log, E(B2, { type: "bridge_links", roomId: RID, net: "matrix", links: {} }));
    await w.mgr.startBridgeLink(me, mine, B2, { badge: true, user: true });
    const r = w.requests().find((x) => x.bridge === B2);
    assert.ok(r.h && !("badge" in r) && !("user" in r));
    await assert.rejects(w.mgr.startBridgeLink(me, mine, M), /does not support/);
  });
});

describe("Radica -> Telegram -> Radica", () => {
  it("links from Info, shows my Telegram lines as mine to another member, badges me, then unlinks", async () => {
    const [ann, ben, bridgeKey] = [person(31), person(32), person(33)];
    const issuers = { telegram: bridgeKey.pubkey, matrix: "0".repeat(64) };
    const logs = new Logs();
    const annApp = logs.as(ann, Date.now, issuers);
    const benApp = logs.as(ben, Date.now, issuers);
    const id = (await annApp.createPrivateRoom(ann, "Garden", [ben.pubkey], "privroom_e2e")).id;
    await annApp.addBridgeToPrivateRoom(ann, id, bridgeKey.pubkey);
    const theRoom = () => foldRoom(logs.entries(`room/${id}`), id)!;

    const updates: { update_id: number }[] = [];
    const told: string[] = [];
    const out: string[] = [];
    let n = 0;
    const say = (from: number, name: string, text: string, extra = {}) =>
      void updates.push({ update_id: ++n, message: { message_id: n, date: Math.ceil(Date.now() / 1000) + 1, chat: { id: -1001 }, from: { id: from, first_name: name, username: `${name.toLowerCase()}_tg` }, text, ...extra } } as { update_id: number });
    const telegram = createTelegramClient({
      token: "1:x",
      log: (...a: unknown[]) => void out.push(a.join(" ")),
      fetch: (async (url: string, init: { body: string }) => {
        const p = JSON.parse(init.body);
        const reply: Record<string, () => unknown> = {
          getMe: () => ({ id: 1 }),
          getChat: () => ({ id: Number(p.chat_id) }),
          sendMessage: () => ({ message_id: told.push(p.text) }),
          getUpdates: () => (p.offset < 0 ? [] : updates.filter((u) => u.update_id >= p.offset)),
        };
        return { ok: true, status: 200, json: async () => ({ ok: true, result: reply[url.split("/").at(-1)!]() }) };
      }) as unknown as typeof fetch,
    });
    const bridge = createBridge({
      config: { app: "/app/", rooms: { [id]: "-1001" }, pollMs: 1, matrixMaxPerMin: 60, radicaMaxPerMin: 60 },
      sk: bridgeKey.secretKey,
      matrix: telegram,
      net: TELEGRAM_NET as never,
      state: normalizeState(null),
      save: async () => {},
      log: (...a: unknown[]) => void out.push(a.join(" ")),
      logs: {
        getEntries: async (_a: unknown, name: string) => Object.fromEntries(logs.entries(name).map((e) => [`${e.author}:${e.id}`, e])),
        append: async (_a: unknown, name: string, e: LogEntry) => logs.put(name, e),
        getFeed: async () => "",
      } as never,
    });
    const tick = async () => {
      await new Promise((r) => setTimeout(r, 5));
      await bridge.tick({} as never);
    };
    const linesFor = async (app: PrivateRoomManager, who: UserIdentity) =>
      (await app.getPrivateRoomChatMessages(who, theRoom())).filter((m) => m.text.startsWith("[Telegram]")).map((m) => [m.text, m.linked]);
    const badges = () => verifiedBridgeBadges(logs.entries(BRIDGE_BADGES_LOG), issuers);
    const state = () => bridgeAccounts(annApp.bridgeLinks(theRoom()), ann.pubkey)[0]?.state;

    await bridge.startup({} as never);
    await tick();
    await tick();
    assert.equal(state(), "none");

    const { line: code } = await annApp.startBridgeLink(ann, theRoom(), bridgeKey.pubkey, { badge: true, user: true });
    assert.equal(state(), "waiting");
    say(7001100110011, "Ann", code);
    say(7002200220022, "Eve", code);
    await tick();
    assert.equal(state(), "linked");
    assert.match(told.join("|"), /^Ann is now linked to [^|]*radica-unlink here\.$/);
    say(7001100110011, "Ann", "hello from Telegram");
    say(7002200220022, "Ann", "I am Ann too"); // same shown name, another account
    await tick();
    const both = [["[Telegram] Ann: hello from Telegram", ann.pubkey], ["[Telegram] Ann: I am Ann too", undefined]];
    assert.deepEqual(await linesFor(benApp, ben), both);
    assert.deepEqual(await linesFor(annApp, ann), both);

    await annApp.syncBridgeLinks(ann, theRoom());
    assert.equal((await badges()).get(ann.pubkey)?.telegram?.user, "ann_tg");
    assert.equal((await badges()).size, 1);

    await annApp.unlinkBridge(ann, theRoom(), bridgeKey.pubkey);
    assert.deepEqual((await linesFor(benApp, ben)).map((l) => l[1]), [undefined, undefined], "past lines go back too, before the bridge acts");
    assert.equal((await badges()).size, 0);
    say(7001100110011, "Ann", "after");
    await tick();
    await annApp.syncBridgeLinks(ann, theRoom());
    assert.equal((await linesFor(benApp, ben)).at(-1)![1], undefined);
    assert.equal(logs.bodies(BRIDGE_BADGES_LOG, bridgeKey.pubkey, "bridge_badge").length, 1, "revoked by the bridge too");
    assert.equal((await badges()).size, 0);

    // the ids stay in the bridge; the username was opted in, the code never leaves Telegram
    const everything = JSON.stringify([...logs.all]) + out.join("\n");
    assert.ok(!/7001100110011|7002200220022/.test(everything) && !everything.includes("eve_tg") && !everything.includes(code.slice(12, 44)));
  });
});
