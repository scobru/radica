// TASK-184: GIFs from GIFShare. The reader (gifshare.ts) against a fake network; every field of an entry is a stranger's.
import "./webContainerFixtures.ts"; // first: read by heavyAssets.ts when imported (see moderation.test.ts)
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { fromBase58 } from "../src/base58.ts";
import { gifShareFile, gifShareInstances, gifSharePreview, listGifShare, previewVerdict, searchGifShare, type GetContract, type GifShareItem } from "../src/gifshare.ts";

const utf8 = (s: string) => new TextEncoder().encode(s);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const MAX = 768 * 1024;

test("contract ids match the ones read from the live app", () => {
  const blob = "cac50eae7043327e13d8f997a7b4a23859c91e49988022a395db41030eec6333";
  assert.equal(hex(fromBase58(gifShareInstances.root())), "23d9c9f4a0bfa2f9db4cbe5ea3636a19cdcac6b7583ccb58575d356d0f132e88");
  assert.equal(hex(fromBase58(gifShareInstances.shard(1, 0))), "eef71eff94f2de743424291e874dcb10f40082d7a11c8011b1377c3ba5610451");
  assert.equal(hex(fromBase58(gifShareInstances.blob(blob, 97613))), "c5198f0b2eb4ab6b51fab2c44c3cbe7fae8c857dc01c85bbe6b3378eac36d9b1");
  assert.equal(hex(fromBase58(gifShareInstances.preview(blob))), "3f00355098ee910b817159a16d964e97ff55470ac671871e4db1837bcff81c75");
});

const blobOf = (n: number) => n.toString(16).padStart(64, "0");
const entry = (seq: number, more: object = {}) => ({ id: `1-0-${seq}`, seq, title: `gif ${seq}`, tokens: "#gif", blob: blobOf(seq), size: 1000, ...more });
/** A network with these shards, `shards[category][index]`; a shard given as null is not there. */
function network(shardCounts: unknown, shards: Record<string, unknown>) {
  const states = new Map<string, Uint8Array>([[gifShareInstances.root(), utf8(JSON.stringify({ version: 2, shardCounts }))]]);
  for (const [at, entries] of Object.entries(shards)) {
    const [category, index] = at.split("/").map(Number);
    states.set(gifShareInstances.shard(category, index), typeof entries === "string" ? utf8(entries) : utf8(JSON.stringify({ version: 1, entries })));
  }
  const asked: string[] = [];
  const get: GetContract = async (id) => (asked.push(id), states.get(id) ?? null);
  return { get, asked };
}

test("list: newest first over every category, one per file", async () => {
  const { get } = network([1, 0, 0, 0, 0, 0, 1], { "1/0": [entry(3), entry(9)], "7/0": [entry(5), entry(12, { blob: blobOf(3) })] });
  assert.deepEqual((await listGifShare(get)).map((i) => i.seq), [12, 9, 5]); // 12 and 3 are the same file
});

test("list: only the last two shards of a category, and absurd counts are clamped", async () => {
  const five = network([5, 0, 0, 0, 0, 0, 0], { "1/2": [entry(1)], "1/3": [entry(2)], "1/4": [entry(3)] });
  assert.deepEqual((await listGifShare(five.get)).map((i) => i.seq), [3, 2]);
  const huge = network([1e9, -4, 0, 0, 0, 0, 0], { "1/63": [entry(7)] });
  assert.deepEqual((await listGifShare(huge.get)).map((i) => i.seq), [7]);
  assert.deepEqual(huge.asked.slice(1), [gifShareInstances.shard(1, 62), gifShareInstances.shard(1, 63)]);
  const all = network(Array(7).fill(64), { "1/63": [entry(7)] });
  await listGifShare(all.get);
  assert.equal(all.asked.length, 1 + 14);
});

test("list: deleted, video, oversize and malformed entries are left out, odd titles are kept harmless", async () => {
  const bad = [
    null, 7, "x", [], {},
    entry(1, { delete_sig: "ab" }),
    entry(2, { tokens: "#video #fmt:mp4" }), entry(3, { tokens: ["#fmt:mp4", "#video"] }),
    entry(4, { size: MAX + 1 }), entry(5, { size: 0 }), entry(6, { size: 1.5 }), entry(7, { size: "1000" }),
    entry(8, { blob: "AB".repeat(32) }), entry(9, { blob: "ab" }), entry(10, { blob: 5 }), entry(11, { blob: `${blobOf(1)}\n` }),
    entry(12, { id: "a b" }), entry(13, { id: '"><img>' }), entry(14, { id: "" }), entry(15, { id: "a".repeat(65) }),
    entry(16, { seq: -1 }), entry(17, { seq: 2 ** 60 }), entry(18, { seq: "18" }),
  ];
  const good = [
    entry(20, { size: MAX }), entry(21, { tokens: undefined }), entry(22, { tokens: [1, null, "#image"] }),
    entry(23, { title: 5 }), entry(24, { title: "x".repeat(500) }), entry(25, { tokens: "#videogames" }),
  ];
  const { get } = network([1, 0, 0, 0, 0, 0, 0], { "1/0": [...bad, ...good] });
  const items = await listGifShare(get);
  assert.deepEqual(items.map((i) => i.seq), [25, 24, 23, 22, 21, 20]);
  assert.equal(items[1].title.length, 120);
  assert.equal(items[2].title, "");
  assert.deepEqual(Object.keys(items[0]).sort(), ["blob", "id", "seq", "size", "title"]); // nothing else of the stranger's
});

test("list: a shard holding more than its capacity is cut", async () => {
  const { get } = network([1, 0, 0, 0, 0, 0, 0], { "1/0": Array.from({ length: 700 }, (_, i) => entry(i + 1)) });
  assert.equal((await listGifShare(get)).length, 500);
});

test("list: one unreadable shard is skipped, all of them throw, none at all is an empty list", async () => {
  const counts = [1, 1, 1, 0, 0, 0, 0];
  const some = network(counts, { "1/0": [entry(1)], "2/0": "not json" }); // 3/0 is missing
  assert.deepEqual((await listGifShare(some.get)).map((i) => i.seq), [1]);
  await assert.rejects(listGifShare(network(counts, { "1/0": "{}", "2/0": "null" }).get));
  await assert.rejects(listGifShare(async (id) => {
    if (id === gifShareInstances.root()) return utf8(JSON.stringify({ shardCounts: counts }));
    throw new Error("timeout");
  }));
  assert.deepEqual(await listGifShare(network(Array(7).fill(0), {}).get), []);
  assert.deepEqual(await listGifShare(network([1, 0, 0, 0, 0, 0, 0], { "1/0": [] }).get), []);
});

test("list: a missing or malformed root throws", async () => {
  await assert.rejects(listGifShare(async () => null));
  await assert.rejects(listGifShare(async () => utf8("<html>")));
  await assert.rejects(listGifShare(async () => utf8("null")));
  for (const counts of [undefined, 3, [1, 2], Array(8).fill(1), [1, 1, 1, 1, 1, 1, "1"], [1, 1, 1, 1, 1, 1, null], [1.5, 0, 0, 0, 0, 0, 0]])
    await assert.rejects(listGifShare(network(counts, { "1/0": [entry(1)] }).get), undefined, JSON.stringify(counts));
});

test("search: titles, ignoring case; an empty search is everything", () => {
  const items = ["Happy Cat", "sad dog", ""].map((title, i): GifShareItem => ({ id: `${i}`, seq: i, title, blob: blobOf(i), size: 1 }));
  assert.deepEqual(searchGifShare(items, " CAT ").map((i) => i.title), ["Happy Cat"]);
  assert.equal(searchGifShare(items, "  ").length, 3);
  assert.equal(searchGifShare(items, "bird").length, 0);
});

const pad = (head: number[] | string, n = 64) => {
  const b = new Uint8Array(n).fill(7);
  b.set(typeof head === "string" ? utf8(head) : head);
  return b;
};
const GIF = pad("GIF89a"), JPEG = pad([0xff, 0xd8, 0xff, 0xe0]), PNG = pad([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]);
const WEBP = pad([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]);
const itemFor = (b: Uint8Array): GifShareItem => ({ id: "1-0-1", seq: 1, title: "../../evil.exe", blob: sha(b), size: b.length });
/** `file` in its blob contract, `preview` in its preview contract. */
const store = (file: Uint8Array | null, preview: Uint8Array | null, item: GifShareItem, urgent: unknown[] = []): GetContract => async (id, u) => {
  urgent.push(u);
  return id === gifShareInstances.preview(item.blob) ? preview : id === gifShareInstances.blob(item.blob, item.size) ? file : null;
};
const gspv2 = (meta: string, picture: Uint8Array, length = utf8(meta).length) =>
  new Uint8Array([...utf8("GSPV2\0"), length & 255, length >> 8, ...utf8(meta), ...picture]);
const bytesOf = async (b: Blob) => hex(new Uint8Array(await b.arrayBuffer()));

test("preview: with the header, without it, and in the background queue", async () => {
  const item = itemFor(PNG), meta = JSON.stringify({ v: 2, note: "m".repeat(300) }); // the length needs both bytes
  for (const [state, picture, type] of [[gspv2(meta, GIF), GIF, "image/gif"], [gspv2("{}", JPEG), JPEG, "image/jpeg"], [GIF, GIF, "image/gif"]] as const) {
    const urgent: unknown[] = [];
    const blob = await gifSharePreview(store(null, state, item, urgent), item);
    assert.equal(blob.type, type);
    assert.equal(await bytesOf(blob), hex(picture));
    assert.deepEqual(urgent, [false]);
  }
});

test("preview: truncated, empty, missing or not a picture falls back to the verified whole file", async () => {
  const item = itemFor(GIF);
  const broken: [string, Uint8Array | null][] = [
    ["missing", null], ["no bytes", new Uint8Array()], ["no picture", gspv2("{}", new Uint8Array())],
    ["header only", utf8("GSPV2\0")], ["half a length", new Uint8Array([...utf8("GSPV2\0"), 2])],
    ["length past the end", gspv2("{}", JPEG, 60_000)], ["a page", utf8("<html><script>")], ["PNG", gspv2("{}", PNG)],
  ];
  for (const [what, state] of broken) {
    const urgent: unknown[] = [];
    assert.equal(await bytesOf(await gifSharePreview(store(GIF, state, item, urgent), item)), hex(GIF), what);
    assert.deepEqual(urgent, [false, false], what);
  }
  await assert.rejects(gifSharePreview(store(null, null, item), item));
  await assert.rejects(gifSharePreview(store(JPEG, null, item), item), /hash/);
});

test("preview: a whole PNG or WebP may be animated and the scanner sees one frame, so there is no preview", async () => {
  for (const file of [PNG, WEBP]) await assert.rejects(gifSharePreview(store(file, null, itemFor(file)), itemFor(file)), /no preview/);
  assert.equal((await gifSharePreview(store(JPEG, null, itemFor(JPEG)), itemFor(JPEG))).type, "image/jpeg");
});

test("file: exact bytes, type from the bytes and a name that is not the stranger's", async () => {
  for (const [bytes, type, name] of [[GIF, "image/gif", "GIFShare.gif"], [JPEG, "image/jpeg", "GIFShare.jpg"], [PNG, "image/png", "GIFShare.png"], [WEBP, "image/webp", "GIFShare.webp"]] as const) {
    const file = await gifShareFile(store(bytes, null, itemFor(bytes)), itemFor(bytes));
    assert.deepEqual([file.type, file.name, await bytesOf(file)], [type, name, hex(bytes)]);
  }
});

test("file: a wrong hash, a wrong size, an unknown type or nothing throws", async () => {
  const item = itemFor(GIF), swapped = GIF.slice();
  swapped[40] ^= 1;
  await assert.rejects(gifShareFile(store(swapped, null, item), item), /hash/);
  const lied = { ...item, size: item.size + 1 };
  await assert.rejects(gifShareFile(store(GIF, null, lied), lied), /hash/);
  const page = utf8("<svg onload=alert(1)>");
  await assert.rejects(gifShareFile(store(page, null, itemFor(page)), itemFor(page)), /not a picture/);
  await assert.rejects(gifShareFile(async () => null, item), /not found/);
});

test("verdict: 80% is left out, 50% blurred, an unverified scan is never shown whatever its score", () => {
  const at = (score: number, unverified?: boolean) => previewVerdict({ isNSFW: score >= 0.5, score, label: "", unverified });
  assert.deepEqual([0, 0.49, 0.5, 0.79, 0.8, 1].map((s) => at(s)), ["show", "show", "blur", "blur", "drop", "drop"]);
  assert.equal(at(0, true), "unverified");
  assert.equal(at(0.9, true), "unverified");
});

test("the picker scans a preview before it creates its image, and never runs GIFShare's scripts", () => {
  const src = readFileSync(new URL("../src/gifPicker.ts", import.meta.url), "utf8");
  const check = src.slice(src.indexOf("async function checkShareTiles"), src.indexOf("function showShareTile"));
  const scan = check.indexOf("await analyzeImageFile(preview)"), url = check.indexOf("URL.createObjectURL(preview)"), show = check.indexOf("showShareTile(tile)");
  assert.ok(scan > 0 && scan < url && url < show, "scan, then the blob: URL, then the tile's image");
  assert.equal(src.split("URL.createObjectURL(").length, 2, "one place makes a picture's address");
  assert.equal(src.split("showShareTile(").length, 3, "declared and called once");
  const tile = src.slice(src.indexOf("function addShareTiles"), src.indexOf("function sharePreview"));
  assert.doesNotMatch(tile, /<img|createElement\("img"\)/, "a tile starts without an image");
  assert.match(tile, /escapeHtml\(name\)/);
  assert.match(tile, /maskText\(item\.title\)/);
  const reader = readFileSync(new URL("../src/gifshare.ts", import.meta.url), "utf8");
  assert.doesNotMatch(reader + src, /gifshare-picker\.js|import\([^)]*GIFSHARE|\.(put|update)Contract/i);
});

// ---- a GIF that is too large for the feed must not be written into it ----
test("publishing: a large GIF fails offline or when its own contract is refused, a small picture stays in the post", async () => {
  // the real client without network (loader hooks as in waterPost.test.ts)
  registerHooks({
    resolve(spec, ctx, next) {
      if (/\.(wasm|css)$|\?url$|\.wasm\?/.test(spec)) return { url: "stub:asset", shortCircuit: true };
      try {
        return next(spec, ctx);
      } catch (e) {
        if (spec.startsWith(".")) return next(`${spec}.ts`, ctx);
        throw e;
      }
    },
    load: (url, ctx, next) => (url === "stub:asset" ? { format: "module", source: "export default ''", shortCircuit: true } : next(url, ctx)),
  });
  delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel; // it would keep the process open
  const { FreenetClient } = await import("../src/freenet.ts");
  const { POST_IMAGE_MAX_CHARS } = await import("../src/avatar.ts");
  const uri = (chars: number) => "data:image/gif;base64,".padEnd(chars, "A");
  const big = uri(POST_IMAGE_MAX_CHARS + 4), small = uri(POST_IMAGE_MAX_CHARS - (POST_IMAGE_MAX_CHARS - 22) % 4);
  const c = Object.create(FreenetClient.prototype) as any;
  const warn = console.warn;
  console.warn = () => {};
  try {
    c.net = { putMedia: async () => { throw new Error("refused"); } };
    for (const online of [false, true]) {
      c.isConnected = online;
      await assert.rejects(c.mediaRefOf(big), /too large/, `online ${online}`);
      assert.equal(await c.mediaRefOf(small), small);
      assert.equal(await c.mediaRefOf(undefined), undefined);
    }
    const sent: Uint8Array[] = [];
    c.net = { putMedia: async (b: Uint8Array) => (sent.push(b), "a".repeat(64)) };
    assert.equal(await c.mediaRefOf(big), `radica-media:${"a".repeat(64)}`);
    assert.equal(sent[0].length, Buffer.from(big.split(",")[1], "base64").length);
  } finally {
    console.warn = warn;
  }
});
