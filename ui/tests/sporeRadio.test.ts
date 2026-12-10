import test from "node:test";
import assert from "node:assert/strict";
import { blake3 } from "@noble/hashes/blake3.js";
import { hexToBytes } from "@noble/hashes/utils.js";
import { setMaskBadWords } from "../src/caption.ts";
import {
  sporeRadioLink,
  sporeRadioCard,
  fillSporeRadio,
  parseRadioState,
  radioInstance,
  radioStatus,
  RADIO_CODE_HASH,
  SPORE_REPO,
} from "../src/sporeRadio.ts";

test("sporeRadio: detects plain URI format spore:radio:<key>", () => {
  const caption = "Tune into my broadcast at spore:radio:5HqW7b9mDkH6ZXA6ehUyWBBjT6Xg4tQE4ALZjSsgXERd !";
  const ref = sporeRadioLink(caption);
  assert.ok(ref);
  assert.equal(ref.djKey, "5HqW7b9mDkH6ZXA6ehUyWBBjT6Xg4tQE4ALZjSsgXERd");
});

test("sporeRadio: detects protocol format spore://radio/<key>", () => {
  const caption = "Listen live: spore://radio/dj_scobru_ambient";
  const ref = sporeRadioLink(caption);
  assert.ok(ref);
  assert.equal(ref.djKey, "dj_scobru_ambient");
});

test("sporeRadio: detects markdown format [Station Name](spore:radio:<key>)", () => {
  const caption = "Check out [📻 Scobru's Chillout Lounge](spore:radio:5HqW7b9mDkH6ZXA6) live now!";
  const ref = sporeRadioLink(caption);
  assert.ok(ref);
  assert.equal(ref.djKey, "5HqW7b9mDkH6ZXA6");
  assert.equal(ref.stationName, "Scobru's Chillout Lounge");
});

test("sporeRadio: returns null when no spore link is in text", () => {
  assert.equal(sporeRadioLink("Just talking about music and vinyl rips"), null);
  assert.equal(sporeRadioLink(""), null);
});

const NOW = 1_700_000_000_000;
const state = (station: object) => new TextEncoder().encode(JSON.stringify({ station, signals: {} }));
const on = (o: object = {}) => ({ station_name: "Late Night Dub", dj_name: "ada", now_playing: "Phylyps", live: true, ts: NOW, ...o });

function base58(bytes: Uint8Array): string {
  const abc = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = BigInt("0x" + Buffer.from(bytes).toString("hex"));
  let out = "";
  for (; n > 0n; n /= 58n) out = abc[Number(n % 58n)] + out;
  for (let i = 0; bytes[i] === 0; i++) out = "1" + out;
  return out;
}

// the parts of a rendered card `fillSporeRadio` touches
function fakeCard(id: string) {
  const badge = {
    status: "unknown",
    className: "spore-radio-offline-badge",
    innerHTML: "STATUS UNKNOWN",
    getAttribute() {
      return this.status;
    },
    setAttribute(_: string, v: string) {
      this.status = v;
    },
  };
  const parts: Record<string, { textContent: string }> = {
    ".spore-radio-station-title": { textContent: "label" },
    ".spore-radio-meta b": { textContent: "" },
    ".spore-radio-np-text": { textContent: "" },
  };
  const card = { getAttribute: () => id, querySelector: (q: string) => (q === "[data-status]" ? badge : parts[q]) };
  const root = { querySelectorAll: () => [card] } as unknown as ParentNode;
  return {
    root,
    badge,
    title: () => parts[".spore-radio-station-title"].textContent,
    dj: () => parts[".spore-radio-meta b"].textContent,
    np: () => parts[".spore-radio-np-text"].textContent,
  };
}

test("sporeRadio: the room's contract is BLAKE3(code hash || room id), case-sensitive", () => {
  const expected = (room: string) => base58(blake3(new Uint8Array([...hexToBytes(RADIO_CODE_HASH), ...new TextEncoder().encode(room)])));
  assert.equal(radioInstance("MyRoom"), expected("MyRoom"));
  assert.equal(radioInstance("myroom"), expected("myroom"));
  assert.notEqual(radioInstance("MyRoom"), radioInstance("myroom"));
  assert.equal(sporeRadioLink("spore:radio:MyRoom")!.djKey, "MyRoom");
});

test("sporeRadio: a state is read with type checks, anything else is unreadable", () => {
  const raw = (s: string) => new TextEncoder().encode(s);
  for (const bytes of [null, raw(""), raw("{oops"), raw("null"), raw("7"), raw('"x"'), raw("[]")]) assert.equal(parseRadioState(bytes), null);
  assert.deepEqual(parseRadioState(raw("{}")), { station_name: "", dj_name: "", now_playing: "", live: false, ts: 0 });
  assert.deepEqual(parseRadioState(state({ station_name: 7, dj_name: {}, now_playing: null, live: "true", ts: "now" })), {
    station_name: "", dj_name: "", now_playing: "", live: false, ts: 0,
  });
});

test("sporeRadio: online only when live and stamped within 90 s either side", () => {
  const status = (o: object | null) => radioStatus(o && (on(o) as any), NOW);
  assert.equal(status(null), "unknown");
  assert.equal(status({}), "online");
  assert.equal(status({ live: false }), "offline");
  assert.equal(status({ ts: NOW - 89_999 }), "online");
  assert.equal(status({ ts: NOW - 90_000 }), "offline");
  assert.equal(status({ ts: NOW + 89_999 }), "online");
  assert.equal(status({ ts: NOW + 90_000 }), "offline");
  assert.equal(status({ ts: 0 }), "offline");
});

test("sporeRadioCard: unknown until read, never live by default", () => {
  assert.equal(sporeRadioCard("no radio here"), "");
  const card = sporeRadioCard("[\u{1F4FB} Chill FM](spore:radio:unread_room)");
  assert.ok(card.includes('data-status="unknown"') && card.includes("STATUS UNKNOWN"));
  assert.ok(!card.includes("LIVE NOW"));
  for (const s of ["Chill FM", "spore:radio:unread_room", SPORE_REPO, "Spore Radio"]) assert.ok(card.includes(s), s);
});

test("fillSporeRadio: reads a room at most every 30 s and follows it on and off air", async () => {
  const room = "fill_room_online";
  const card = fakeCard(room);
  const asked: string[] = [];
  let station = on();
  let now = NOW;
  const fill = () => fillSporeRadio(card.root, async (i) => (asked.push(i), state(station)), () => now);

  await Promise.all([fill(), fill()]);
  assert.deepEqual(asked, [radioInstance(room)]);
  assert.equal(card.badge.status, "online");
  assert.equal(card.badge.className, "spore-radio-live-badge");
  assert.deepEqual([card.title(), card.dj(), card.np()], ["Late Night Dub", "@ada", "Phylyps"]);

  station = on({ live: false, ts: NOW + 30_000 });
  now = NOW + 29_999;
  await fill();
  assert.equal(asked.length, 1);
  assert.equal(card.badge.status, "online");
  now = NOW + 30_000;
  await fill();
  assert.equal(asked.length, 2);
  assert.equal(card.badge.status, "offline");
  assert.equal(card.badge.className, "spore-radio-offline-badge");

  // a station that stops stamping goes offline without saying so
  station = on({ ts: NOW });
  now = NOW + 120_000;
  await fill();
  assert.equal(card.badge.status, "offline");
});

test("fillSporeRadio: missing, bad or unreadable rooms are unknown, also after being online", async () => {
  const reads: [string, () => Promise<Uint8Array | null>][] = [
    ["missing_room", async () => null],
    ["garbage_room", async () => new TextEncoder().encode("<html>")],
    ["rejecting_room", () => Promise.reject(new Error("timeout"))],
    ["throwing_room", () => { throw new Error("not connected"); }],
  ];
  for (const [room, get] of reads) {
    const card = fakeCard(room);
    await fillSporeRadio(card.root, async () => state(on()), () => NOW);
    assert.equal(card.badge.status, "online", room);
    await fillSporeRadio(card.root, get, () => NOW + 30_000);
    assert.equal(card.badge.status, "unknown", room);
    assert.ok(sporeRadioCard(`spore:radio:${room}`).includes("STATUS UNKNOWN"), room);
  }
});

test("sporeRadio: station text is escaped, and masked as the reader asked", async (t) => {
  t.after(() => setMaskBadWords(true));
  const room = "untrusted_room";
  const evil = '<img src=x onerror=alert(1)>"';
  const get = async () => state(on({ station_name: `fuck ${evil}`, dj_name: `shit ${evil}`, now_playing: `fuck ${evil}`, ts: Date.now() }));
  const card = fakeCard(room);
  await fillSporeRadio(card.root, get);

  for (const [mask, word] of [[true, false], [false, true]] as const) {
    setMaskBadWords(mask);
    const html = sporeRadioCard(`spore:radio:${room}`);
    assert.ok(!html.includes("<img"), "escaped");
    assert.ok(html.includes("&#60;img"));
    assert.equal(/fuck|shit/.test(html), word, `mask ${mask}`);
    assert.ok(html.includes("LIVE NOW"));
    // patched in place as text, never as markup
    await fillSporeRadio(card.root, get);
    for (const text of [card.title(), card.dj(), card.np()]) {
      assert.ok(text.includes(evil));
      assert.equal(/fuck|shit/.test(text), word, `mask ${mask}: ${text}`);
    }
  }

  setMaskBadWords(true);
  assert.ok(!sporeRadioCard("[fuck FM](spore:radio:labelled_room)").includes("fuck FM"), "the link label too");
});
