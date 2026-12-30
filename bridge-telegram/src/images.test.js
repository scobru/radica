// Telegram stickers and photos as Radica images (TASK-168): the image check, the download, and the loop that settles them.
// Real pictures made with sharp, a fake `fetch`, a fake scanner, a fake log API and a fake clock.
import { describe, it, mock } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { inspect } from "node:util";
import { createImages, MAX_IMAGE } from "./images.js";
import { createTelegramClient, loadTelegramConfig, updatesToRooms, TelegramError, TELEGRAM_NET } from "./telegram.js";
import { createBridge, publicKeyOf } from "../../bridge-matrix/src/main.js";
import * as R from "../../bridge-matrix/src/relay.js";
import { radicaToMatrix } from "../../shared/bridge.js";
import { encryptRoomKeyForPeer, decryptWithSymmetricKey } from "../../attester/src/roomCrypto.js";
import * as ed from "../../attester/node_modules/@noble/ed25519/index.js";

const sharp = createRequire(new URL("../../attester/src/imageScan.js", import.meta.url))("sharp");
const TOKEN = "123456:AAsecret_do-not-log";
const CHAT = "-1001";
const HASH = "ab".repeat(32);

const plain = () => sharp({ create: { width: 40, height: 30, channels: 3, background: "#3a7" } });
const jpeg = await plain().jpeg().toBuffer();
const webp = await plain().webp().toBuffer();
const alphaWebp = await sharp({ create: { width: 9, height: 9, channels: 4, background: { r: 1, g: 1, b: 1, alpha: 0.5 } } }).webp({ lossless: true }).toBuffer();
const png = await plain().png().toBuffer();
const gif = await plain().gif().toBuffer();
const frames = Buffer.from(Array.from({ length: 20 * 40 * 3 }, (_, i) => (i * 37) % 256));
const movingWebp = await sharp(frames, { raw: { width: 20, height: 40, channels: 3, pageHeight: 20 } }).webp().toBuffer();
const movingPng = Buffer.concat([png.subarray(0, 33), Buffer.from([0, 0, 0, 8]), Buffer.from("acTL"), Buffer.alloc(12), png.subarray(33)]);

const PICTURE = { id: "file", uid: "u1", fallback: "(sticker)", w: 40, h: 30 };

describe("images.js", () => {
  /** `createImages` over fakes, counting downloads, scans and uploads. */
  function make({ bytes = jpeg, scan = async () => 0, loadScan = async () => scan } = {}) {
    const n = { fetched: 0, sealed: [], logs: [] };
    const images = createImages({
      fetchFile: async (_id, max) => { n.fetched++; assert.equal(max, MAX_IMAGE); return bytes; },
      loadScan,
      log: (...a) => n.logs.push(a.join(" ")),
    });
    return { images, n, run: (image = PICTURE) => images.make(image, async (b) => { n.sealed.push(b); return HASH; }) };
  }

  it("only a score from 0 to under 0.8 is published; -1, NaN and nothing are refused", async () => {
    for (const [score, shown] of [[0, true], [0.79, true], [0.8, false], [1, false], [-1, false], [NaN, false], [undefined, false]]) {
      const { run, n } = make({ scan: async () => score });
      assert.equal((await run()) !== "", shown, String(score));
      assert.equal(n.sealed.length, shown ? 1 : 0, String(score));
    }
  });

  it("still JPEG, WebP and PNG pass; animated ones, a GIF, junk and a file over the cap are never scanned nor published", async () => {
    assert.ok(movingWebp.includes("ANMF"), "the fixture is animated");
    for (const [name, bytes, mime] of [
      ["jpeg", jpeg, "image/jpeg"], ["webp", webp, "image/webp"], ["alpha webp", alphaWebp, "image/webp"], ["png", png, "image/png"],
      ["animated webp", movingWebp, ""], ["apng", movingPng, ""], ["gif", gif, ""], ["junk", Buffer.from("<svg/>"), ""], ["empty", Buffer.alloc(0), ""], ["over the cap", null, ""],
    ]) {
      let scans = 0;
      const { run, n } = make({ bytes, scan: async () => { scans++; return 0; } });
      const tag = await run();
      if (mime) assert.match(tag, new RegExp(`^\\[radica-cm1:img:${mime}:${HASH}:[0-9a-f]{64}:40x30\\]$`), name);
      else assert.deepEqual([tag, scans, n.sealed.length], ["", 0, 0], name);
    }
  });

  it("scans the very bytes it downloaded, and seals each picture with its own key", async () => {
    const seen = [];
    const { run, n } = make({ scan: async (b) => { seen.push(Buffer.from(b)); return 0; } });
    const tags = [await run(), await run({ ...PICTURE, uid: "u2" })];
    assert.deepEqual(seen, [jpeg, jpeg]);
    assert.equal(n.sealed[0].length, jpeg.length + 28);
    assert.notEqual(tags[0], tags[1]);
    assert.ok(!n.sealed.some((s) => s.includes(jpeg.subarray(0, 16))), "nothing is published in clear");
  });

  it("an answer is remembered, a refusal too; at most 500, oldest out", async () => {
    for (const score of [0, 0.9]) {
      const { images, run } = make({ scan: async () => score });
      assert.equal(images.cached("u1"), undefined);
      assert.equal(await run(), images.cached("u1"));
      assert.equal(images.cached("u1") === "", score === 0.9);
    }
    const { images, run } = make();
    for (let i = 0; i <= 500; i++) await run({ ...PICTURE, uid: `u${i}` });
    assert.equal(images.cached("u0"), undefined);
    assert.ok(images.cached("u1") && images.cached("u500"));
  });

  it("no scanner: refused without a download, and not remembered as the picture's fault", async () => {
    const { images, run, n } = make({ loadScan: async () => null });
    assert.equal(await run(), "");
    assert.deepEqual([n.fetched, n.sealed.length, images.cached("u1")], [0, 0, undefined]);
  });

  it("a failed or long scan throws, so it is tried again: nothing published, nothing remembered", async () => {
    const broken = make({ scan: async () => { throw new Error("boom"); } });
    await assert.rejects(broken.run(), /boom/);
    assert.deepEqual([broken.n.sealed.length, broken.images.cached("u1")], [0, undefined]);

    mock.timers.enable({ apis: ["setTimeout"] });
    try {
      const stuck = make({ scan: () => new Promise(() => {}) });
      const result = assert.rejects(stuck.run(), /image scan timeout/);
      await new Promise((r) => setImmediate(r));
      mock.timers.tick(30_000);
      await result;
      assert.equal(stuck.n.sealed.length, 0);
    } finally {
      mock.timers.reset();
    }
  });
});

describe("Telegram stickers and photos -> events", () => {
  const size = (id, side, extra = {}) => ({ file_id: `f-${id}`, file_unique_id: id, width: side, height: side, ...extra });
  const event = (extra) => updatesToRooms([{ update_id: 1, message: { message_id: 1, date: 9, chat: { id: Number(CHAT) }, from: { id: 7, first_name: "Bob" }, ...extra } }]).join[CHAT]?.timeline.events[0];
  const picture = (extra) => TELEGRAM_NET.imageOf(event(extra));

  it("a still sticker is its file, a moving one its thumbnail, or its emoji alone", () => {
    const still = size("s", 512, { emoji: "😀" });
    const want = { id: "f-s", uid: "s", fallback: "😀 (sticker)", w: 512, h: 512 };
    assert.deepEqual(picture({ sticker: still }), want);
    for (const moving of ["is_animated", "is_video"]) {
      assert.deepEqual(picture({ sticker: { ...still, [moving]: true, thumbnail: size("t", 128) } }), { ...want, id: "f-t", uid: "t", w: 128, h: 128 });
      assert.deepEqual(picture({ sticker: { ...still, [moving]: true } }), { ...want, id: "", uid: "", w: 0, h: 0 });
    }
  });

  it("the emoji is cleaned and short; without one the line is (sticker)", () => {
    assert.equal(picture({ sticker: size("s", 9) }).fallback, "(sticker)");
    assert.equal(picture({ sticker: size("s", 9, { emoji: "a\u200b".repeat(40) }) }).fallback, `${"a".repeat(16)} (sticker)`);
  });

  it("a photo is its largest size that fits, whatever the order; none fits or none at all", () => {
    const sizes = [size("m", 320), size("xl", 2560, { file_size: MAX_IMAGE + 1 }), size("l", 800, { file_size: MAX_IMAGE }), size("s", 90)];
    assert.deepEqual(picture({ photo: sizes }), { id: "f-l", uid: "l", fallback: "sent a photo (not shown)", w: 800, h: 800 });
    assert.equal(picture({ photo: [sizes[1]] }).id, "");
    assert.equal(event({ photo: [] }), undefined);
    assert.equal(event({ video: size("v", 9), caption: "text" }), undefined, "other media stay out");
  });

  it("the caption is the body, and a picture without one is still relayed", () => {
    const photo = [size("p", 9)];
    const line = (extra) => TELEGRAM_NET.toRadica(event(extra), "1", "Bob");
    assert.equal(line({ photo, caption: "> look" }), "[Telegram] Bob: > look");
    assert.equal(line({ photo }), "[Telegram] Bob: ");
    assert.equal(TELEGRAM_NET.toRadica({ ...event({ photo }), sender: "1" }, "1", "Bot"), null, "the bot's own picture");
  });

  it("IMAGE_SCAN=0 turns pictures off, MEDIA_WASM moves the contract", () => {
    const load = (env) => loadTelegramConfig({ TELEGRAM_BOT_TOKEN: TOKEN, ...env });
    assert.deepEqual([load({}).imageScan, load({ IMAGE_SCAN: "1" }).imageScan, load({ IMAGE_SCAN: "0" }).imageScan], [true, true, false]);
    assert.match(load({}).mediaWasm, /ui\/src\/wasm\/media\.wasm$/);
    assert.equal(load({ MEDIA_WASM: "/m.wasm" }).mediaWasm, "/m.wasm");
  });
});

/** Telegram client whose `getFile` answers `path` and whose download is `file(url, init)`. */
const answer = (result) => ({ ok: true, status: 200, json: async () => ({ ok: true, result }) });
const downloader = (path, file) => createTelegramClient({ token: TOKEN, fetch: async (url, init) => (url.includes("/file/") ? file(url, init) : answer({ file_path: path })) });

describe("fetchFile", () => {
  it("gives the bytes up to the cap, null over it, and follows no redirect", async () => {
    let asked;
    const c = downloader("stickers/file_1.webp", async (url, init) => { asked = [url, init.redirect]; return new Response(jpeg); });
    assert.deepEqual(await c.fetchFile("id", jpeg.length), jpeg);
    assert.equal(await c.fetchFile("id", jpeg.length - 1), null);
    assert.deepEqual(asked, [`https://api.telegram.org/file/bot${TOKEN}/stickers/file_1.webp`, "error"]);
  });

  it("stops reading once over the cap", async () => {
    let pulled = 0;
    const long = new ReadableStream({ pull(ctl) { if (++pulled > 50) ctl.close(); else ctl.enqueue(new Uint8Array(1000)); } });
    assert.ok((await downloader("a", async () => new Response(long)).fetchFile("id", 5000)) === null);
    assert.ok(pulled < 20, String(pulled));
  });

  it("refuses an odd file_path, and no error carries the token or the URL", async () => {
    let wrong = 0;
    const never = async () => { wrong++; return new Response(jpeg); };
    const broken = new ReadableStream({ pull(ctl) { ctl.error(new TypeError(`terminated https://api.telegram.org/file/bot${TOKEN}/a`)); } });
    for (const [path, file] of [
      ["../a", never], ["a?b", never], ["a b", never], [undefined, never],
      ["a", async (url) => { throw new TypeError(`fetch failed ${url}`, { cause: new Error(url) }); }],
      ["a", async () => new Response("", { status: 404 })],
      ["a", async () => new Response(broken)],
    ]) {
      await assert.rejects(downloader(path, file).fetchFile("id", 9999), (e) => {
        const all = inspect(e, { depth: 9, showHidden: true }) + e.message + e.stack;
        return e instanceof TelegramError && !all.includes(TOKEN) && !all.includes("api.telegram.org");
      });
    }
    assert.equal(wrong, 0, "an odd path is never asked for");
  });
});

describe("the loop with pictures", () => {
  const RID = "privroom_img";
  const NAME = "[Telegram] Bob: ";
  const FALLBACK = `${NAME}😀 (sticker)`;
  const TAG = /\[radica-cm1:img:image\/jpeg:(?:ab){32}:[0-9a-f]{64}:512x512\]$/;
  const sticker = (uid, extra = {}) => ({ sticker: { file_id: `f-${uid}`, file_unique_id: uid, width: 512, height: 512, emoji: "😀", ...extra } });
  const newKey = () => crypto.getRandomValues(new Uint8Array(32));

  /** One bridged group. `w.file()` is the download; `w.restart()` is a new process over what was saved. */
  async function world({ scan = true } = {}) {
    const sk = newKey();
    const me = publicKeyOf(sk);
    const ownerSk = newKey();
    const owner = Buffer.from(await ed.getPublicKeyAsync(ownerSk)).toString("hex");
    const member = "e".repeat(64);
    const log = [];
    const add = (body, ts = log.length + 1) => log.push({ author: owner, id: `e${log.length}`, ts, body: JSON.stringify(body) });
    const w = { t: Date.now(), key: newKey(), log, updates: [], redact: [], downloads: 0, puts: 0, failAppend: 0, msgs: [], disk: null, file: async () => new Response(jpeg) };
    add({ type: "private_room", room: { id: RID, creator: owner, members: [owner, member], encrypted_keys: {} } });
    add({ type: "room_bridge", roomId: RID, on: true, target: me, encrypted_key: await encryptRoomKeyForPeer(ownerSk, me, w.key), inviter_enc_pub: owner });
    const say = (...a) => w.msgs.push(a.join(" "));
    const logs = {
      getEntries: async () => Object.fromEntries(log.map((e) => [`${e.author}:${e.id}`, e])),
      getFeed: async () => "",
      putMedia: async () => { w.puts++; return HASH; },
      append: async (_a, _n, e) => {
        if (JSON.parse(e.body).type === "chat" && w.failAppend > 0) { w.failAppend--; throw new Error("node away"); }
        log.push(e);
      },
    };
    const client = createTelegramClient({
      token: TOKEN,
      log: say,
      fetch: async (url) => {
        if (url.includes("/file/")) { w.downloads++; return w.file(url); }
        return answer({ getMe: { id: 1 }, getChat: { id: Number(CHAT) }, getFile: { file_path: "a.webp" } }[url.split("/").at(-1)] ?? w.updates.splice(0));
      },
    });
    const sync = async (opts) => {
      const res = await client.sync(opts);
      if (w.redact.length) {
        const room = ((res.rooms.join ??= {})[CHAT] ??= { timeline: { events: [] } });
        for (const id of w.redact.splice(0)) room.timeline.events.push({ type: "m.room.redaction", event_id: `${id}:removed`, redacts: id, origin_server_ts: w.t + 5000 });
      }
      return res;
    };
    w.restart = async () => {
      const bridge = createBridge({
        config: { app: "/app/", rooms: { [RID]: CHAT }, pollMs: 1, matrixMaxPerMin: 99, radicaMaxPerMin: 99 },
        sk, matrix: { ...client, sync }, logs, net: TELEGRAM_NET, now: () => w.t, log: say,
        state: R.normalizeState(w.disk && JSON.parse(w.disk)),
        save: async (s) => { w.disk = JSON.stringify(s); },
        images: scan ? createImages({ fetchFile: client.fetchFile, loadScan: async () => async () => 0, log: say }) : undefined,
      });
      await bridge.startup({});
      w.tick = () => bridge.tick({});
    };
    let id = 100;
    /** Queue messages for the next sync; returns the id of the last one's event. */
    w.send = (...list) => {
      for (const extra of list) w.updates.push({ update_id: ++id, message: { message_id: id, date: Math.ceil(w.t / 1000) + 1, chat: { id: Number(CHAT) }, from: { id: 7, first_name: "Bob" }, ...extra } });
      return `${CHAT}:${id}`;
    };
    w.bodies = (type) => log.filter((e) => e.author === me).map((e) => JSON.parse(e.body)).filter((b) => b.type === type);
    /** Plain text of every relayed line, without the announcement; null = not readable with `key`. */
    w.lines = async (key = w.key) => (await Promise.all(w.bodies("chat").map((b) => decryptWithSymmetricKey(key, b.message.text)))).slice(1);
    w.saved = () => JSON.parse(w.disk);
    /** The owner removes the member, which gives the group a new key. */
    w.kick = async () => {
      w.key = newKey();
      add({ type: "room_kick", roomId: RID, target: member, encrypted_keys: { [me]: await encryptRoomKeyForPeer(ownerSk, me, w.key) } }, Date.now());
    };
    await w.restart();
    await w.tick();
    await w.tick();
    assert.deepEqual(await w.lines(), [], "only the announcement so far");
    return w;
  }
  /** Whatever a test did, no log line may hold the token, a download URL or who wrote. */
  const clean = (w) => { for (const secret of [TOKEN, "api.telegram.org", "Bob"]) assert.ok(!w.msgs.join("\n").includes(secret), secret); };

  it("a sticker, a captioned photo and a picture with no file, in order; the same sticker is uploaded once", async () => {
    const w = await world();
    const photo = [{ file_id: "p", file_unique_id: "p", width: 512, height: 512 }];
    w.send(sticker("a"), { text: "between" }, { photo, caption: "look [radica-cm1:img:x]" }, sticker("a"), sticker("v", { is_video: true }), { photo: [] }, { photo, caption: "see radica-link abc" });
    await w.tick();
    const out = await w.lines();
    assert.equal(out.length, 5);
    assert.ok(out[0].startsWith(`${NAME}[radica-cm1:`) && TAG.test(out[0]), out[0]);
    assert.equal(out[1], `${NAME}between`);
    assert.ok(out[2].startsWith(`${NAME}look (radica-cm1:img:x]\n[radica-cm1:`) && TAG.test(out[2]), out[2]);
    assert.equal(out[3], out[0]);
    assert.equal(out[4], FALLBACK);
    assert.deepEqual([w.puts, w.downloads, w.saved().queue.length], [2, 2, 0]);
    assert.ok(!("imageRuns" in w.saved()) || w.saved().imageRuns === null, "no attempt left open");
    // the other bridge of the group never passes the key on
    const cross = R.crossRelay(out[0], "Matrix");
    assert.equal(radicaToMatrix({ id: "m", sender: "e".repeat(64), text: cross.text }, cross.name, RID).content.body, "Bob (Telegram): [media, open in Radica]");
    clean(w);
  });

  it("IMAGE_SCAN=0 (no `images`): the fallback line, nothing downloaded", async () => {
    const w = await world({ scan: false });
    w.send(sticker("a"), { photo: [{ file_id: "p", file_unique_id: "p", width: 9, height: 9 }], caption: "hi" });
    await w.tick();
    assert.deepEqual(await w.lines(), [FALLBACK, `${NAME}hi\nsent a photo (not shown)`]);
    assert.deepEqual([w.downloads, w.puts], [0, 0]);
  });

  it("a failing download is tried 3 times, one per tick, then the fallback; later text waits its turn and arrives", async () => {
    const w = await world();
    w.file = async (url) => { throw new TypeError(`fetch failed ${url}`); };
    w.send(sticker("b"), { text: "later" });
    for (let i = 1; i <= 3; i++) {
      await w.tick();
      assert.deepEqual([w.downloads, w.saved().queue[0].image.tries, (await w.lines()).length], [i, i, 0]);
    }
    await w.tick();
    assert.deepEqual(await w.lines(), [FALLBACK, `${NAME}later`]);
    assert.equal(w.downloads, 3);
    assert.equal(w.saved().imageRuns ?? null, null, "a failure is not a crash");
    assert.match(w.msgs.join("\n"), /image failed/);
    clean(w);
  });

  it("at most 10 new pictures a minute per group, then the fallback; a known one still shows", async () => {
    const w = await world();
    w.send(...Array.from({ length: 11 }, (_, i) => sticker(`r${i}`)), sticker("r0"));
    await w.tick();
    const shown = async () => (await w.lines()).map((l) => TAG.test(l));
    assert.deepEqual(await shown(), [...Array(10).fill(true), false, true]);
    w.t += 61_000;
    w.send(sticker("r10"));
    await w.tick();
    assert.equal((await shown()).at(-1), true, "the limit is a rate, not a verdict");
  });

  it("an append that fails after the upload does not upload again, even after a restart", async () => {
    const w = await world();
    w.failAppend = 1;
    w.send(sticker("c"));
    await w.tick();
    const [item] = w.saved().queue;
    assert.ok(TAG.test(item.text) && !("image" in item), "saved as plain text");
    await w.restart();
    await w.tick();
    assert.deepEqual([w.puts, w.downloads], [1, 1]);
    assert.deepEqual(await w.lines(), [item.text]);
  });

  it("over 10 s of pictures in a tick: the settled one goes out next tick with the key read then, uploaded once", async () => {
    const w = await world();
    const oldKey = w.key;
    w.file = async () => {
      w.file = async () => { w.t += 11_000; return new Response(jpeg); };
      w.t += 11_000;
      await w.kick(); // while the picture is being checked
      return new Response(jpeg);
    };
    w.send(sticker("s1"), { text: "after" }, sticker("s2"));
    await w.tick();
    assert.equal(w.bodies("chat").length, 1, "nothing is sent with a key that may be old");
    const queue = w.saved().queue;
    assert.ok(TAG.test(queue[0].text) && !queue[0].image, "settled and saved");
    assert.equal(queue.length, 3);

    await w.tick();
    assert.equal(w.puts, 2, "s1 once, and s2");
    const out = await w.lines();
    assert.equal(out[0], queue[0].text);
    assert.equal(out[1], `${NAME}after`);
    assert.equal(out.length, 2, "s2 was slow too: next tick");
    assert.ok((await w.lines(oldKey)).every((l) => typeof l !== "string"), "the removed member's key opens none of it");
    await w.tick();
    assert.equal((await w.lines()).length, 3);
    assert.deepEqual([w.puts, w.downloads, w.saved().queue.length], [2, 2, 0]);
  });

  it("a process that dies on a picture: 3 restarts, then a day of fallback lines, then one attempt", async () => {
    const w = await world();
    const die = async () => {
      const before = w.downloads;
      w.file = () => new Promise(() => {}); // the tick never comes back: a dead process
      w.tick();
      for (let i = 0; i < 1000 && w.downloads === before; i++) await new Promise((r) => setTimeout(r, 5));
      assert.equal(w.downloads, before + 1, "one attempt");
      await w.restart();
    };
    w.send(sticker("d"), sticker("e"));
    for (let i = 1; i <= 3; i++) {
      await die();
      assert.deepEqual([w.saved().imageRuns.n, w.saved().queue[0].image.tries], [i, i], "on disk before the attempt");
    }
    w.file = async () => new Response(jpeg); // would work now, but nothing may be tried
    await w.tick();
    assert.deepEqual(await w.lines(), [FALLBACK, FALLBACK], "d used its tries, e was never tried");
    assert.equal(w.downloads, 3);

    w.t += 24 * 3600_000 - 1000;
    w.send(sticker("f"), { text: "text goes on" });
    await w.tick();
    assert.deepEqual((await w.lines()).slice(2), [FALLBACK, `${NAME}text goes on`]);
    assert.equal(w.downloads, 3);

    w.t += 2000;
    w.send(sticker("g"), sticker("h"));
    await die();
    assert.equal(w.saved().imageRuns.n, 4);
    w.file = async () => new Response(jpeg);
    await w.tick();
    assert.equal(w.downloads, 4, "one attempt, then paused for another day");
    assert.deepEqual((await w.lines()).slice(4), [FALLBACK, FALLBACK]);

    w.t += 25 * 3600_000;
    w.send(sticker("i"), sticker("j"));
    await w.tick();
    assert.ok((await w.lines()).slice(6).every((l) => TAG.test(l)), "one success ends the pause");
    clean(w);
  });

  it("removed on Telegram: a waiting photo is never sent, a relayed one gets a chat_delete", async () => {
    const w = await world();
    w.file = async () => { throw new TypeError("down"); };
    const waiting = w.send(sticker("q"));
    await w.tick();
    w.file = async () => new Response(jpeg);
    w.redact.push(waiting);
    await w.tick();
    assert.deepEqual([(await w.lines()).length, w.puts, w.saved().queue.length], [0, 0, 0]);

    const relayed = w.send(sticker("z"));
    await w.tick();
    const { message } = w.bodies("chat").at(-1);
    w.redact.push(relayed);
    await w.tick();
    assert.deepEqual(w.bodies("chat_delete").map((b) => b.messageId), [message.id]);
  });
});
