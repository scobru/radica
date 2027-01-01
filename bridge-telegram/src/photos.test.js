// Radica images as Telegram photos (TASK-169): find, open, sendPhoto, and the loop that sends them.
// Real pictures made with sharp, a fake `fetch`, a fake scanner, a fake log API and a fake clock.
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createCipheriv, randomBytes } from "node:crypto";
import { inspect } from "node:util";
import { createImages } from "./images.js";
import { createTelegramClient, TELEGRAM_NET } from "./telegram.js";
import { createBridge, publicKeyOf } from "../../bridge-matrix/src/main.js";
import * as R from "../../bridge-matrix/src/relay.js";
import { blake3Hex, MAX_IMAGE_BYTES } from "../../attester/src/imageScan.js";
import { encryptRoomKeyForPeer, encryptWithSymmetricKey, decryptWithSymmetricKey } from "../../attester/src/roomCrypto.js";

const sharp = createRequire(new URL("../../attester/src/imageScan.js", import.meta.url))("sharp");
const TOKEN = "123456:AAsecret_do-not-log";
const CHAT = "-1001";
const CHAT2 = "-1002";
const PLACEHOLDER = "[media, open in Radica]";

const flat = (opts = {}) => sharp({ create: { width: 40, height: 30, channels: 3, background: "#3a7", ...opts } });
const jpeg = await flat().jpeg().toBuffer();
const png = await flat().png().toBuffer();
const gif = await flat().gif().toBuffer();
const clearWebp = await flat({ channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }).webp({ lossless: true }).toBuffer();
const frames = Buffer.from(Array.from({ length: 20 * 40 * 3 }, (_, i) => (i * 37) % 256));
const movingWebp = await sharp(frames, { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } }).webp().toBuffer();
const movingPng = Buffer.concat([png.subarray(0, 33), Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.alloc(12), png.subarray(33)]);

/** `{sealed, hash, key, tag}` of any bytes, whatever they are; the MIME is what a sender claims. */
function sealed(bytes, mime = "image/webp") {
  const key = randomBytes(32), iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  const out = Buffer.concat([iv, c.update(bytes), c.final(), c.getAuthTag()]);
  const hash = blake3Hex(out);
  return { sealed: out, hash, key: key.toString("hex"), tag: `[radica-cm1:img:${mime}:${hash}:${key.toString("hex")}:40x30]` };
}

describe("find", () => {
  const { find } = createImages({});
  const H = "ab".repeat(32), K = "cd".repeat(32);
  const tag = (kind = "img", h = H, k = K) => `[radica-cm1:${kind}:image/webp:${h}:${k}:9x9]`;

  it("the first image tag of a text, its hash in lower case; other or malformed tags are not images", () => {
    assert.deepEqual(find(`look\n${tag()}`), { hash: H, key: K, rest: "look\n " });
    assert.equal(find(tag().toUpperCase()).hash, H);
    for (const text of ["", "hello", "[radica-cm1:img:x]", tag("voice"), tag("file"), tag("img", H.slice(1)), tag("img", `${H}a`), tag("img", H, "zz".repeat(32))]) assert.equal(find(text), null, text);
    const second = tag("img", "ef".repeat(32));
    assert.deepEqual(find(`${tag("file")}${tag()}${second}`), { hash: H, key: K, rest: `${tag("file")} ${second}` });
  });

  it("cutting the tag never joins the text around it", () => {
    assert.equal(find(`radica-${tag()}link abc`).rest, "radica- link abc");
  });
});

describe("open", () => {
  /** Open `item` with fakes: `out` = the answer, `scanned` = what the scanner was given. */
  async function open(item, { scan = async () => 0, get = async () => item.sealed, ...opts } = {}) {
    const scanned = [], asked = [], logs = [];
    const images = createImages({ loadScan: async () => async (b) => { scanned.push(Buffer.from(b)); return scan(b); }, log: (...a) => logs.push(a.join(" ")), ...opts });
    const out = await images.open(item, (h) => { asked.push(h); return get(h); });
    assert.ok(!logs.join().includes(item.key), "the key is never logged");
    return { out, scanned, asked };
  }

  it("what `make` sealed opens to the same JPEG, which is what was scanned", async () => {
    let put;
    const images = createImages({ fetchFile: async () => jpeg, loadScan: async () => async () => 0 });
    const tag = await images.make({ id: "f", uid: "u", w: 40, h: 30 }, async (b) => blake3Hex((put = b)));
    const { out, scanned, asked } = await open({ ...images.find(tag), sealed: Uint8Array.from(put) });
    assert.deepEqual([out, scanned], [jpeg, [jpeg]]);
    assert.deepEqual(asked, [blake3Hex(put)]);
  });

  it("a transparent WebP and a PNG become a JPEG of the same size, white behind: scanned and returned alike", async () => {
    for (const [bytes, white] of [[clearWebp, true], [png, false]]) {
      const { out, scanned } = await open(sealed(bytes));
      assert.deepEqual(scanned, [out]);
      const { format, width, height } = await sharp(out).metadata();
      assert.deepEqual([format, width, height], ["jpeg", 40, 30]);
      if (white) assert.ok((await sharp(out).raw().toBuffer()).every((v) => v > 250), "transparent is white");
    }
  });

  it("refused without a scan: failed conversion, wrong hash or key, over the cap, too short, moving, GIF, junk", async () => {
    const good = sealed(jpeg);
    const other = sealed(jpeg);
    const atCap = sealed(Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES - 28 - jpeg.length)]));
    const over = sealed(Buffer.concat([jpeg, Buffer.alloc(MAX_IMAGE_BYTES - 27 - jpeg.length)]));
    const short = Buffer.alloc(28);
    assert.notEqual((await open(atCap)).out, "", "768 KB sealed is allowed");
    for (const [name, item, opts] of [
      ["conversion", sealed(png), { toJpeg: async () => { throw new Error("no"); } }],
      ["broken webp", sealed(clearWebp.subarray(0, 24))],
      ["hash", { ...good, sealed: other.sealed }], ["key", { ...good, key: other.key }], ["over the cap", over],
      ["short", { ...good, hash: blake3Hex(short), sealed: short }],
      ["gif", sealed(gif, "image/jpeg")], ["moving webp", sealed(movingWebp)], ["apng", sealed(movingPng, "image/png")], ["junk", sealed(Buffer.from("<svg/>"), "image/jpeg")],
    ]) {
      const { out, scanned } = await open(item, opts);
      assert.deepEqual([out, scanned.length], ["", 0], name);
    }
  });

  it("only a score from 0 to under 0.8 passes; a scanner error throws; no scanner refuses without a download", async () => {
    for (const [score, ok] of [[0, true], [0.79, true], [0.8, false], [-1, false], [NaN, false]]) {
      assert.equal((await open(sealed(jpeg), { scan: async () => score })).out !== "", ok, String(score));
    }
    await assert.rejects(open(sealed(jpeg), { scan: async () => { throw new Error("boom"); } }), /boom/);
    const none = await open(sealed(jpeg), { loadScan: async () => null });
    assert.deepEqual([none.out, none.asked], ["", []]);
  });

  it("not on the node yet, a get that throws or takes 10 s: null", async () => {
    for (const get of [async () => null, async () => { throw new Error("away"); }]) assert.equal((await open(sealed(jpeg), { get })).out, null);
    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const late = open(sealed(jpeg), { get: () => new Promise(() => {}) });
      await new Promise((r) => setImmediate(r));
      mock.timers.tick(10_000);
      assert.equal((await late).out, null);
    } finally {
      mock.timers.reset();
    }
  });
});

const ok = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
const fail = (status, description, parameters) => ({ ok: false, status, json: async () => ({ ok: false, description, parameters }) });
const bytesOf = async (form) => Buffer.from(await form.get("photo").arrayBuffer());

describe("sendPhoto", () => {
  function client(reply) {
    const calls = [], out = [], slept = [];
    const c = createTelegramClient({ token: TOKEN, fetch: async (url, init) => { calls.push([url, init]); return reply(url); }, sleep: async (ms) => { slept.push(ms); }, log: (...a) => out.push(a.join(" ")) });
    return { c, calls, out, slept };
  }

  it("one multipart request with the chat, the plain caption and the exact bytes", async () => {
    const { c, calls } = client(() => ok({ message_id: 7 }));
    assert.equal(await c.sendPhoto(CHAT, jpeg, "Ann: a *b*"), `${CHAT}:7`);
    assert.equal(calls.length, 1);
    const [url, { body, headers }] = calls[0];
    assert.ok(url.endsWith("/sendPhoto") && !headers, "fetch writes the multipart header");
    assert.deepEqual([...body.keys()].sort(), ["caption", "chat_id", "photo"]);
    assert.deepEqual([body.get("chat_id"), body.get("caption"), body.get("photo").type], [CHAT, "Ann: a *b*", "image/jpeg"]);
    assert.deepEqual(await bytesOf(body), jpeg);
  });

  it("a 429 waits; no error or log carries the token", async () => {
    for (const [reply, status, waits] of [
      [(url) => { throw new TypeError(`fetch failed ${url}`, { cause: new Error(url) }); }, 0, []],
      [(url) => fail(400, `bad ${url}`), 400, []],
      [() => fail(429, `slow ${TOKEN}`, { retry_after: 3 }), 429, [3000]],
    ]) {
      const { c, out, slept } = client(reply);
      await assert.rejects(c.sendPhoto(CHAT, jpeg, "x"), (e) => e.status === status && !(inspect(e, { depth: 9, showHidden: true }) + e.stack).includes(TOKEN));
      assert.deepEqual(slept, waits);
      assert.ok(!out.join().includes(TOKEN));
    }
  });
});

describe("the loop with Radica images", () => {
  const RID = "privroom_out";
  const RID2 = "privroom_two";
  const NAME = "eeeeeeee"; // no profile: the first 8 hex of the key
  const newKey = () => crypto.getRandomValues(new Uint8Array(32));

  /** Two bridged groups. `w.out` = what Telegram accepted; `w.fail` = answers of the next `sendPhoto` / `sendMessage`. */
  async function world({ withImages = true } = {}) {
    const sk = newKey(), ownerSk = newKey(), otherBridge = publicKeyOf(newKey());
    const me = publicKeyOf(sk), owner = publicKeyOf(ownerSk), member = "e".repeat(64);
    const entries = { [RID]: [], [RID2]: [] };
    const w = {
      t: Date.now(), me, otherBridge, key: newKey(), media: new Map(), gets: 0, scans: 0, asks: [], out: [], updates: [], msgs: [], disk: null,
      fail: { sendPhoto: [], sendMessage: [] }, get: async (h) => w.media.get(h) ?? null, scan: async () => 0, loadScan: async () => async (b) => { w.scans++; return w.scan(b); },
    };
    const add = (body, author = owner, room = RID) => entries[room].push({ author, id: `e${entries[room].length}`, ts: entries[room].length + 1, body: JSON.stringify(body) });
    for (const room of [RID, RID2]) {
      add({ type: "private_room", room: { id: room, creator: owner, members: [owner, member], encrypted_keys: {} } }, owner, room);
      for (const target of [me, otherBridge]) add({ type: "room_bridge", roomId: room, on: true, target, encrypted_key: await encryptRoomKeyForPeer(ownerSk, target, w.key), inviter_enc_pub: owner }, owner, room);
    }
    const logs = {
      getEntries: async (_a, name) => Object.fromEntries(entries[name.slice("room/".length)].map((e) => [`${e.author}:${e.id}`, e])),
      getFeed: async () => "",
      getMedia: async (_a, h) => { w.gets++; return w.get(h); },
      append: async (_a, name, e) => { entries[name.slice("room/".length)].push(e); },
    };
    const say = (...a) => w.msgs.push(a.join(" "));
    const client = createTelegramClient({
      token: TOKEN, log: say, sleep: async () => {},
      fetch: async (url, { body }) => {
        const method = url.split("/").at(-1);
        if (method === "getMe") return ok({ id: 1 });
        if (method === "getChat") return ok({ id: Number(JSON.parse(body).chat_id) });
        if (method === "getUpdates") return ok(w.updates.splice(0));
        w.asks.push(method);
        const failure = w.fail[method].shift()?.(url);
        if (failure) return failure;
        if (method === "sendPhoto") w.out.push({ chat: body.get("chat_id"), caption: body.get("caption"), bytes: await bytesOf(body) });
        else { const p = JSON.parse(body); w.out.push({ chat: p.chat_id, text: p.text }); }
        return ok({ message_id: w.out.length });
      },
    });
    w.restart = async () => {
      const bridge = createBridge({
        config: { app: "/app/", rooms: { [RID]: CHAT, [RID2]: CHAT2 }, pollMs: 1, matrixMaxPerMin: 99, radicaMaxPerMin: 99 },
        sk, matrix: client, logs, net: TELEGRAM_NET, now: () => w.t, log: say,
        state: R.normalizeState(w.disk && JSON.parse(w.disk)), save: async (s) => { w.disk = JSON.stringify(s); },
        images: withImages ? createImages({ loadScan: () => w.loadScan(), log: say }) : undefined,
      });
      await bridge.startup({});
      w.tick = () => bridge.tick({});
    };
    /** A member's message in Radica; returns its id. */
    w.say = async (text, { room = RID, sender = member } = {}) => {
      const id = `m${++w.t}`;
      add({ type: "chat", message: { id, room_id: room, sender, text: await encryptWithSymmetricKey(w.key, text), timestamp: w.t } }, sender, room);
      return id;
    };
    /** A sealed image, on the node unless `there` is false. */
    w.image = (there = true, bytes = jpeg) => {
      const item = sealed(bytes);
      item.arrive = () => w.media.set(item.hash, item.sealed);
      if (there) item.arrive();
      return item;
    };
    w.remove = (messageId, room = RID) => add({ type: "chat_delete", roomId: room, messageId }, member, room);
    w.kick = async () => {
      w.key = newKey();
      add({ type: "room_kick", roomId: RID, target: member, encrypted_keys: { [me]: await encryptRoomKeyForPeer(ownerSk, me, w.key) } });
    };
    w.inbound = async (key) => Promise.all(entries[RID].filter((e) => e.author === me).map((e) => JSON.parse(e.body)).filter((b) => b.type === "chat").slice(1).map((b) => decryptWithSymmetricKey(key, b.message.text)));
    w.saved = () => JSON.parse(w.disk);
    /** What Telegram shows: a caption with 📷, or a text. */
    w.shown = (chat = CHAT) => w.out.filter((o) => o.chat === chat).map((o) => (o.bytes ? `📷${o.caption}` : o.text));
    await w.restart();
    await w.tick();
    return w;
  }

  it("with and without a caption, in order, one request each; the exact bytes; other attachments are the placeholder", async () => {
    const w = await world();
    const [a, b] = [w.image(), w.image()];
    await w.say(a.tag);
    await w.say("between");
    await w.say(`look\n${b.tag}`);
    await w.say(`two ${a.tag}${b.tag}`);
    await w.tick();
    await w.tick();
    assert.deepEqual(w.shown(), [`📷${NAME}`, `${NAME}: between`, `📷${NAME}: look`, `📷${NAME}: two  ${PLACEHOLDER}`]);
    assert.ok(w.out.filter((o) => o.bytes).every((o) => o.bytes.equals(jpeg)));
    assert.equal(w.asks.length, 4);
    assert.equal(w.saved().imageRuns ?? null, null);
    const all = w.msgs.join("\n");
    for (const secret of [TOKEN, a.key, b.key, "look"]) assert.ok(!all.includes(secret));
  });

  it("a caption of 1024 is a photo, of 1025 today's text line", async () => {
    const w = await world();
    const fits = "x".repeat(1024 - NAME.length - 2);
    for (const text of [fits, `${fits}x`]) await w.say(`${text}\n${w.image().tag}`);
    await w.tick();
    assert.deepEqual(w.shown(), [`📷${NAME}: ${fits}`, `${NAME}: ${fits}x\n${PLACEHOLDER}`]);
  });

  it("an explicit image, a scanner that throws, or no `images` at all (IMAGE_SCAN=0): the text line", async () => {
    for (const [set, opts] of [[(w) => { w.scan = async () => 0.8; }], [(w) => { w.scan = async () => { throw new Error("boom"); }; }], [() => {}, { withImages: false }]]) {
      const w = await world(opts);
      set(w);
      await w.say(`hi\n${w.image().tag}`);
      await w.tick();
      assert.deepEqual([w.shown(), w.asks], [[`${NAME}: hi\n${PLACEHOLDER}`], ["sendMessage"]]);
      if (opts) assert.equal(w.gets, 0);
    }
  });

  it("never sent as a photo: another bridge's line, a link line, the bridge's own picture; a split link command is not joined", async () => {
    const w = await world();
    const { tag } = w.image();
    await w.say(`[Matrix] Bob: pic\n${tag}`, { sender: w.otherBridge });
    await w.say(`radica-link abc\n${tag}`);
    await w.say(`[Telegram] Bob: ${tag}`, { sender: w.me });
    await w.say(`radica-${tag}link abc`);
    w.updates.push({ update_id: 5, message: { message_id: 5, date: Math.ceil(w.t / 1000) + 1, chat: { id: Number(CHAT) }, from: { id: 1 }, photo: [{ file_id: "f", file_unique_id: "u", width: 9, height: 9 }] } });
    await w.tick();
    assert.deepEqual(w.shown(), [`Bob (Matrix): pic\n${PLACEHOLDER}`, `📷${NAME}: radica- link abc`]);
    assert.deepEqual((await w.inbound(w.key)).filter((l) => !l.endsWith(tag)), [], "the bot's own photo does not come back");
  });

  it("an image that arrives before 60 s is a photo; the text after it waits, another group does not", async () => {
    const w = await world();
    const late = w.image(false);
    await w.say(late.tag);
    await w.say("after");
    await w.say("elsewhere", { room: RID2 });
    await w.tick();
    w.t += 59_000;
    await w.tick();
    assert.deepEqual([w.shown(), w.shown(CHAT2)], [[], [`${NAME}: elsewhere`]]);
    late.arrive();
    await w.tick();
    assert.deepEqual(w.shown(), [`📷${NAME}`, `${NAME}: after`]);
  });

  it("images that never arrive hold a group 60 s in all, and again only after 10 minutes", async () => {
    const w = await world();
    for (let i = 0; i < 3; i++) await w.say(`${i} ${w.image(false).tag}`);
    await w.tick();
    assert.deepEqual(w.shown(), []);
    w.t += 60_000;
    await w.tick();
    const lines = [0, 1, 2].map((i) => `${NAME}: ${i} ${PLACEHOLDER}`);
    assert.deepEqual(w.shown(), lines);
    w.t += 5 * 60_000;
    await w.say(w.image(false).tag);
    await w.tick();
    assert.equal(w.out.length, 4, "no second wait inside the 10 minutes");
    w.t += 5 * 60_000;
    await w.say(w.image(false).tag);
    await w.tick();
    assert.equal(w.out.length, 4, "a new wait");
    w.t += 60_000;
    await w.tick();
    assert.equal(w.out.length, 5);
  });

  it("400 and 413: the text line at once; if that fails too, only the text is tried again", async () => {
    for (const status of [400, 413]) {
      const w = await world();
      w.fail.sendPhoto.push(() => fail(status, "PHOTO_INVALID_DIMENSIONS"));
      if (status === 413) w.fail.sendMessage.push(() => fail(500, "oops"));
      await w.say(`hi ${w.image().tag}`);
      await w.tick();
      if (status === 413) await w.tick();
      assert.deepEqual(w.shown(), [`${NAME}: hi ${PLACEHOLDER}`]);
      assert.deepEqual(w.asks, ["sendPhoto", ...Array(status === 413 ? 2 : 1).fill("sendMessage")]);
      assert.deepEqual([w.gets, w.scans], [1, 1]);
    }
  });

  it("429 does not count, 3 other failures give the text line; one download and one scan in all", async () => {
    const down = (url) => { throw new TypeError(`fetch failed ${url}`); };
    const slow = () => fail(429, "slow", { retry_after: 1 });
    for (const [failures, last] of [[[slow, slow, slow, slow, down, down], "photo"], [[down, slow, () => fail(502, ""), down], "text"]]) {
      const w = await world();
      w.fail.sendPhoto.push(...failures);
      await w.say(`hi ${w.image().tag}`);
      await w.say("after");
      for (let i = 0; i < failures.length; i++) { await w.tick(); assert.equal(w.out.length, 0, `tick ${i + 1}: nothing went out, order kept`); }
      await w.tick();
      assert.deepEqual(w.shown(), [last === "photo" ? `📷${NAME}: hi` : `${NAME}: hi ${PLACEHOLDER}`, `${NAME}: after`]);
      assert.deepEqual([w.gets, w.scans], [1, 1]);
      await w.tick();
      assert.equal(w.out.length, 2, "one accepted request per message");
      assert.ok(!w.msgs.join().includes(TOKEN));
    }
  });

  it("a slow scan: the answer is used next tick, and a message deleted meanwhile is not sent", async () => {
    for (const deleted of [false, true]) {
      const w = await world();
      const id = await w.say(w.image().tag);
      w.scan = async () => { w.t += 11_000; if (deleted) w.remove(id); return 0; };
      await w.tick();
      assert.equal(w.asks.length, 0, "the room is read again first");
      await w.tick();
      assert.deepEqual([w.shown(), w.scans], [deleted ? [] : [`📷${NAME}`], 1]);
    }
  });

  it("a message deleted while another one's image is slow is not sent", async () => {
    const w = await world();
    await w.say(w.image().tag);
    const same = await w.say("deleted during the upload");
    const other = await w.say("deleted during the scan", { room: RID2 });
    w.scan = async () => { w.t += 9000; w.remove(other, RID2); return 0; };
    w.fail.sendPhoto.push(() => { w.t += 25_000; w.remove(same); }); // slow, but accepted
    await w.tick();
    await w.tick();
    assert.deepEqual([w.shown(), w.shown(CHAT2)], [[`📷${NAME}`], []]);
  });

  it("a member removed during a slow scan cannot read what Telegram says next", async () => {
    const w = await world();
    const oldKey = w.key;
    await w.say(w.image().tag);
    w.scan = async () => { w.t += 11_000; await w.kick(); return 0; };
    w.updates.push({ update_id: 9, message: { message_id: 9, date: Math.ceil(w.t / 1000) + 1, chat: { id: Number(CHAT) }, from: { id: 7, first_name: "Bob" }, text: "secret" } });
    await w.tick();
    assert.deepEqual(await w.inbound(w.key), ["[Telegram] Bob: secret"]);
    assert.ok((await w.inbound(oldKey)).every((l) => typeof l !== "string"));
  });

  it("a process that dies on an image: 3 restarts, then text for a day, then photos again", async () => {
    const w = await world();
    const works = w.loadScan;
    await w.say(`hi ${w.image().tag}`);
    for (let i = 1; i <= 3; i++) {
      let reached;
      const dying = new Promise((r) => { reached = r; });
      w.loadScan = () => { reached(); return new Promise(() => {}); }; // the tick never comes back: a dead process
      w.tick();
      await dying;
      assert.equal(w.saved().imageRuns.n, i, "on disk before the attempt");
      await w.restart();
    }
    w.loadScan = works;
    await w.tick();
    assert.deepEqual([w.shown(), w.gets], [[`${NAME}: hi ${PLACEHOLDER}`], 0]);
    w.t += 25 * 3600_000;
    await w.say(w.image().tag);
    await w.tick();
    assert.equal(w.shown().at(-1), `📷${NAME}`);
  });
});
