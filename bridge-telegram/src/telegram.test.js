// Telegram client against a fake `fetch`, plus one createBridge dry run (no Telegram, no Freenet node). TASK-071.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { createHash } from "node:crypto";
import { loadTelegramConfig, createTelegramClient, updatesToRooms, telegramHint, TELEGRAM_NET } from "./telegram.js";
import { createBridge, loadKey, publicKeyOf } from "../../bridge-matrix/src/main.js";
import * as R from "../../bridge-matrix/src/relay.js";
import { linkLine } from "../../shared/bridge.js";
import { bridgeLinkMessage } from "../../shared/protocol.js";
import { encryptRoomKeyForPeer, encryptWithSymmetricKey, decryptWithSymmetricKey } from "../../attester/src/roomCrypto.js";
import * as ed from "../../attester/node_modules/@noble/ed25519/index.js";

const TOKEN = "123456:AAsecret_do-not-log";
const BOT_ID = 123456;
const CHAT = "-1001";
const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
const fail = (status, description, parameters) => ({ ok: false, status, json: async () => ({ ok: false, description, parameters }) });
const message = (id, text, extra = {}) => ({ update_id: id, message: { message_id: id, date: Math.ceil(Date.now() / 1000) + 1, chat: { id: Number(CHAT) }, from: { id: 7, first_name: "Tom", last_name: "T" }, text, ...extra } });

/** Client whose fetch answers with `reply(method, params)`. */
function client(reply) {
  const calls = [], logs = [], slept = [];
  const c = createTelegramClient({
    token: TOKEN,
    fetch: async (url, init) => {
      const method = url.split("/").at(-1);
      const params = JSON.parse(init.body);
      calls.push({ method, params });
      return reply(method, params, url);
    },
    sleep: async (ms) => { slept.push(ms); },
    log: (...a) => logs.push(a.join(" ")),
  });
  return { c, calls, logs, slept };
}

describe("config", () => {
  it("bad pair is a warning, never echoes the token; shared Matrix env is ignored", () => {
    const cfg = loadTelegramConfig({
      TELEGRAM_BOT_TOKEN: TOKEN,
      TELEGRAM_ROOMS: `privroom_a=-1001,privroom_b=42,nope=-2,privroom_c=${TOKEN}`,
      DATA_DIR: "/data/telegram", BRIDGE_KEY_FILE: "/data/bridge/bridge.key", BRIDGE_ROOMS: "privroom_z=!x:hs", MATRIX_MAX_PER_MIN: "99",
    });
    assert.deepEqual(cfg.rooms, { privroom_a: "-1001" });
    assert.equal(cfg.warnings.length, 3);
    assert.ok(cfg.warnings.every((w) => /pair ignored/.test(w)));
    assert.equal(cfg.keyFile, join("/data/telegram", "bridge.key"));
    assert.equal(cfg.matrixMaxPerMin, 20);
    assert.equal(cfg.botToken, TOKEN);
    assert.ok(!(inspect(cfg) + JSON.stringify(cfg)).includes(TOKEN));
  });
  it("missing or malformed token throws without echoing it", () => {
    assert.throws(() => loadTelegramConfig({}), /TELEGRAM_BOT_TOKEN is required/);
    assert.throws(() => loadTelegramConfig({ TELEGRAM_BOT_TOKEN: "oops secret" }), (e) => /not a bot token/.test(e.message) && !e.message.includes("oops"));
  });
});

describe("update mapping", () => {
  it("text only, names, chat-scoped event id, leave / kicked / migrate", () => {
    const logs = [];
    const r = updatesToRooms([
      message(1, "> quoted"),
      message(2, "anon", { sender_chat: { id: -5, title: "Admins" } }),
      message(3, "nick", { from: { id: 8, username: "nick8" } }),
      message(4, undefined, { photo: [] }),
      { update_id: 5, my_chat_member: { chat: { id: -2 }, new_chat_member: { status: "kicked" } } },
      { update_id: 6, my_chat_member: { chat: { id: -3 }, new_chat_member: { status: "left" } } },
      { update_id: 7, my_chat_member: { chat: { id: -4 }, new_chat_member: { status: "member" } } },
      { update_id: 8, message: { chat: { id: -6 }, migrate_to_chat_id: -1006 } },
    ], (m) => logs.push(m));
    assert.deepEqual(Object.keys(r.leave).sort(), ["-2", "-3", "-6"]);
    assert.match(logs.join(), /-1006/);
    assert.deepEqual(Object.keys(r.join), [CHAT]);
    const ev = r.join[CHAT].timeline.events;
    assert.deepEqual(ev.map((e) => e.event_id), [`${CHAT}:1`, `${CHAT}:2`, `${CHAT}:3`]);
    assert.deepEqual(r.join[CHAT].state.events.map((e) => e.content.displayname), ["Tom T", "Admins", "nick8"]);
  });
  it("toRadica drops the own bot and empty text, keeps a leading >", () => {
    const ev = (sender, body) => ({ sender, content: { body } });
    assert.equal(TELEGRAM_NET.toRadica(ev(String(BOT_ID), "echo"), String(BOT_ID), "Bot"), null);
    assert.equal(TELEGRAM_NET.toRadica(ev("7", "  "), String(BOT_ID), "Tom"), null);
    assert.equal(TELEGRAM_NET.toRadica(ev("7", "> q"), String(BOT_ID), "Tom"), "[Telegram] Tom: > q");
  });
});

describe("client", () => {
  it("first start takes the position only (offset -1, no events); later syncs advance it", async () => {
    let updates = [message(40, "old")];
    const { c, calls } = client(() => ok(updates));
    assert.deepEqual(await c.sync({ timeout: 0 }), { next_batch: "41", rooms: {} });
    assert.equal(calls[0].params.offset, -1);
    updates = [];
    assert.equal((await c.sync({ timeout: 0 })).next_batch, "0");
    assert.equal((await c.sync({ since: "41", timeout: 5000 })).next_batch, "41");
    assert.deepEqual([calls[2].params.offset, calls[2].params.timeout], [41, 5]);
  });
  it("sendText posts plain text; whoami warns about privacy mode", async () => {
    const { c, calls, logs } = client((m) => ok(m === "getMe" ? { id: BOT_ID, can_read_all_group_messages: false } : { message_id: 9 }));
    assert.deepEqual(await c.whoami(), { user_id: String(BOT_ID) });
    assert.match(logs.join(), /privacy mode/);
    await c.sendText(CHAT, "txn", "a *b*", {});
    assert.deepEqual(calls.at(-1).params, { chat_id: CHAT, text: "a *b*" });
  });
  it("the token is in no error or log; 429 waits retry_after then throws", async () => {
    const replies = [
      (url) => { throw new TypeError(`fetch failed ${url}`); },
      (url) => fail(404, `not found: ${url}`),
      () => fail(429, `slow down ${TOKEN}`, { retry_after: 3 }),
    ];
    const { c, logs, slept } = client((_m, _p, url) => replies.shift()(url));
    for (const status of [0, 404, 429]) {
      await assert.rejects(c.join(CHAT), (e) => e.status === status && !(inspect(e) + e.message).includes(TOKEN));
    }
    assert.deepEqual(slept, [3000]);
    assert.ok(!logs.join().includes(TOKEN));
    assert.ok(telegramHint({ status: 401 }) && telegramHint({ status: 409 }));
    assert.equal(telegramHint({ status: 500 }), "");
  });
});

describe("createBridge dry run with the Telegram client", () => {
  it("consent, both ways, own bot dropped, restart with saved state resends nothing, kick stops", async () => {
    const RID = "privroom_tg";
    const sk = await loadKey(join(await mkdtemp(join(tmpdir(), "tg-")), "bridge.key"));
    const me = publicKeyOf(sk);
    const cSk = crypto.getRandomValues(new Uint8Array(32));
    const creator = Buffer.from(await ed.getPublicKeyAsync(cSk)).toString("hex");
    const key = crypto.getRandomValues(new Uint8Array(32));
    const log = [];
    let n = 0;
    const add = (author, body, ts = Date.now()) => log.push({ author, id: `e${n++}`, ts, body: JSON.stringify(body) });
    add(creator, { type: "private_room", room: { id: RID, creator, members: [creator], encrypted_keys: {} } }, 1);
    const logs = {
      getEntries: async () => Object.fromEntries(log.map((e) => [`${e.author}:${e.id}`, e])),
      append: async (_a, _n, e) => { log.push(e); },
      getFeed: async () => "",
    };
    const pending = [];
    const sent = [];
    const { c } = client((method, p) => {
      if (method === "getMe") return ok({ id: BOT_ID });
      if (method === "getChat") return ok({ id: Number(p.chat_id) });
      if (method === "sendMessage") { sent.push(p.text); return ok({ message_id: sent.length }); }
      return ok(p.offset < 0 ? [] : pending.filter((u) => u.update_id >= p.offset));
    });
    let disk = null;
    const start = async () => {
      const bridge = createBridge({
        config: { app: "/app/", rooms: { [RID]: CHAT }, pollMs: 1, matrixMaxPerMin: 20, radicaMaxPerMin: 20 },
        sk, matrix: c, logs, net: TELEGRAM_NET, state: R.normalizeState(disk && JSON.parse(disk)),
        save: async (s) => { disk = JSON.stringify(s); },
      });
      await bridge.startup({});
      return bridge;
    };
    const mine = () => Promise.all(log.map((e) => ({ e, b: JSON.parse(e.body) })).filter((x) => x.e.author === me && x.b.type === "chat").map((x) => decryptWithSymmetricKey(key, x.b.message.text)));

    let bridge = await start();
    await bridge.tick({});
    assert.equal(bridge.ctxs.get(RID).status, "off", "no room_bridge: no consent");
    assert.deepEqual(await mine(), []);

    add(creator, { type: "room_bridge", roomId: RID, on: true, target: me, encrypted_key: await encryptRoomKeyForPeer(cSk, me, key), inviter_enc_pub: creator }, 2);
    await bridge.tick({});
    assert.deepEqual(await mine(), [TELEGRAM_NET.announcement]);

    await new Promise((r) => setTimeout(r, 2));
    add(creator, { type: "chat", message: { id: "m1", room_id: RID, sender: creator, text: await encryptWithSymmetricKey(key, "hello telegram"), timestamp: Date.now() } });
    pending.push(message(10, "hi radica"), message(11, "echo", { from: { id: BOT_ID, first_name: "Bot" } }));
    await bridge.tick({});
    assert.equal(sent.length, 1);
    assert.match(sent[0], /^[0-9a-f]{8}: hello telegram$/);
    assert.deepEqual((await mine()).slice(1), ["[Telegram] Tom T: hi radica"]);

    bridge = await start();
    await bridge.tick({});
    await bridge.tick({});
    assert.equal(sent.length, 1, "no resend to Telegram");
    assert.equal((await mine()).length, 2, "no duplicate in Radica");

    pending.push({ update_id: 12, my_chat_member: { chat: { id: Number(CHAT) }, new_chat_member: { status: "kicked" } } });
    await bridge.tick({});
    assert.ok(bridge.stopped.has(RID));
  });
});

describe("account link over Telegram (TASK-162)", () => {
  const RID = "privroom_link";
  const MX = "!m:hs";
  const nap = () => new Promise((r) => setTimeout(r, 3));
  const newKey = async () => {
    const sk = crypto.getRandomValues(new Uint8Array(32));
    return { sk, pk: Buffer.from(await ed.getPublicKeyAsync(sk)).toString("hex") };
  };
  let id = 100;

  /** One group with its Telegram bridge (real client over a fake `fetch`) and, with `both`, its Matrix bridge too. */
  async function world({ both = false } = {}) {
    const owner = await newKey();
    const roomKey = crypto.getRandomValues(new Uint8Array(32));
    const log = [];
    const add = (author, body, ts = Date.now()) => log.push({ author, id: `e${log.length}`, ts, body: JSON.stringify(body) });
    add(owner.pk, { type: "private_room", room: { id: RID, creator: owner.pk, members: [owner.pk], encrypted_keys: {} } }, 1);
    const logs = {
      getEntries: async () => Object.fromEntries(log.map((e) => [`${e.author}:${e.id}`, e])),
      append: async (_a, _n, e) => { log.push(e); },
      getFeed: async () => "",
    };
    const w = { owner, log, msgs: [], updates: [], tgSent: [], mxSent: [], mxSync: [] };
    const { c } = client((method, p) => {
      if (method === "getMe") return ok({ id: BOT_ID });
      if (method === "getChat") return ok({ id: Number(p.chat_id) });
      if (method === "sendMessage") { w.tgSent.push(p.text); return ok({ message_id: w.tgSent.length }); }
      return ok(p.offset < 0 ? [] : w.updates.filter((u) => u.update_id >= p.offset));
    });
    const matrix = {
      whoami: async () => ({ user_id: "@bot:hs" }), join: async () => MX, isEncrypted: async () => false,
      sync: async () => ({ next_batch: "s", rooms: { join: { [MX]: { timeline: { events: w.mxSync.splice(0) } } } } }),
      sendText: async (_r, _t, body) => { w.mxSent.push(body); return "$x"; },
    };
    const config = (room) => ({ app: "/app/", rooms: { [RID]: room }, pollMs: 1, matrixMaxPerMin: 60, radicaMaxPerMin: 60 });
    const bridge = async (extra) => {
      const { sk, pk } = await newKey();
      add(owner.pk, { type: "room_bridge", roomId: RID, on: true, target: pk, encrypted_key: await encryptRoomKeyForPeer(owner.sk, pk, roomKey), inviter_enc_pub: owner.pk }, 2);
      const b = createBridge({ sk, logs, state: R.normalizeState(null), save: async () => {}, log: (...a) => w.msgs.push(a.join(" ")), ...extra });
      await b.startup({});
      return b;
    };
    w.tg = await bridge({ config: config(CHAT), matrix: c, net: TELEGRAM_NET });
    if (both) w.mx = await bridge({ config: config("#r:hs"), matrix });
    w.tick = async () => { await nap(); await w.tg.tick({}); if (both) await w.mx.tick({}); };
    w.code = (bridge = w.tg.me, extra = {}) => {
      const secret = Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
      const h = createHash("sha256").update(bridgeLinkMessage(RID, bridge, owner.pk, secret)).digest("hex");
      add(owner.pk, { type: "bridge_link", roomId: RID, bridge, h, exp: Date.now() + 600_000, ...extra });
      return linkLine(secret, h);
    };
    w.say = async (...list) => { w.updates.push(...list.map(([text, extra]) => message(id++, text, extra))); await w.tick(); };
    const by = (pk, type) => log.filter((e) => e.author === pk).map((e) => JSON.parse(e.body)).filter((b) => b.type === type);
    w.links = (bridge = w.tg.me) => by(bridge, "bridge_links").at(-1).links;
    /** `[plaintext, linked]` of each line the bridge wrote, without its announcement. */
    w.lines = async (bridge = w.tg.me) => (await Promise.all(by(bridge, "chat").map(async ({ message: m }) => [await decryptWithSymmetricKey(roomKey, m.text), m.linked]))).slice(1);
    await w.tick();
    await w.tick();
    await nap();
    return w;
  }
  const ANN = { from: { id: 7001100110011, first_name: "Ann", username: "ann_tg" } };
  const EVE = { from: { id: 7002200220022, first_name: "Eve", username: "eve_tg" } };
  const NEWS = { sender_chat: { id: -100777, title: "News" } };

  it("a channel, an anonymous admin or a bot cannot link, and its code is used up for whoever copies it", async () => {
    for (const refused of [
      { from: { id: 777000, first_name: "Telegram" }, ...NEWS },
      { from: { id: 1087968824, first_name: "Group" }, sender_chat: { id: Number(CHAT), title: "Group" } },
      { from: { id: 555, is_bot: true, first_name: "Helper" } },
    ]) {
      const w = await world();
      const line = w.code();
      await w.say([line, refused], [line, EVE]);
      await w.say(["hi", refused], ["hi", EVE]);
      assert.deepEqual(w.links(), {});
      assert.deepEqual((await w.lines()).map((l) => l[1]), [undefined, undefined]);
      assert.equal(w.tgSent.length, 0, "no link notice");
    }
  });

  it("a post in a channel's name is not its author's: no unlink, no Radica name", async () => {
    const w = await world();
    await w.say([w.code(), ANN]);
    await w.say(["radica-unlink", { ...ANN, ...NEWS }], ["hi", { ...ANN, ...NEWS }]);
    assert.ok(w.links()[w.owner.pk]);
    assert.deepEqual(await w.lines(), [["[Telegram] News: hi", undefined]]);
  });

  it("links the first sender, never the copier; id, username and code stay out of the log and the output", async () => {
    const w = await world();
    const line = w.code(undefined, { badge: true });
    await w.say([line, ANN], [line, EVE]);
    await w.say(["hello", ANN], ["me too", EVE], ["bad radica-link 123", ANN]);
    assert.deepEqual(await w.lines(), [["[Telegram] Ann: hello", w.owner.pk], ["[Telegram] Eve: me too", undefined]]);
    assert.equal(w.links()[w.owner.pk].badge.user, "");
    assert.equal(w.tgSent.length, 1);
    assert.match(w.tgSent[0], /^Ann is now linked to /);
    await w.say(["radica-unlink", ANN]);
    await w.say(["again", ANN], [line, ANN], ["and again", ANN]);
    assert.deepEqual((await w.lines()).slice(2), [["[Telegram] Ann: again", undefined], ["[Telegram] Ann: and again", undefined]]);
    const out = JSON.stringify(w.log) + w.msgs.join("\n");
    for (const secret of ["7001100110011", "7002200220022", "ann_tg", "eve_tg", line.slice(12, 44)]) assert.ok(!out.includes(secret), secret);
  });

  it("a code in a photo's caption links its sender, is used up and is not relayed (TASK-168)", async () => {
    const w = await world();
    const photo = [{ file_id: "f", file_unique_id: "u", width: 9, height: 9 }];
    const line = w.code();
    await w.say([undefined, { ...ANN, photo, caption: `see\n${line}` }], [line, EVE]);
    assert.ok(w.links()[w.owner.pk]);
    assert.deepEqual(await w.lines(), []);
    const mine = "[Telegram] Ann: me\nsent a photo (not shown)";
    await w.say([undefined, { ...ANN, photo, caption: "me" }], ["copied", EVE]);
    assert.deepEqual(await w.lines(), [[mine, w.owner.pk], ["[Telegram] Eve: copied", undefined]]);
  });

  it("the username is signed into the badge only when asked for, the numeric id never", async () => {
    const w = await world();
    await w.say([w.code(undefined, { badge: true, user: true }), ANN]);
    assert.equal(w.links()[w.owner.pk].badge.user, "ann_tg");
    assert.ok(!(JSON.stringify(w.log) + w.msgs.join()).includes("7001100110011"));
  });

  it("both bridges in one group: a code line crosses nowhere, a linked line is forwarded with its plain name only", async () => {
    const w = await world({ both: true });
    const mxEvent = (body) => ({ type: "m.room.message", event_id: `$${id++}`, sender: "@ann:hs", origin_server_ts: Date.now() + 5, content: { msgtype: "m.text", body } });
    const forTelegram = w.code();
    const forMatrix = w.code(w.mx.me);
    // each code pasted on the wrong side links nothing there
    w.mxSync.push(mxEvent(forTelegram), mxEvent("radica-link oops"));
    await w.say([forMatrix, ANN]);
    assert.deepEqual([w.links(), w.links(w.mx.me)], [{}, {}]);
    w.mxSync.push(mxEvent(forMatrix));
    await w.say([forTelegram, ANN]);
    await w.tick();
    assert.ok(w.links()[w.owner.pk] && w.links(w.mx.me)[w.owner.pk], "one link per network");
    await w.say(["from telegram", ANN]);
    w.mxSync.push(mxEvent("from matrix"));
    for (let i = 0; i < 3; i++) await w.tick();
    assert.deepEqual(await w.lines(), [["[Telegram] Ann: from telegram", w.owner.pk]]);
    assert.deepEqual(await w.lines(w.mx.me), [["[Matrix] ann: from matrix", w.owner.pk]]);
    assert.equal(w.mxSent.filter((l) => l === "Ann (Telegram): from telegram").length, 1);
    assert.equal(w.tgSent.filter((l) => l === "ann (Matrix): from matrix").length, 1);
    assert.equal(w.mxSent.length + w.tgSent.length, 4, "those two and one notice each");
    assert.ok(![...w.mxSent, ...w.tgSent].some((l) => /radica-link/.test(l)));
  });
});
