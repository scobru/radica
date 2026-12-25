import test from "node:test";
import assert from "node:assert/strict";
import {
  decodeB64u,
  encodeB64u,
  cleanExcerpt,
  ortoPostHref,
  parseOrtoUri,
  ortoInCaption,
  ortoCard,
  ortoBlogKey,
  ortoBlogKeys,
  ortoBlogHref,
  readOrtoBlog,
  fillOrto,
  parseOrtoVaultPosts,
  type OrtoBlog,
  ORTO_SITE,
} from "../src/orto.ts";
import { toBase58 } from "../src/crypto.ts";

test("orto: base64url encode and decode roundtrip", () => {
  const original = JSON.stringify({ id: "p1", title: "Test Post", content: "Markdown body" });
  const encoded = encodeB64u(original);
  const decoded = decodeB64u(encoded);
  assert.equal(decoded, original);
  assert.deepEqual(JSON.parse(decoded), { id: "p1", title: "Test Post", content: "Markdown body" });
});

test("orto: cleanExcerpt strips markdown formatting and truncates", () => {
  const md = "# Heading 1\n\nThis is **bold** and _italic_ with a [link](https://example.com) and an ![image](img.png).\n> Quote text\n`code` snippet.";
  const excerpt = cleanExcerpt(md, 100);
  assert.ok(!excerpt.includes("#"));
  assert.ok(!excerpt.includes("*"));
  assert.ok(!excerpt.includes("img.png"));
  assert.ok(excerpt.includes("This is bold and italic with a link"));
  assert.ok(excerpt.includes("Quote text"));
  assert.ok(excerpt.includes("code snippet"));
});

test("orto: parseOrtoUri and ortoInCaption from fblog link", () => {
  const post = {
    id: "post-101",
    title: "Decentralized Musings",
    content: "Writing notes on Freenet with Orto.",
    tags: ["freenet", "orto"],
    author: "scobru",
    createdAt: 1730790000000,
  };
  const url = `http://127.0.0.1:7509/v1/contract/web/${ORTO_SITE}/#fblog=${encodeB64u(JSON.stringify(post))}`;
  const parsed = parseOrtoUri(url);
  assert.ok(parsed?.post);
  assert.equal(parsed?.post?.id, "post-101");
  assert.equal(parsed?.post?.title, "Decentralized Musings");
  assert.equal(parsed?.post?.author, "scobru");

  const caption = `Hey everyone! I just published a new article: ${url} check it out!`;
  const found = ortoInCaption(caption);
  assert.ok(found?.post);
  assert.equal(found?.post?.title, "Decentralized Musings");

  const cardHtml = ortoCard(caption);
  assert.ok(cardHtml.includes("orto-card"));
  assert.ok(cardHtml.includes("Decentralized Musings"));
  assert.ok(cardHtml.includes("Orto Blog"));
  assert.ok(cardHtml.includes("Read on Orto"));
  assert.ok(cardHtml.includes("post-link"));

  // Also handles #/fblog= and freenet: URLs
  const slashUrl = `freenet:${ORTO_SITE}/#/fblog=${encodeB64u(JSON.stringify(post))}`;
  const slashParsed = parseOrtoUri(slashUrl);
  assert.ok(slashParsed?.post);
  assert.equal(slashParsed?.post?.title, "Decentralized Musings");
});

// Scobru's blog. The contract keys are BLAKE3(BLAKE3(orto_vault.wasm) || params) in base58, worked out from Orto's own files
// at ba868d6 (`PUBLIC_BLOG_SALT`, `DEFAULT_ORTO_APP_PATH` of web/orto.js) with none of Radica's code.
const HEX = "464b576da4cc5bcf31febd41a863ac251d04024c19f1786b24ca6620a0cce53b";
const KEY = "5jQAw8QEzaWvC1ZZKnjQwgv7dtCZ9X8vHjTheCRBBygN";
const VISO_FORM = "6r7CwBNWR75qGb7aGHuPpmvpZpmxJg18eMjc62bRHaSe";
const PLAIN_FORM = "448un2X5DSu5GwjNoqdycNEP8Zex2GDDBpWUt1LXdDfv";
const ORTO = `http://127.0.0.1:7509/v1/contract/web/${ORTO_SITE}/`;

test("orto: ortoBlogKeys gives the contracts Orto publishes to (Viso persona, plain key)", () => {
  assert.deepEqual(ortoBlogKeys(HEX).map((k) => k.encode()), [VISO_FORM, PLAIN_FORM]);
  assert.deepEqual(
    ortoBlogKeys("0000" + "ab".repeat(30)).map((k) => k.encode()),
    ["EwoyW3WA4uMfQBNPjTi6N3GsDYPWhEViQopdAhrLqUpP", "J7vnBjsuLsnwUcfgDxuNd1JKCY7cDqUTifXNEszpo3PK"]
  );
});

test("orto: ortoBlogKey reads bare keys and #blog= links, and nothing else", () => {
  const at = { hex: HEX, key: KEY };
  for (const s of [KEY, ` ${KEY}\n`, HEX, HEX.toUpperCase(), `#blog=${KEY}`, `#/blog=${HEX}`, `${ORTO}#app=1&blog=${KEY}`, `${ORTO}#blog=${KEY}/`])
    assert.deepEqual(ortoBlogKey(s), at, s);
  assert.deepEqual(ortoBlogKey(`${ORTO}#blog=${KEY}/a%2Fb%20c`), { ...at, postId: "a/b c" });
  assert.deepEqual(ortoBlogKey(`#blog=${KEY}/100%`), { ...at, postId: "100%" }, "a bad escape stays as typed");
  assert.deepEqual(ortoBlogKey("11bQ6PnPGdxf4fnoorSn1WM221zEU4AnUHpS8At39vi"), { hex: "0000" + "ab".repeat(30), key: "11bQ6PnPGdxf4fnoorSn1WM221zEU4AnUHpS8At39vi" });
  for (const n of [31, 33]) assert.equal(ortoBlogKey(toBase58(new Uint8Array(n).fill(200))), null, `${n} bytes`);
  for (const s of ["", "scobru", "javascript:alert(1)", `${KEY}.`, `see ${KEY}`, HEX.slice(2), "0".repeat(44), "#blog=", "#blog=nope", "https://orto.example/blog/scobru"])
    assert.equal(ortoBlogKey(s), null, s);
});

test("orto: a #blog= link in a caption is found, with or without a post and a trailing full stop", () => {
  const at = { hex: HEX, key: KEY };
  assert.deepEqual(ortoInCaption(`My blog: ${ORTO}#blog=${KEY}.`)?.blog, at);
  assert.deepEqual(ortoInCaption(`(freenet:${ORTO_SITE}/#blog=${KEY}/p-1)`)?.blog, { ...at, postId: "p-1" });
  assert.deepEqual(ortoInCaption(`read #blog=${KEY}/p-1, please`)?.blog, { ...at, postId: "p-1" });
  assert.equal(ortoInCaption(`${ORTO}#blog=${KEY.slice(0, 40)}`)?.isOrtoSite, true, "a bad key on Orto's site: the generic card");
  assert.equal(ortoInCaption(`https://example.com/#blog=${KEY.slice(0, 40)}`), null);
  assert.equal(ortoInCaption(KEY), null, "a bare key in a caption is just text");
});

const state = (...posts: object[]) =>
  new TextEncoder().encode(JSON.stringify({ records: Object.fromEntries(posts.map((p, i) => [`posts:r${i}`, { data: JSON.stringify(p), updated_at: 1, deleted: false }])) }));

test("orto: readOrtoBlog takes the form that has posts, whatever the other one does", async () => {
  const full = state({ id: "old", title: "Hello", authorAlias: "before", createdAt: 1 }, { id: 7, title: "Links", authorAlias: "scobru", createdAt: 2 });
  const others: Record<string, () => Promise<Uint8Array | null>> = {
    missing: async () => null,
    empty: async () => state(),
    broken: async () => new Uint8Array([1, 2]),
    failed: async () => Promise.reject(new Error("timeout")),
    silent: () => new Promise(() => {}),
  };
  for (const form of [VISO_FORM, PLAIN_FORM])
    for (const [name, other] of Object.entries(others)) {
      const blog = await readOrtoBlog(HEX, async (k) => (k.encode() === form ? full : other()));
      assert.equal(blog?.title, "scobru", `${name}: named by the newest post`);
      assert.equal(blog?.key, KEY);
      assert.deepEqual(blog?.posts.map((p) => p.id), ["7", "old"]);
    }
  for (const name of ["missing", "empty", "broken", "failed"]) assert.equal(await readOrtoBlog(HEX, others[name]), null, name);
  for (const authorAlias of ["fn_464b57", undefined])
    assert.equal((await readOrtoBlog(HEX, async () => state({ id: "a", title: "T", authorAlias })))?.title, KEY.slice(0, 10), "never named: the short key");
});

type Card = { dataset: Record<string, string>; innerHTML: string };

/** Run `fillOrto` on the card of `caption`; `reads` are the blogs it asked for. */
async function fill(caption: string, blog: OrtoBlog | null, hidden = false) {
  const html = ortoCard(caption, "http://127.0.0.1:7509");
  const card: Card = { dataset: { blog: /data-blog="([^"]*)"/.exec(html)![1], post: /data-post="([^"]*)"/.exec(html)![1] }, innerHTML: html };
  const reads: string[] = [];
  const freenet = { ortoBlogAt: async (hex: string) => (reads.push(hex), blog) };
  const mask = (t: string) => t.replace(/darn/g, "d***");
  fillOrto({ querySelectorAll: () => [card] } as unknown as ParentNode, freenet, { mask, hidden: (pk) => hidden && pk === HEX });
  await new Promise((r) => setImmediate(r));
  return { html, card, reads };
}

test("orto: a #blog= card is a working link until fillOrto fills it", async () => {
  const blog: OrtoBlog = {
    title: "darn <b>blog</b>",
    key: KEY,
    posts: [
      { id: "p-1", title: "<img src=x> darn", content: "# So\n![x](y.png) **darn** <script>", createdAt: 1730790000000 },
      { id: "p-2", title: "Other", content: "" },
    ],
  };
  const postLink = `href="${ortoBlogHref("http://127.0.0.1:7509", KEY, "p-1")}"`;
  assert.equal(postLink, `href="${ORTO}#blog=${KEY}/p-1"`);

  const post = await fill(`${ORTO}#blog=${KEY}/p-1`, blog);
  assert.ok(post.html.includes(postLink) && post.html.includes("Post on Orto"));
  assert.deepEqual(post.reads, [HEX]);
  assert.equal(post.card.dataset.state, "ready");
  for (const s of [postLink, "&#60;img src=x&#62; d***", "d*** &#60;b&#62;blog&#60;/b&#62;", "So d***"]) assert.ok(post.card.innerHTML.includes(s), s);
  assert.doesNotMatch(post.card.innerHTML, /darn|<img|<script|<b>|y\.png/);

  for (const link of [`#blog=${KEY}`, `#blog=${KEY}/gone`]) {
    const { card } = await fill(link, blog);
    assert.ok(card.innerHTML.includes("d*** &#60;b&#62;blog&#60;/b&#62;") && card.innerHTML.includes("2 posts"), link);
    assert.ok(card.innerHTML.includes(`href="${ORTO}#blog=${KEY}"`), link);
  }

  const missing = await fill(`#blog=${KEY}/p-1`, null);
  assert.equal(missing.card.dataset.state, "missing");
  assert.equal(missing.card.innerHTML, missing.html, "the link stays as it was");

  const hidden = await fill(`#blog=${KEY}/p-1`, blog, true);
  assert.deepEqual(hidden.reads, [], "a hidden author's blog is not read");
  assert.equal(hidden.card.innerHTML, hidden.html);
});

test("orto: #fblog= and generic cards are not filled; a bare site address is not a blog key", () => {
  const fblog = ortoCard(`#fblog=${encodeB64u(JSON.stringify({ id: "p", title: "Old link", content: "c", author: "scobru" }))}`);
  assert.ok(fblog.includes("Old link") && !fblog.includes("data-blog"));
  assert.ok(ortoBlogKey(ORTO_SITE), "well-formed: 32 bytes like any key");
  for (const s of [ORTO_SITE, `freenet:${ORTO_SITE}`, `look: ${ORTO}`]) {
    const card = ortoCard(s);
    assert.ok(card.includes("Orto Workspace &amp; Blog") && !card.includes("data-blog"), s);
  }
});

test("orto: parseOrtoVaultPosts parses public posts from vault state", () => {
  const vault = {
    updated_at: 1730790000000,
    records: {
      "posts:p-1": {
        data: JSON.stringify({ id: "p-1", title: "First Post", content: "Hello world", authorAlias: "alice", createdAt: 100 }),
        updated_at: 100,
        deleted: false,
      },
      "posts:p-2": {
        data: JSON.stringify({ id: "p-2", title: "Second Post", content: "More updates", authorAlias: "alice", createdAt: 200 }),
        updated_at: 200,
        deleted: false,
      },
      "posts:p-deleted": {
        data: JSON.stringify({ id: "p-deleted", title: "Old Post" }),
        updated_at: 150,
        deleted: true,
      },
      "notes:n-1": {
        data: "encrypted-ciphertext",
        updated_at: 150,
      },
    },
  };
  const bytes = new TextEncoder().encode(JSON.stringify(vault));
  const posts = parseOrtoVaultPosts(bytes);
  assert.equal(posts.length, 2);
  assert.equal(posts[0].id, "p-2"); // Newest first
  assert.equal(posts[0].title, "Second Post");
  assert.equal(posts[1].id, "p-1");
  assert.equal(posts[1].title, "First Post");
});

