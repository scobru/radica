// TASK-167: what Ctrl+K finds, in what order, and what must never come out of it. The dialog itself: e2e/global-search.spec.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { hashtagsIn, plainCaption, setMaskBadWords } from "../src/caption.ts";
import { collectSearchItems, searchItems, SEARCH_PAGES, visibleSearchPosts, type SearchItem, type SearchSources } from "../src/globalSearch.ts";
import { setUiLang } from "../src/i18n.ts";
import it from "../src/locales/it/index.ts";
import type { Community, Post } from "../src/types.ts";

const k = (c: string) => c.repeat(64);
const [me, bob, hiddenPk, bridge] = ["a", "b", "c", "d"].map(k);
const key = "0123456789abcdef".repeat(4);
const invite = `#join_room=privroom_x&key=${key}&name=Z&creator=${bob}`;

const post = (id: string, author: string, caption: string, over: Partial<Post> = {}): Post => ({ id, author, caption, category: "thought", timestamp: 10, sig: "", likes: {}, comments: {}, ...over });
const garden = { id: "c1", slug: "garden", name: "Orto", description: "", created_at: 1, creator: bob, moderators: [], members: [], deleted_post_ids: [], sig: "" } as unknown as Community;

const sources = (over: Partial<SearchSources> = {}): SearchSources => ({
  policy: {
    me,
    isPostHidden: (p) => (p.id === "bad" ? "reported" : null) as never,
    isAuthorHidden: (pk) => pk === hiddenPk,
    hiddenCommunities: new Map([["c2", "x"]]),
  },
  communities: [garden, { ...garden, id: "c2", slug: "hidden-one" }],
  isCovered: (p) => p.id === "covered",
  posts: [],
  captionOf: (p) => p.caption,
  people: [bob, hiddenPk, bridge, me, "fedi:someone"],
  following: new Set([me]),
  nameOf: (pk) => (pk === bob ? "Zoë shit" : `@${pk.slice(0, 4)}`),
  handleOf: (pk) => (pk === bob ? "zoe" : null),
  myRooms: [{ id: "r1", name: "Mia", bridges: { [bridge]: "matrix" } }],
  listedRooms: [{ id: "r1", name: "Listed copy" }, { id: "r2", name: "Public", is_channel: true }],
  isPageShown: (id) => id !== "open-debug-btn",
  ...over,
});
const found = (items: SearchItem[], q: string, limit?: number) => searchItems(items, q, limit).map((g) => `${g.kind}:${g.items.map((i) => i.id)}`);
const row = (kind: SearchItem["kind"], id: string, ...fields: string[]): SearchItem => ({ kind, id, label: id, fields });

test("every page of index.html but Welcome and Profile can be found, by a button that exists and a translated name", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const names = [...html.matchAll(/<div\b[^>]*class="(?:rail|chat)-page\b[^>]*>/g)].map((m) => m[0].match(/aria-label="([^"]+)"/)?.[1]);
  assert.ok(names.length > 20);
  assert.deepEqual(names.filter((n) => !SEARCH_PAGES.some((p) => p.label === n)).sort(), ["Profile", "Welcome"]);
  for (const p of SEARCH_PAGES) {
    assert.ok(html.includes(`id="${p.id}"`), p.id);
    assert.ok(Object.hasOwn(it, p.label), p.label);
  }
});

test("pages: found by the English and by the translated name; an empty query lists those with a visible button", async (c) => {
  c.after(() => setUiLang("en"));
  const items = collectSearchItems(sources());
  assert.equal(searchItems(items, " ")[0].items.length, SEARCH_PAGES.length - 1); // Debug is not shown
  assert.equal(searchItems(items, "").length, 1);
  assert.deepEqual(found(items, "settings"), ["page:settings-open-btn"]);
  assert.deepEqual(found(items, "debug"), []);
  await setUiLang("it");
  const italian = collectSearchItems(sources());
  const label = it["Settings"];
  assert.notEqual(label, "Settings");
  assert.equal(italian.find((i) => i.id === "settings-open-btn")!.label, label);
  assert.deepEqual(found(italian, label), ["page:settings-open-btn"]);
  assert.deepEqual(found(italian, "settings"), ["page:settings-open-btn"]);
});

test("posts: every rule of the feed applies, and my own posts stay", () => {
  const posts = [
    post("ok", bob, "x"),
    post("bad", bob, "x"),
    post("covered", bob, "x"),
    post("future", bob, "x", { timestamp: 9e15 }),
    post("unjoined", bob, "x", { community_id: "garden" }),
    post("deleted", bob, "x", { community_id: "c3" }),
    post("joined", bob, "x", { community_id: "c3" }),
    post("mine", me, "x", { community_id: "c1", timestamp: 9e15 }),
  ];
  const joined = { ...garden, id: "c3", slug: "joined", members: [me], deleted_post_ids: ["deleted"] } as Community;
  const ids = (over: Partial<SearchSources> = {}) => visibleSearchPosts(posts, sources({ communities: [garden, joined], ...over })).map((p) => p.id);
  assert.deepEqual(ids(), ["ok", "joined", "mine"]);
  assert.deepEqual(ids({ inCircle: () => false }), ["mine"]);
  assert.deepEqual(ids({ inCircle: (pk) => pk === bob }), ["ok", "joined", "mine"]);
  const guest = { ...sources().policy, me: "" };
  assert.ok(ids({ policy: guest }).includes("unjoined"), "a guest reads communities, as in Explore");
  // none of what is held back gives a hashtag either
  const tagged = collectSearchItems(sources({ posts: [post("bad", bob, "#secret"), post("ok", bob, "#open")] }));
  assert.deepEqual(tagged.filter((i) => i.kind === "tag").map((i) => i.id), ["open"]);
});

test("case and accents do not count; posts are found by text, place, name and handle, on the current caption", () => {
  const posts = [post("p1", bob, "Caffè #Verde", { location: "Forlì" }), post("p2", me, "old words")];
  const items = collectSearchItems(sources({ posts, captionOf: (p) => (p.id === "p2" ? "new words" : p.caption) }));
  assert.deepEqual(found(items, "CAFFE"), ["post:p1"]);
  assert.deepEqual(found(items, "forli"), ["post:p1"]);
  assert.deepEqual(found(items, "zoe"), [`person:${bob}`, "post:p1"]);
  assert.deepEqual(found(items, "@zoe"), [`person:${bob}`, "post:p1"]);
  assert.deepEqual(found(items, "#verde"), ["tag:Verde", "post:p1"]);
  assert.deepEqual(found(items, "old"), []);
  assert.deepEqual(found(items, "new"), ["post:p2"]);
});

test("people: a key matches by its first 6 characters or more; hidden authors, bridges and other ids are left out; followed first", () => {
  const items = collectSearchItems(sources());
  assert.deepEqual(items.filter((i) => i.kind === "person").map((i) => i.id), [me, bob]);
  assert.deepEqual(found(items, "bbbbbb"), [`person:${bob}`]);
  assert.deepEqual(found(items, "bbbbb"), []);
  assert.deepEqual(found(items, bob), [`person:${bob}`]);
});

test("ranking: exact, prefix, word start, contains; then the given order, with a limit per group and groups in a fixed order", () => {
  const items = [row("post", "contains", "bambus"), row("post", "word", "la musa"), row("post", "prefix", "musica"), row("post", "exact", "mus"), row("post", "word2", "una mus"), row("post", "best", "xmus", "mus"), row("person", "a", "mus")];
  assert.deepEqual(found(items, "mus", 9), ["person:a", "post:exact,best,prefix,word,word2"]);
  assert.deepEqual(found(items, "mbu"), ["post:contains"]);
  assert.deepEqual(found([row("post", "in", "xmus"), row("post", "later", "xmus mus")], "mus"), ["post:later,in"]);
  assert.deepEqual(found(items, "mus", 2), ["person:a", "post:exact,best"]);
  assert.equal(searchItems(Array.from({ length: 9 }, (_, i) => row("tag", String(i), "mus")), "mus")[0].items.length, 5);
});

test("names and texts are masked in the rows, matched unmasked, and not masked when the reader turned it off", () => {
  const src = sources({ posts: [post("p", bob, "what a shit day #shit")], communities: [{ ...garden, name: "shit" }], myRooms: [{ id: "r", name: "shit" }] });
  const shown = () => JSON.stringify(collectSearchItems(src).map((i) => [i.label, i.detail]));
  assert.ok(!shown().includes("shit"));
  assert.ok(found(collectSearchItems(src), "shit").includes("post:p"));
  setMaskBadWords(false);
  try {
    assert.ok(shown().includes("what a shit day"));
  } finally {
    setMaskBadWords(true);
  }
});

test("a room I am in wins over its listed copy; hidden communities are left out", () => {
  const items = collectSearchItems(sources());
  assert.deepEqual(items.filter((i) => i.kind === "room").map((i) => [i.id, i.label]), [["r1", "Mia"], ["r2", "Public"]]);
  assert.deepEqual(items.filter((i) => i.kind === "community").map((i) => i.id), ["c1"]);
  assert.deepEqual(found(items, "r/garden"), ["community:c1"]);
});

test("no part of an invite link, key or data token reaches a row or what it is matched on", () => {
  const hostile = [invite, `#name=Caffè&join_room=r&key=${key}`, `[a](https://x/(b)${invite})`, `https://x/#join_room='r&key=${key}`, `[${invite}](https://x.org)`, `![x](https://x/${invite})`, `https://x.org/${invite}.`, `#join%5Froom=r&n=è&key=${key}`];
  for (const h of hostile) {
    const out = plainCaption(`ciao ${h} fine`);
    assert.ok(!/join|key=|0123456/.test(out), `${h} -> ${out}`);
    assert.match(out, /^ciao .*fine$/);
    assert.ok(!hashtagsIn(h).some((tag) => tag.includes("0123")), h);
  }
  const posts = [...hostile, `radica-media:${key}`].map((h, i) => post(`p${i}`, bob, h));
  assert.ok(!JSON.stringify(collectSearchItems(sources({ posts }))).includes(key.slice(0, 20)));
});
