// Reactions through both bridges (TASK-176): the real clients over a fake Telegram and a fake homeserver, one in-memory room log.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createTelegramClient, TELEGRAM_NET, updatesToRooms } from "./telegram.js";
import { createBridge, publicKeyOf } from "../../bridge-matrix/src/main.js";
import { createMatrixClient } from "../../bridge-matrix/src/matrix.js";
import * as R from "../../bridge-matrix/src/relay.js";
import { encryptRoomKeyForPeer, encryptWithSymmetricKey, decryptWithSymmetricKey } from "../../attester/src/roomCrypto.js";
import * as ed from "../../attester/node_modules/@noble/ed25519/index.js";

const TOKEN = "123456:AAsecret_do-not-log";
const CHAT = "-1001";
const MX = "!m:hs";
const RID = "privroom_re";
const TOM = { id: 7001100110011, first_name: "Tom" };
const EVE = { id: 7002200220022, first_name: "Eve" };
const emoji = (e) => ({ type: "emoji", emoji: e });
const reaction = (user, messageId, list, extra = {}) => ({ message_reaction: { chat: { id: Number(CHAT) }, message_id: messageId, date: Math.ceil(Date.now() / 1000) + 1, user, old_reaction: [], new_reaction: list, ...extra } });
const newKey = async () => {
  const sk = crypto.getRandomValues(new Uint8Array(32));
  return { sk, pk: Buffer.from(await ed.getPublicKeyAsync(sk)).toString("hex") };
};

/** `nets`: which bridges the group has. `w.tg` / `w.mx` = the networks as their users see them. */
async function world(nets = ["tg", "mx"]) {
  const owner = await newKey();
  const ann = await newKey();
  const roomKey = crypto.getRandomValues(new Uint8Array(32));
  const log = new Map();
  let n = 0;
  const put = (e) => log.set(`${e.author}:${e.id}`, e); // one entry per author and id, as in the contract
  const add = (author, body, ts = Date.now(), id = `e${n++}`) => put({ author, id, ts, body: JSON.stringify(body) });
  add(owner.pk, { type: "private_room", room: { id: RID, creator: owner.pk, members: [owner.pk, ann.pk], encrypted_keys: {} } }, 1);
  const w = { owner: owner.pk, ann: ann.pk, log, add, shift: 0, out: [], failAppend: 0, bridges: {} };
  const now = () => Date.now() + w.shift;

  const tg = (w.tg = { calls: [], updates: [], bot: {}, posts: [], fail: null, next: 1 });
  tg.push = (...list) => list.forEach((u) => tg.updates.push({ update_id: tg.updates.length + 1, ...u }));
  tg.say = (text, from = TOM) => { const id = tg.next++; tg.push({ message: { message_id: id, date: Math.ceil(Date.now() / 1000) + 1, chat: { id: Number(CHAT) }, from, text } }); return id; };
  const tgFetch = async (url, init) => {
    const method = url.split("/").at(-1);
    const p = JSON.parse(init.body);
    tg.calls.push({ method, ...p });
    const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
    if (method === "getMe") return ok({ id: 123456 });
    if (method === "getChat") return ok({ id: Number(CHAT) });
    if (method === "sendMessage") { const id = tg.next++; tg.posts.push({ id, text: p.text }); return ok({ message_id: id }); }
    if (method === "setMessageReaction") {
      if (tg.fail) return { ok: false, status: tg.fail, json: async () => ({ ok: false, description: "no", parameters: { retry_after: 99 } }) };
      tg.bot[p.message_id] = p.reaction.map((r) => r.emoji);
      return ok(true); // Telegram sends no update about a bot's reaction
    }
    return ok(p.offset < 0 ? [] : tg.updates.filter((u) => u.update_id >= p.offset));
  };

  const mx = (w.mx = { calls: [], events: [], fail: null, txns: new Map() });
  mx.push = (e) => { const event = { event_id: `$${mx.events.length}`, origin_server_ts: Date.now() + 5, ...e }; mx.events.push(event); return event.event_id; };
  mx.say = (body, sender = "@al:hs") => mx.push({ type: "m.room.message", sender, content: { msgtype: "m.text", body } });
  mx.react = (on, key, sender = "@al:hs") => mx.push({ type: "m.reaction", sender, content: { "m.relates_to": { rel_type: "m.annotation", event_id: on, key } } });
  mx.redact = (redacts, sender = "@al:hs") => { mx.events.find((e) => e.event_id === redacts).redacted = true; return mx.push({ type: "m.room.redaction", sender, redacts, content: {} }); };
  mx.bot = (on) => mx.events.filter((e) => e.type === "m.reaction" && e.sender === "@bot:hs" && !e.redacted && e.content["m.relates_to"].event_id === on).map((e) => e.content["m.relates_to"].key);
  const mxFetch = async (url, init) => {
    const path = decodeURIComponent(new URL(url).pathname.replace("/_matrix/client/v3", ""));
    const reply = (status, body) => ({ ok: status < 300, status, headers: new Headers(), json: async () => body });
    const body = init.body && JSON.parse(init.body);
    if (path.endsWith("/whoami")) return reply(200, { user_id: "@bot:hs" });
    if (path.startsWith("/join/")) return reply(200, { room_id: MX });
    if (path.includes("/state/")) return reply(404, { errcode: "M_NOT_FOUND" });
    if (path.startsWith("/sync")) {
      const since = Number(new URL(url).searchParams.get("since") ?? mx.events.length);
      return reply(200, { next_batch: String(mx.events.length), rooms: { join: { [MX]: { timeline: { events: mx.events.slice(since) } } } } });
    }
    mx.calls.push({ path, body });
    const [, kind, target] = /\/(m\.room\.message|m\.reaction|redact\/(\$\w+))\/[^/]+$/.exec(path);
    if (mx.fail && kind !== "m.room.message") return reply(mx.fail, { errcode: "M_X" });
    // a repeated transaction gets the first answer, as on a homeserver, even when that event was redacted since
    if (!mx.txns.has(path)) mx.txns.set(path, target ? mx.redact(target, "@bot:hs") : mx.push({ type: kind, sender: "@bot:hs", content: body }));
    return reply(200, { event_id: mx.txns.get(path) });
  };

  const logs = {
    getEntries: async () => Object.fromEntries(log),
    append: async (_a, _n, e) => { if (w.failAppend > 0) { w.failAppend--; throw new Error("append"); } put(e); },
    getFeed: async () => "",
  };
  const kinds = {
    tg: { net: TELEGRAM_NET, room: CHAT, client: (o) => createTelegramClient({ token: TOKEN, fetch: tgFetch, sleep: async () => assert.fail("a reaction must not wait"), ...o }) },
    mx: { room: "#r:hs", client: (o) => createMatrixClient({ homeserver: "https://hs", accessToken: "t", fetch: mxFetch, sleep: async () => assert.fail("a reaction must not wait"), ...o }) },
  };
  /** (Re)start one bridge from what it last saved. */
  w.start = async (kind, disk = w.bridges[kind]?.disk) => {
    const { net, room, client } = kinds[kind];
    const sk = w.bridges[kind]?.sk ?? (await newKey()).sk;
    const b = (w.bridges[kind] = { sk, me: publicKeyOf(sk), disk });
    const print = (...a) => w.out.push(a.join(" "));
    b.run = createBridge({
      config: { app: "/app/", rooms: { [RID]: room }, pollMs: 1, matrixMaxPerMin: 60, radicaMaxPerMin: 60, homeserver: "https://hs" },
      sk, matrix: client({ log: print }), logs, net, state: R.normalizeState(disk ? JSON.parse(disk) : null), log: print, now,
      save: async (s) => { b.disk = JSON.stringify(s); },
    });
    await b.run.startup({});
    return b;
  };
  w.tick = async (times = 1) => {
    for (let i = 0; i < times; i++) {
      await new Promise((r) => setTimeout(r, 3));
      for (const k of nets) await w.bridges[k].run.tick({});
    }
  };
  w.room = (k) => JSON.parse(w.bridges[k].disk).rooms[RID];
  const bodies = () => [...log.values()].sort((a, b) => a.ts - b.ts).map((e) => ({ ...JSON.parse(e.body), by: e.author }));
  w.say = async (text, pk = w.ann, id = `msg_${n}`) => { add(pk, { type: "chat", message: { id, room_id: RID, sender: pk, text: await encryptWithSymmetricKey(roomKey, text), timestamp: Date.now() } }); return id; };
  /** A member's word on a message: one slot per pair, as the app writes it. */
  w.react = (messageId, e, on = true, pk = w.ann) => add(pk, { type: "chat_react", roomId: RID, messageId, emoji: e, on }, now(), `react|${messageId}|${e}`);
  w.kick = (target) => add(owner.pk, { type: "room_kick", roomId: RID, target, encrypted_keys: keys });
  /** `{emoji: n}` a bridge says now on a message. */
  w.said = (kind, id) => Object.fromEntries(bodies().filter((b) => b.type === "chat_react" && b.by === w.bridges[kind].me && b.messageId === id && b.on).map((b) => [b.emoji, b.n]));
  w.slots = (kind) => [...log.values()].filter((e) => e.author === w.bridges[kind].me && e.id.startsWith("chat_react:"));
  w.idOf = async (text) => { for (const b of bodies()) if (b.type === "chat" && (await decryptWithSymmetricKey(roomKey, b.message.text)).endsWith(text)) return b.message.id; };

  const keys = {};
  for (const k of nets) {
    const { me } = await w.start(k);
    keys[me] = await encryptRoomKeyForPeer(owner.sk, me, roomKey);
    add(owner.pk, { type: "room_bridge", roomId: RID, on: true, target: me, encrypted_key: keys[me], inviter_enc_pub: owner.pk }, 2);
  }
  await w.tick(2);
  return w;
}

describe("Telegram client: reactions", () => {
  it("updates: person, anonymous admin; bots, custom and paid ones left out", () => {
    const { join } = updatesToRooms([
      reaction(TOM, 5, [emoji("👍"), { type: "custom_emoji", custom_emoji_id: "1" }, { type: "paid" }, emoji("❤")]),
      reaction(undefined, 5, [emoji("🔥")], { actor_chat: { id: -5 } }),
      reaction({ id: 9, is_bot: true }, 5, [emoji("🔥")]),
      reaction(undefined, 5, [emoji("🔥")]),
      reaction(TOM, 5, undefined),
    ]);
    assert.deepEqual(join[CHAT].timeline.events.map(TELEGRAM_NET.reaction), [
      { on: `${CHAT}:5`, who: String(TOM.id), set: ["👍", "❤️"] },
      { on: `${CHAT}:5`, who: "-5", set: ["🔥"] },
      { on: `${CHAT}:5`, who: String(TOM.id), set: [] },
    ]);
    assert.ok(join[CHAT].timeline.events.every((e) => TELEGRAM_NET.toRadica(e, "1", "x") === null), "never a message");
    assert.equal(TELEGRAM_NET.reaction({ type: "m.room.message" }), null);
  });
  it("pickReactions: the first Telegram has, near ones included", () => {
    for (const [want, pick] of [[["🦖", "👍", "🔥"], ["👍"]], [["😂", "👍"], ["😂"]], [["❤️"], ["❤️"]], [["❤️\u200d🔥"], ["❤️\u200d🔥"]], [["🦖"], []], [["👍🏽"], []], [[], []]]) {
      assert.deepEqual(TELEGRAM_NET.pickReactions(want), pick, want.join());
    }
  });
});

describe("one bridge", () => {
  it("Telegram: the nearest emoji goes out, the top one changes, none is an empty list", async () => {
    const w = await world(["tg"]);
    const id = await w.say("hi");
    await w.tick();
    const on = w.tg.posts.at(-1).id;
    for (const [e, want] of [["😂", "🤣"], ["😮", "😱"], ["✅", "👌"], ["🥳", "🎉"], ["❤️", "❤"], ["🦖", undefined]]) {
      w.shift += 60_000;
      w.react(id, e);
      await w.tick();
      assert.deepEqual(w.tg.bot[on] ?? [], want ? [want] : [], e);
      w.react(id, e, false);
      await w.tick();
      assert.deepEqual(w.tg.bot[on] ?? [], []);
    }
    w.shift += 60_000;
    w.react(id, "👍");
    await w.tick();
    w.react(id, "🔥");
    await w.tick();
    assert.deepEqual(w.tg.bot[on], ["👍"], "a tie changes nothing");
    w.react(id, "🔥", true, w.owner);
    await w.tick();
    assert.deepEqual(w.tg.bot[on], ["🔥"]);
    const calls = w.tg.calls.length;
    await w.tick(3);
    assert.deepEqual(w.tg.calls.slice(calls).filter((c) => c.method !== "getUpdates"), [], "said once");
    assert.deepEqual(w.tg.calls.find((c) => c.method === "getUpdates").allowed_updates, ["message", "my_chat_member", "message_reaction"]);
  });

  it("into Radica: a message and its reaction in one update, counts, change, removal; no outside id in the log or the output", async () => {
    const w = await world(["tg"]);
    const m = w.tg.say("from tom");
    w.tg.push(reaction(TOM, m, [emoji("👍")]), reaction(EVE, m, [emoji("👍"), emoji("🍌")]));
    await w.tick(2);
    const id = await w.idOf("from tom");
    assert.deepEqual(w.said("tg", id), { "👍": 2, "🍌": 1 });
    w.tg.push(reaction(EVE, m, [emoji("🔥")]));
    await w.tick(2);
    assert.deepEqual(w.said("tg", id), { "👍": 1, "🔥": 1 });
    w.tg.push(reaction(EVE, m, []), reaction(TOM, m, []));
    await w.tick(2);
    assert.deepEqual(w.said("tg", id), {});
    const size = w.log.size;
    await w.tick(2);
    assert.equal(w.log.size, size);
    for (const who of [TOM, EVE]) assert.ok(!(JSON.stringify([...w.log]) + w.out.join()).includes(String(who.id)));
    assert.ok(!w.tg.calls.some((c) => c.method === "setMessageReaction"), "the bridge's own word is not sent back");
  });

  it("Matrix: on, off, on again really shows; the bot's events come back through /sync and change nothing", async () => {
    const w = await world(["mx"]);
    const on = w.mx.say("from al");
    await w.tick(2);
    const id = await w.idOf("from al");
    for (const state of [true, false, true, false, true]) {
      w.react(id, "👍", state);
      await w.tick(2);
      assert.deepEqual(w.mx.bot(on), state ? ["👍\ufe0f"] : [], String(state));
    }
    assert.deepEqual([w.said("mx", id), w.slots("mx").length], [{}, 0]);
    // the key's two spellings are one reaction in Radica
    w.mx.react(on, "👍\ufe0f");
    w.mx.react(on, "👍", "@bo:hs");
    w.mx.react(on, "mxc://hs/custom");
    w.mx.react(on, "lol");
    await w.tick(2);
    assert.deepEqual(w.said("mx", id), { "👍": 2 });
  });

  it("restart from the saved file: nothing is repeated or lost, a removal made meanwhile is seen", async () => {
    for (const kind of ["tg", "mx"]) {
      const w = await world([kind]);
      const on = w[kind].say("outside");
      const mine = await w.say("inside");
      await w.tick(2);
      const id = await w.idOf("outside");
      const react = (list) => (kind === "tg" ? w.tg.push(reaction(TOM, on, list.map(emoji))) : list.length ? (w.last = w.mx.react(on, list[0])) : w.mx.redact(w.last));
      react(["👍"]);
      w.react(id, "🔥");
      w.react(mine, "🎉");
      await w.tick(2);
      const calls = () => w[kind].calls.filter((c) => c.method === "setMessageReaction" || /reaction|redact/.test(c.path ?? "")).length;
      const [before, size] = [calls(), w.log.size];
      assert.equal(before, 2, kind);
      await w.start(kind);
      await w.tick(3);
      assert.deepEqual([calls(), w.log.size, w.said(kind, id)], [before, size, { "👍": 1 }], kind);
      await w.start(kind);
      react([]);
      w.react(id, "🔥", false);
      await w.tick(2);
      assert.deepEqual(w.said(kind, id), {}, kind);
      assert.deepEqual(kind === "tg" ? w.tg.bot[on] : w.mx.bot(on), [], kind);
    }
  });

  it("a crash after the append, or after the request, before the save: no double", async () => {
    const w = await world(["mx"]);
    const on = w.mx.say("outside");
    await w.tick(2);
    const id = await w.idOf("outside");
    const disk = w.bridges.mx.disk;
    w.mx.react(on, "🍌");
    w.react(id, "🔥");
    await w.tick();
    const entry = w.slots("mx")[0];
    await w.start("mx", disk); // the file is from before the tick
    await w.tick(2);
    assert.deepEqual(w.slots("mx"), [entry]);
    assert.deepEqual(w.mx.bot(on), ["🔥"]);
    w.react(id, "🔥", false);
    await w.tick();
    assert.deepEqual(w.mx.bot(on), [], "the event id is known");
  });

  it("an old bridge.json: messages known before, no burst over old reactions, new ones pass", async () => {
    const w = await world(["tg"]);
    const on = w.tg.say("old one");
    await w.tick(2);
    const id = await w.idOf("old one");
    const old = JSON.parse(w.bridges.tg.disk);
    for (const k of ["out", "reacts", "sentReacts", "reactFloor", "reactSeq"]) delete old.rooms[RID][k];
    w.react(id, "👍");
    w.shift += 5;
    await w.start("tg", JSON.stringify(old));
    await w.tick(2);
    assert.equal(w.tg.bot[on], undefined);
    w.tg.push(reaction(TOM, on, [emoji("🍌")]));
    w.react(id, "🔥");
    await w.tick(2);
    assert.deepEqual(w.tg.bot[on], ["🔥"]);
    assert.deepEqual(w.said("tg", id), { "🍌": 1 });
  });

  it("evicted from the log: a member's entry is no removal outside; a kicked member's is", async () => {
    const w = await world(["tg"]);
    const on = w.tg.say("outside");
    await w.tick(2);
    const id = await w.idOf("outside");
    w.react(id, "👍");
    await w.tick();
    w.log.delete(`${w.ann}:react|${id}|👍`);
    await w.tick(2);
    assert.deepEqual(w.tg.bot[on], ["👍"]);
    w.react(id, "👍");
    w.kick(w.ann);
    await w.tick(2);
    assert.deepEqual(w.tg.bot[on], []);
  });

  it("refused (400, 403) is not tried again; 429, 5xx are, at the next tick; messages pass meanwhile", async () => {
    for (const kind of ["tg", "mx"]) {
      for (const [status, times] of [[400, 1], [403, 1], [429, 3], [502, 3]]) {
        const w = await world([kind]);
        const id = await w.say("one");
        await w.tick();
        const net = w[kind];
        net.fail = status;
        w.react(id, "👍");
        await w.tick(3);
        const tries = net.calls.filter((c) => c.method === "setMessageReaction" || c.path?.includes("m.reaction"));
        assert.equal(tries.length, times, `${kind} ${status}`);
        assert.equal(new Set(tries.map((c) => c.path)).size, 1, "the same transaction");
        net.say("still passes");
        await w.say("so does this");
        await w.tick(2);
        assert.ok(await w.idOf("still passes"));
        assert.ok(kind === "tg" ? net.posts.at(-1).text.endsWith("so does this") : net.events.some((e) => e.content?.body?.endsWith("so does this")));
        net.fail = null;
        await w.tick();
        if (times > 1) assert.ok((kind === "tg" ? net.bot[net.posts[0].id] : net.bot(w.mx.events.find((e) => e.content?.body?.endsWith("one")).event_id)).length);
      }
    }
  });

  it("a burst: 10 entries a minute, many changes of one pair are one entry, messages are not held", async () => {
    const w = await world(["tg"]);
    const ids = Array.from({ length: 15 }, (_, i) => w.tg.say(`line ${i}`));
    w.tg.push(...ids.flatMap((m) => [reaction(TOM, m, [emoji("👍")]), reaction(EVE, m, [emoji("👍")]), reaction(TOM, m, []), reaction(TOM, m, [emoji("👍")])]));
    await w.tick();
    assert.ok(await w.idOf("line 14"), "every message is in");
    await w.tick(2);
    assert.equal(w.slots("tg").length, 10);
    w.shift += 60_000;
    await w.tick();
    assert.equal(w.slots("tg").length, 15);
    for (let i = 0; i < 15; i++) assert.deepEqual(w.said("tg", await w.idOf(`line ${i}`)), { "👍": 2 });
  });

  it("an append that fails is written at the next tick", async () => {
    const w = await world(["tg"]);
    const m = w.tg.say("x1");
    await w.tick(2);
    w.tg.push(reaction(TOM, m, [emoji("👍")]));
    w.failAppend = 1;
    await w.tick();
    const id = await w.idOf("x1");
    assert.deepEqual(w.said("tg", id), {});
    await w.tick();
    assert.deepEqual(w.said("tg", id), { "👍": 1 });
  });
});

describe("both bridges on one group", () => {
  it("put on any side it shows on the other two, removed there it leaves nothing behind", async () => {
    const w = await world();
    const tgMsg = w.tg.say("born on telegram");
    const mxMsg = w.mx.say("born on matrix");
    const radId = await w.say("born in radica");
    await w.tick(4);
    const mxCopy = (end) => w.mx.events.find((e) => e.sender === "@bot:hs" && e.content?.body?.endsWith(end)).event_id;
    const tgCopy = (end) => w.tg.posts.find((p) => p.text.endsWith(end)).id;
    const cases = [
      { id: await w.idOf("born on telegram"), tg: tgMsg, mx: mxCopy("born on telegram") },
      { id: await w.idOf("born on matrix"), tg: tgCopy("born on matrix"), mx: mxMsg },
      { id: radId, tg: tgCopy("born in radica"), mx: mxCopy("born in radica") },
    ];
    const size = w.log.size;
    const now = (c) => ({ tgBot: w.tg.bot[c.tg] ?? [], mxBot: w.mx.bot(c.mx), fromTg: w.said("tg", c.id), fromMx: w.said("mx", c.id) });
    const nothing = { tgBot: [], mxBot: [], fromTg: {}, fromMx: {} };
    for (const c of cases) {
      w.shift += 120_000;
      w.tg.push(reaction(TOM, c.tg, [emoji("🔥")]));
      await w.tick(3);
      assert.deepEqual(now(c), { ...nothing, mxBot: ["🔥"], fromTg: { "🔥": 1 } });
      w.tg.push(reaction(TOM, c.tg, []));
      await w.tick(3);
      assert.deepEqual(now(c), nothing, "put and removed on Telegram");

      const r = w.mx.react(c.mx, "🔥");
      await w.tick(3);
      assert.deepEqual(now(c), { ...nothing, tgBot: ["🔥"], fromMx: { "🔥": 1 } });
      w.mx.redact(r);
      await w.tick(3);
      assert.deepEqual(now(c), nothing, "put and removed on Matrix");

      w.shift += 120_000;
      w.react(c.id, "🔥");
      await w.tick(3);
      assert.deepEqual(now(c), { ...nothing, tgBot: ["🔥"], mxBot: ["🔥"] });
      w.react(c.id, "🔥", false);
      await w.tick(3);
      assert.deepEqual(now(c), nothing, "put and removed in Radica");

      // the same emoji on every side, taken back one at a time: no side keeps another one alive
      w.tg.push(reaction(TOM, c.tg, [emoji("🎉")]));
      const r2 = w.mx.react(c.mx, "🎉");
      w.react(c.id, "🎉");
      await w.tick(3);
      assert.deepEqual(now(c), { tgBot: ["🎉"], mxBot: ["🎉"], fromTg: { "🎉": 1 }, fromMx: { "🎉": 1 } });
      w.react(c.id, "🎉", false);
      w.shift += 120_000;
      await w.tick(3);
      assert.deepEqual(now(c), { tgBot: ["🎉"], mxBot: ["🎉"], fromTg: { "🎉": 1 }, fromMx: { "🎉": 1 } });
      w.tg.push(reaction(TOM, c.tg, []));
      await w.tick(3);
      assert.deepEqual(now(c), { ...nothing, tgBot: ["🎉"], fromMx: { "🎉": 1 } });
      w.mx.redact(r2);
      await w.tick(3);
      assert.deepEqual(now(c), nothing);
    }
    const calls = w.tg.calls.filter((c) => c.method !== "getUpdates").length + w.mx.calls.length;
    const last = JSON.stringify([...w.log]);
    await w.tick(5);
    assert.equal(w.tg.calls.filter((c) => c.method !== "getUpdates").length + w.mx.calls.length, calls, "quiet afterwards");
    assert.equal(JSON.stringify([...w.log]), last);
    assert.ok(w.log.size - size <= 3 * 2 + 2 * 6, "slots are reused");
    for (const k of ["tg", "mx"]) assert.deepEqual(w.room(k).sentReacts, {}, k);
  });
});
