// Telegram moderation (TASK-164): the moderator with a fake Bot API, model and clock, then the real client, then full
// `createBridge` runs. After every test: no Bot API method beyond the five allowed ones, no id, name or text in a log.
import { afterEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { inspect } from "node:util";
import { createModerator, NOTICE, WAIT_MS } from "./moderation.js";
import { createTelegramClient, loadTelegramConfig, TELEGRAM_NET } from "./telegram.js";
import { createBridge, publicKeyOf } from "../../bridge-matrix/src/main.js";
import * as R from "../../bridge-matrix/src/relay.js";
import { encryptRoomKeyForPeer, decryptWithSymmetricKey } from "../../attester/src/roomCrypto.js";
import * as ed from "../../attester/node_modules/@noble/ed25519/index.js";

const CHAT = "-1001";
const TOKEN = "123456:AAsecret_do-not-log";
const KEY = "sk-or-secret";
const BOT = 123456;
const ADMIN = 7000000000001;
const ANN = 7000000000002;
const BOB = 7000000000003;
const WARNING = "⚠️ A message was removed (spam). If it was yours and this is a mistake, ask a group admin.";
const ALLOWED = ["getMe", "getChatMember", "getChatAdministrators", "sendMessage", "deleteMessage"];

const allMethods = new Set();
const allLogs = [];
afterEach(() => {
  const methods = [...allMethods];
  const logs = allLogs.splice(0).join("\n");
  allMethods.clear();
  assert.deepEqual(methods.filter((m) => !ALLOWED.includes(m)), [], "no ban, mute or any other method");
  for (const secret of [/70000000000\d\d/, /Name/, /SPAM/, /hello/, /secret/]) assert.doesNotMatch(logs, secret);
});

const flush = () => new Promise((r) => setImmediate(r));
let updateId = 100;
const msg = (id, user, text, extra = {}, kind = "message") => ({
  update_id: updateId++,
  [kind]: { message_id: id, date: Math.ceil(Date.now() / 1000) + 1, chat: { id: Number(CHAT) }, from: { id: user, first_name: `Name${user}` }, text, ...extra },
});
const edit = (id, user, text, extra) => msg(id, user, text, extra, "edited_message");
const link = (url) => [{ type: "bold", offset: 0, length: 1 }, { type: "text_link", offset: 0, length: 4, url }];
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));

/** The Bot API of a group where the bot has its right and ADMIN is the only admin. */
const botApi = (method) =>
  ({ getMe: { id: BOT }, getChatMember: { status: "administrator", can_delete_messages: true }, getChatAdministrators: [{ user: { id: ADMIN } }] })[method] ?? { message_id: 5 };
/** A model that flags every post containing SPAM, in a first look and in a second opinion. */
const flagSpam = (content) =>
  JSON.stringify(content.split("</post>").flatMap((p, i) => (/SPAM/.test(p) ? [{ i, category: "spam", confidence: "high", reason: "MODEL WORDS" }] : [])));
const boom = (status) => () => { throw Object.assign(new Error(`secret ${ANN}`), { status }); };

function world({ requests = 100, api = {}, answer = flagSpam, state = {}, t = Date.UTC(2026, 0, 1, 1) } = {}) {
  const w = { calls: [], asked: [], logs: [], order: [], state, t, api, answer };
  const m = createModerator({
    chats: [CHAT], requests, now: () => w.t,
    log: (...a) => { w.logs.push(a.join(" ")); allLogs.push(a.join(" ")); },
    call: async (method, params) => {
      w.calls.push({ method, ...params });
      w.order.push(method);
      allMethods.add(method);
      return w.api[method] ? w.api[method](params) : botApi(method);
    },
    ask: async (messages) => { w.asked.push(messages[1].content); w.order.push("ask"); return w.answer(messages[1].content, w.asked.length); },
  });
  m.attach(state);
  w.see = async (...updates) => { m.see(updates); await flush(); };
  w.wait = async (ms = WAIT_MS) => { w.t += ms; await w.see(); };
  w.go = async (...updates) => { await w.see(...updates); await w.wait(); };
  w.removed = () => m.takeRemoved().map((r) => { assert.equal(r.chat, CHAT); return r.id; });
  w.deleted = () => w.calls.filter((c) => c.method === "deleteMessage").map((c) => c.message_id);
  w.said = () => w.calls.filter((c) => c.method === "sendMessage").map((c) => c.text);
  return w;
}

describe("a flagged message", () => {
  it("is deleted and its copy handed over once; one warning per person, naming nobody and quoting nothing", async () => {
    const w = world();
    await w.go(msg(1, ANN, "SPAM one"), msg(2, BOB, "hello"));
    assert.deepEqual([w.deleted(), w.removed(), w.removed()], [[1], [1], []]);
    assert.deepEqual(w.said(), [NOTICE, WARNING]);
    await w.go(msg(3, ANN, "SPAM two"));
    assert.deepEqual([w.deleted(), w.said().length], [[1, 3], 2]);
    await w.go(msg(4, BOB, "SPAM three"));
    assert.deepEqual(w.said(), [NOTICE, WARNING, WARNING]);
    assert.ok(w.calls.every((c) => c.method === "getMe" || c.chat_id === CHAT));
  });

  it("is kept unless a second look at it alone agrees", async () => {
    const first = '[{"i":0,"category":"scam","confidence":"high"}]';
    for (const second of ["[]", "no idea", '[{"i":0,"category":"spam","confidence":"high"}]', '[{"i":0,"category":"scam","confidence":"low"}]', null]) {
      const w = world({ answer: (_c, n) => (n === 1 ? first : second ?? boom()()) });
      await w.go(msg(1, ANN, "win a prize"), msg(2, BOB, "good morning"));
      assert.equal(w.asked.length, 2);
      assert.ok(!w.asked[1].includes("good morning"), "asked alone");
      assert.deepEqual([w.deleted(), w.removed(), w.said()], [[], [], [NOTICE]], String(second));
    }
  });

  it("400 on delete (gone, too old) still removes the copy; any other error removes nothing; neither warns", async () => {
    for (const [status, copies] of [[400, [1]], [429, []], [0, []]]) {
      const w = world({ api: { deleteMessage: boom(status) } });
      await w.go(msg(1, ANN, "SPAM"));
      assert.deepEqual([w.removed(), w.said()], [copies, [NOTICE]], String(status));
    }
  });

  it("a warning that cannot be posted is tried again next time", async () => {
    const w = world();
    await w.go(msg(1, BOB, "hello"));
    w.api.sendMessage = boom(403);
    await w.go(msg(2, ANN, "SPAM a"));
    delete w.api.sendMessage;
    await w.go(msg(3, ANN, "SPAM b"));
    assert.deepEqual([w.deleted(), w.said().at(-1), w.state.mod.warned], [[2, 3], WARNING, [`${CHAT}:${ANN}`]]);
  });
});

describe("who and what is judged", () => {
  it("never sends to the model an admin, an anonymous admin, a channel, a bot, a bare link command or another chat", async () => {
    const skipped = {
      admin: msg(1, ADMIN, "SPAM admin"),
      anonymous: msg(2, 1087968824, "SPAM anonymous", { sender_chat: { id: Number(CHAT) } }),
      channel: msg(3, 777000, "SPAM channel", { sender_chat: { id: -100777 } }),
      bot: msg(4, BOT, "SPAM bot", { from: { id: BOT, is_bot: true } }),
      link: msg(5, ANN, `radica-link ${"ab".repeat(24)}`),
      linkCaption: msg(6, ANN, undefined, { caption: `radica-unlink ${"ab".repeat(24)}` }),
      otherChat: msg(7, ANN, "SPAM elsewhere", { chat: { id: -1002 } }),
      nothing: msg(8, ANN, undefined, { photo: [] }),
    };
    for (const [who, update] of Object.entries(skipped)) {
      const w = world();
      await w.go(update);
      assert.deepEqual([w.asked, w.deleted(), w.said()], [[], [], []], who);
    }
    const w = world();
    await w.go(...Object.values(skipped), msg(9, ANN, "SPAM person"));
    assert.deepEqual(w.deleted(), [9]);
    assert.equal(w.asked[0].match(/<post /g).length, 1);
  });

  it("spam that carries a link command is judged, and a live code never reaches the model", async () => {
    const code = "ab".repeat(24);
    const w = world();
    await w.go(
      msg(1, ANN, `SPAM radica-link ${code}`),
      msg(2, BOB, undefined, { caption: `SPAM ${code.toUpperCase()} radica-unlink` }),
      msg(3, BOB, "SPAM here", { entities: [{ type: "text_link", url: `https://x.example/${code}` }] }),
    );
    assert.deepEqual(w.deleted(), [1, 2, 3]);
    assert.doesNotMatch(w.asked.join("\n"), /(ab){4}/i);
  });

  it("sends the text only: no id, no name", async () => {
    const w = world();
    await w.go(msg(1, ANN, "hello there"), msg(2, BOB, "x".repeat(3000)));
    assert.doesNotMatch(w.asked[0], /Name|70000000000/);
    assert.equal(w.asked[0].match(/x+/)[0].length, 1000);
  });

  it("judges captions and edits; an edit replaces the waiting text without postponing the check", async () => {
    const w = world();
    await w.go(msg(1, ANN, undefined, { caption: "SPAM caption" }), msg(2, BOB, "hello"));
    await w.go(edit(2, BOB, "SPAM now"));
    assert.deepEqual(w.deleted(), [1, 2]);
    await w.go(msg(3, BOB, "SPAM"), edit(3, BOB, "fine now"), msg(4, BOB, "SPAM"), edit(4, BOB, "radica-link x"));
    assert.deepEqual(w.deleted(), [1, 2]);
    assert.match(w.asked.at(-1), /fine now/);
    assert.doesNotMatch(w.asked.at(-1), /SPAM/);
    const asked = w.asked.length;
    await w.see(msg(5, BOB, "one"));
    for (let i = 1; i <= 3; i++) {
      assert.equal(w.asked.length, asked);
      w.t += WAIT_MS / 3;
      await w.see(edit(5, BOB, `edit ${i}`));
    }
    assert.match(w.asked.at(-1), /edit 3/);
  });

  it("shows the model the address hidden behind words, in a text and in a caption, even after a long text", async () => {
    const w = world();
    await w.go(
      msg(1, ANN, "click here", { entities: link("https://SPAM.example/a") }),
      msg(2, BOB, "click here", { entities: link("https://good.example/") }), // same words, other address: not the same item
      msg(3, BOB, undefined, { caption: "nice photo", caption_entities: link("https://SPAM.example/b") }),
      msg(4, ANN, "y".repeat(2000), { entities: link("https://SPAM.example/c") }),
    );
    await w.wait();
    await w.wait();
    for (const url of ["https://SPAM.example/a", "https://good.example/", "https://SPAM.example/b", "https://SPAM.example/c"]) assert.ok(w.asked.join().includes(url), url);
    assert.ok(!w.deleted().includes(2));
    // three bad of four is more than half: that answer is refused (see the raid test), so judge them apart too
    for (const [i, u] of [msg(11, ANN, "click here", { entities: link("https://SPAM.example/a") }), msg(12, ANN, undefined, { caption: "nice", caption_entities: link("https://SPAM.example/b") }), msg(13, ANN, "y".repeat(2000), { entities: link("https://SPAM.example/c") })].entries()) {
      await w.go(u);
      assert.ok(w.deleted().includes(11 + i));
    }
  });
});

describe("rights and notice", () => {
  const broken = {
    "not an admin": { getChatMember: () => ({ status: "member" }) },
    "no delete right": { getChatMember: () => ({ status: "administrator", can_delete_messages: false }) },
    "own rights unreadable": { getChatMember: boom(500) },
    "own id unreadable": { getMe: boom(0) },
    "admin list unreadable": { getChatAdministrators: boom(500) },
    "notice refused": { sendMessage: boom(403) },
  };
  for (const [name, api] of Object.entries(broken)) {
    it(`${name}: nothing sent to the model, nothing deleted, logged once; works again when fixed`, async () => {
      const w = world({ api });
      await w.go(msg(1, ANN, "SPAM"));
      await w.go(msg(2, ANN, "SPAM"));
      assert.deepEqual([w.asked, w.deleted(), w.removed()], [[], [], []]);
      assert.equal(w.logs.length, 1);
      w.api = {};
      await w.go(msg(3, ANN, "SPAM"));
      assert.deepEqual(w.deleted(), [3], "the lines let go before are not judged later");
    });
  }

  it("someone made admin while their message waits is left alone", async () => {
    const w = world();
    await w.go(msg(1, BOB, "hello"));
    await w.see(msg(2, ANN, "SPAM"));
    w.api.getChatAdministrators = () => [{ user: { id: ADMIN } }, { user: { id: ANN } }];
    await w.wait();
    assert.deepEqual([w.asked.length, w.deleted()], [1, []]);
  });

  it("the notice names the AI service, comes before the first request, once, also after a restart", async () => {
    const w = world();
    await w.go(msg(1, ANN, "hello"));
    assert.ok(w.order.indexOf("sendMessage") >= 0 && w.order.indexOf("sendMessage") < w.order.indexOf("ask"));
    assert.match(NOTICE, /AI service \(OpenRouter\)/);
    await w.go(msg(2, ANN, "SPAM"));
    const again = world({ state: R.normalizeState(JSON.parse(JSON.stringify(w.state))) });
    await again.go(msg(3, ANN, "SPAM again"));
    assert.deepEqual([again.deleted(), again.said()], [[3], []], "neither the notice nor the warning is repeated");
  });
});

describe("floods and the daily limit", () => {
  it("one text ten times: every copy goes with 2 requests, at once, with one warning", async () => {
    const w = world();
    await w.see(...many(10, (i) => msg(i + 1, ANN, "SPAM same")));
    assert.deepEqual([w.deleted().length, w.asked.length, w.said().length], [10, 2, 2]);
  });

  it("ten different texts from one person all go when the limit allows it (15 requests)", async () => {
    const w = world({ requests: 15 });
    await w.go(...many(10, (i) => msg(i + 1, ANN, `SPAM ${i}`)));
    for (let i = 0; i < 6; i++) await w.wait();
    assert.deepEqual([w.deleted().length, w.asked.length], [10, 15]);
  });

  it("one flooder does not shield their messages by tripping the half rule in a busy group", async () => {
    const w = world();
    await w.see(...many(8, (i) => msg(i + 1, ANN, `SPAM ${i}`)), msg(9, BOB, "hello"), msg(10, BOB, "hello again"));
    assert.equal(w.deleted().length, 2);
  });

  it("known limit: an answer flagging more than half (a raid, or a model talked into it) deletes nothing", async () => {
    const w = world();
    await w.go(...many(4, (i) => msg(i + 1, ANN + i, `SPAM ${i}`)));
    assert.deepEqual([w.asked.length, w.deleted()], [1, []]);
  });

  it("stops at the daily limit, says so once, starts again the next day; a restart does not reset it", async () => {
    let w = world({ requests: 3 });
    await w.go(msg(1, ANN, "SPAM a")); // 2 used, 1 left: not enough for a look and its second opinion
    for (const id of [2, 3]) await w.go(msg(id, ANN, `SPAM ${id}`));
    assert.deepEqual([w.asked.length, w.deleted()], [2, [1]]);
    assert.equal(w.logs.filter((l) => /daily request limit/.test(l)).length, 1);
    w = world({ requests: 3, t: w.t, state: R.normalizeState(JSON.parse(JSON.stringify(w.state))) });
    await w.go(msg(4, ANN, "SPAM b"));
    assert.equal(w.asked.length, 0);
    w.t += 864e5;
    await w.go(msg(5, ANN, "SPAM c"));
    assert.deepEqual(w.deleted(), [5], "lines from before are not judged later");
  });

  it("the limit also holds inside one pass, and failed requests count", async () => {
    let w = world({ requests: 2 });
    await w.go(msg(1, ANN, "SPAM a"), msg(2, BOB, "SPAM b"), msg(3, ANN, "hello"), msg(4, BOB, "hi all"));
    assert.deepEqual([w.asked.length, w.deleted()], [2, [1]]);
    w = world({ requests: 4, answer: boom() });
    for (let i = 1; i <= 6; i++) await w.go(msg(i, ANN, `SPAM ${i}`));
    assert.equal(w.asked.length, 3);
  });

  it("model down or answering nonsense: nothing is deleted, the next batch works", async () => {
    for (const bad of [boom(), () => "I refuse", () => ""]) {
      const w = world({ answer: bad });
      await w.go(msg(1, ANN, "SPAM a"));
      assert.deepEqual([w.asked.length, w.deleted()], [1, []]);
      w.answer = flagSpam;
      await w.go(msg(2, ANN, "SPAM b"));
      assert.deepEqual(w.deleted(), [2]);
    }
  });
});

describe("config", () => {
  const env = { TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ROOMS: `privroom_a=${CHAT}` };
  it("only 1 turns it on, only with the key; anything else is off, with a warning when it looks like a try", () => {
    for (const [extra, warnings] of [[{}, 0], [{ OPENROUTER_API_KEY: KEY }, 0], [{ TELEGRAM_MODERATION: "0", OPENROUTER_API_KEY: KEY }, 0], [{ TELEGRAM_MODERATION: "true", OPENROUTER_API_KEY: KEY }, 1], [{ TELEGRAM_MODERATION: "1" }, 1]]) {
      const cfg = loadTelegramConfig({ ...env, ...extra });
      assert.equal("moderation" in cfg, false);
      assert.equal(cfg.warnings.length, warnings);
    }
  });
  it("defaults, own limit, and the key is never printed", () => {
    const on = { ...env, TELEGRAM_MODERATION: "1", OPENROUTER_API_KEY: KEY };
    const cfg = loadTelegramConfig(on);
    assert.deepEqual({ ...cfg.moderation }, { chats: [CHAT], requests: 10, model: "openrouter/free" });
    assert.equal(cfg.moderation.key, KEY);
    assert.ok(!(inspect(cfg, { depth: 9 }) + JSON.stringify(cfg)).includes(KEY));
    assert.equal(loadTelegramConfig({ ...on, TELEGRAM_MOD_DAILY_REQUESTS: "25", MOD_MODEL: "m" }).moderation.requests, 25);
    assert.throws(() => loadTelegramConfig({ ...on, TELEGRAM_MOD_DAILY_REQUESTS: "x" }), (e) => /TELEGRAM_MOD_DAILY_REQUESTS/.test(e.message) && !e.message.includes(KEY));
  });
});

describe("full bridge run", { timeout: 120_000 }, () => {
  const RID = "privroom_mod";
  const hang = () => new Promise(() => {});
  const newKey = async () => {
    const sk = crypto.getRandomValues(new Uint8Array(32));
    return { sk, pk: Buffer.from(await ed.getPublicKeyAsync(sk)).toString("hex") };
  };

  /** A bridged group with the real client over a fake `fetch`; `perMin` = lines relayed to Radica before the rest stays queued. */
  async function bridged({ on = true, perMin = 60, model = async (c) => flagSpam(c), api = {} } = {}) {
    const w = { tg: [], models: [], updates: [], disk: null, shift: 0 };
    const owner = await newKey();
    const { sk } = await newKey();
    const me = publicKeyOf(sk);
    const roomKey = crypto.getRandomValues(new Uint8Array(32));
    const log = [];
    const add = (author, body, ts) => log.push({ author, id: `e${log.length}`, ts, body: JSON.stringify(body) });
    add(owner.pk, { type: "private_room", room: { id: RID, creator: owner.pk, members: [owner.pk], encrypted_keys: {} } }, 1);
    add(owner.pk, { type: "room_bridge", roomId: RID, on: true, target: me, encrypted_key: await encryptRoomKeyForPeer(owner.sk, me, roomKey), inviter_enc_pub: owner.pk }, 2);
    const config = loadTelegramConfig({ TELEGRAM_BOT_TOKEN: TOKEN, TELEGRAM_ROOMS: `${RID}=${CHAT}`, OPENROUTER_API_KEY: KEY, ...(on && { TELEGRAM_MODERATION: "1" }), RADICA_MAX_PER_MIN: String(perMin) });
    const json = (body) => ({ ok: true, status: 200, json: async () => body });
    const fetch = async (url, init) => {
      const p = JSON.parse(init.body);
      if (url.startsWith("https://openrouter.ai/")) {
        w.models.push({ ...p, auth: init.headers.authorization });
        return json({ choices: [{ message: { content: await model(p.messages[1].content) } }] });
      }
      const method = url.split("/").at(-1);
      w.tg.push({ method, ...p });
      if (method === "getUpdates") return json({ ok: true, result: p.offset < 0 ? [] : w.updates.filter((u) => u.update_id >= p.offset) });
      if (!["getChat"].includes(method)) allMethods.add(method);
      return json({ ok: true, result: method === "getChat" ? { id: Number(CHAT) } : api[method] ? await api[method](p) : botApi(method) });
    };
    const logs = {
      getEntries: async () => Object.fromEntries(log.map((e) => [`${e.author}:${e.id}`, e])),
      append: async (_a, _n, e) => { log.push(e); },
      getFeed: async () => "",
    };
    w.start = async () => {
      const print = (...a) => { allLogs.push(a.join(" ")); };
      const client = createTelegramClient({ token: config.botToken, moderation: config.moderation, fetch, log: print });
      const state = R.normalizeState(w.disk && JSON.parse(w.disk));
      client.attach?.(state); // as run() does
      w.client = client;
      w.bridge = createBridge({ config, sk, matrix: client, logs, net: TELEGRAM_NET, state, save: async (s) => { w.disk = JSON.stringify(s); }, log: print, now: () => Date.now() + w.shift });
      await w.bridge.startup({});
    };
    w.tick = async () => { await w.bridge.tick({}); await flush(); };
    w.say = async (...updates) => { w.updates.push(...updates); await w.tick(); };
    const mine = (type) => log.filter((e) => e.author === me).map((e) => JSON.parse(e.body)).filter((b) => b.type === type);
    /** Every line ever posted, `gone` when a chat_delete took it back. */
    w.lines = async () => {
      const dels = mine("chat_delete").map((b) => b.messageId);
      return Promise.all(mine("chat").slice(1).map(async ({ message: m }) => ({ text: (await decryptWithSymmetricKey(roomKey, m.text)).replace(/^\[Telegram\] \w+: /, ""), gone: dels.filter((d) => d === m.id).length })));
    };
    w.deleted = () => w.tg.filter((c) => c.method === "deleteMessage").map((c) => c.message_id);
    await w.start();
    await w.tick();
    await w.tick();
    await new Promise((r) => setTimeout(r, 3));
    return w;
  }
  const talk = (from, n) => many(n, (i) => msg(from + i, BOB + i, `hello ${from + i}`));

  it("already relayed: deleted on Telegram, one chat_delete in Radica, everything else stays", async () => {
    const w = await bridged();
    await w.say(msg(1, ANN, "SPAM offer"), ...talk(2, 9));
    assert.equal((await w.lines()).filter((l) => l.text === "SPAM offer").length, 1, "relayed at once");
    for (let i = 0; i < 3; i++) await w.tick();
    assert.deepEqual(w.deleted(), [1]);
    const lines = await w.lines();
    assert.equal(lines.length, 10);
    assert.deepEqual(lines.filter((l) => l.gone), [{ text: "SPAM offer", gone: 1 }]);
    assert.equal(w.models[0].auth, `Bearer ${KEY}`);
  });

  it("still queued: deleted on Telegram and never relayed", async () => {
    const w = await bridged({ perMin: 3 });
    await w.say(...talk(1, 9), msg(10, ANN, "SPAM offer"));
    assert.equal((await w.lines()).length, 3);
    assert.match(w.disk, /SPAM offer/, "waiting in the queue");
    await w.tick();
    assert.deepEqual(w.deleted(), [10]);
    assert.doesNotMatch(w.disk, /SPAM offer/);
    for (let i = 0; i < 6; i++) { w.shift += 60_000; await w.tick(); }
    const lines = await w.lines();
    assert.deepEqual([lines.length, lines.some((l) => /SPAM/.test(l.text) || l.gone)], [9, false]);
  });

  it("a relayed message edited into spam goes from both sides; the edit itself is never relayed", async () => {
    const w = await bridged();
    await w.say(...talk(1, 10));
    await w.say(edit(1, BOB, "SPAM edit"), ...talk(11, 9));
    for (let i = 0; i < 2; i++) await w.tick();
    assert.deepEqual(w.deleted(), [1]);
    const lines = await w.lines();
    assert.equal(lines.length, 19);
    assert.deepEqual(lines.filter((l) => l.gone || /SPAM/.test(l.text)), [{ text: "hello 1", gone: 1 }]);
  });

  it("what it remembers is saved by the loop: after a restart no second notice, no second warning", async () => {
    const w = await bridged();
    await w.say(msg(1, ANN, "SPAM a"), ...talk(2, 9));
    await w.tick();
    const mod = JSON.parse(w.disk).mod;
    assert.deepEqual([mod.announced, mod.warned, mod.used.requests], [[CHAT], [`${CHAT}:${ANN}`], 2]);
    await w.start();
    await w.say(msg(20, ANN, "SPAM b"), ...talk(21, 9));
    await w.tick();
    assert.deepEqual(w.deleted(), [1, 20]);
    assert.deepEqual(w.tg.filter((c) => c.method === "sendMessage").map((c) => c.text), [NOTICE, WARNING]);
  });

  it("a model, or a Bot API, that never answers does not hold up relaying", async () => {
    for (const stuck of [{ model: hang }, { api: { getChatAdministrators: hang } }]) {
      const w = await bridged(stuck);
      await w.say(msg(1, ANN, "SPAM a"), ...talk(2, 9));
      await w.say(...talk(11, 10));
      await w.say(...talk(21, 1));
      assert.equal((await w.lines()).length, 21);
      assert.ok(w.models.length <= 1, "one pass at a time");
      assert.deepEqual(w.deleted(), []);
    }
  });

  it("OpenRouter refusing the request does not stop the bridge either", async () => {
    const w = await bridged({ model: async () => { throw new Error("secret"); } });
    await w.say(msg(1, ANN, "SPAM a"), ...talk(2, 9));
    await w.say(...talk(11, 1));
    assert.equal((await w.lines()).length, 11);
  });

  it("off: same updates asked for, no other call, no model, same bridge.json", async () => {
    const w = await bridged({ on: false });
    await w.say(msg(1, ANN, "SPAM a"), ...talk(2, 9));
    for (let i = 0; i < 2; i++) await w.tick();
    assert.equal(w.client.attach, undefined);
    assert.deepEqual([...new Set(w.tg.map((c) => c.method))], ["getMe", "getUpdates", "getChat"]);
    for (const c of w.tg.filter((x) => x.method === "getUpdates")) assert.deepEqual(c.allowed_updates, ["message", "my_chat_member", "message_reaction"]);
    assert.equal(w.models.length, 0);
    assert.deepEqual(Object.keys(JSON.parse(w.disk)).sort(), ["badgeTs", "queue", "revoke", "rooms", "since"]);
    assert.deepEqual((await w.lines()).map((l) => l.gone), Array(10).fill(0));
  });

  it("on: asks for edits too, and keeps asking for the rest", async () => {
    const w = await bridged();
    assert.deepEqual(w.tg.find((c) => c.method === "getUpdates").allowed_updates, ["message", "my_chat_member", "message_reaction", "edited_message"]);
  });
});
