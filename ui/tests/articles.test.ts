import { test } from "node:test";
import assert from "node:assert/strict";
import {
  articleMissingNote,
  buildNewsletterEmail,
  cacheArticlePayload,
  countWords,
  deleteArticleDraft,
  estimateReadingMinutes,
  extractArticleTags,
  fillBareArticle,
  formatArticlePostCaption,
  getCachedArticlePayload,
  isArticlePost,
  loadArticleDrafts,
  parseArticleCaption,
  parseArticlePayload,
  renderArticleFeedCardHtml,
  renderArticleMarkdown,
  resolveArticleCoverUri,
  resolveArticlePost,
  saveArticleDraft,
  serializeArticlePayload,
  type ArticlePayload,
  type StorageLike,
} from "../src/articles.ts";
import { setMaskBadWords } from "../src/caption.ts";
import { safeStorage } from "../src/storage.ts";

function memStore(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
  };
}

const PUBKEY = "a".repeat(64);
const HASH = "b".repeat(64);

test("articles: word count and reading time calculation", () => {
  assert.equal(countWords(""), 0);
  assert.equal(estimateReadingMinutes(""), 1);

  const words450 = Array.from({ length: 450 }, (_, i) => `word${i}`).join(" ");
  assert.equal(countWords(words450), 450);
  assert.equal(estimateReadingMinutes(words450, 200), 3);
});

test("articles: extractArticleTags normalizes, deduplicates, and caps at 6", () => {
  const tags = extractArticleTags("#Freenet, privacy, TECH, #freenet, p2p, web3, decentral, extra");
  assert.deepEqual(tags, ["freenet", "privacy", "tech", "p2p", "web3", "decentral"]);
});

test("articles: serializeArticlePayload and parseArticlePayload round-trip", () => {
  const payload: ArticlePayload = {
    v: 1,
    title: "Decentralized Publishing",
    subtitle: "Why Freenet changes everything",
    body: "# Intro\n\nHello **world**.",
    tags: ["freenet", "essays"],
    readingMinutes: 2,
    publishedAt: 1700000000000,
    author: PUBKEY,
  };
  const bytes = serializeArticlePayload(payload);
  const parsed = parseArticlePayload(bytes);
  assert.deepEqual(parsed, payload);

  // Rejects invalid payloads
  assert.equal(parseArticlePayload(new TextEncoder().encode("{}")), null);
  assert.equal(parseArticlePayload(new TextEncoder().encode(JSON.stringify({ ...payload, v: 2 }))), null);
  assert.equal(parseArticlePayload(new TextEncoder().encode(JSON.stringify({ ...payload, author: "short" }))), null);

  // Preserves editedAt and coverRemoved on edited articles
  const edited: ArticlePayload = {
    ...payload,
    editedAt: 1700000100000,
    coverRemoved: true,
  };
  const editedParsed = parseArticlePayload(serializeArticlePayload(edited));
  assert.deepEqual(editedParsed, edited);
  assert.equal(resolveArticleCoverUri(editedParsed, "freenet-media:abc"), undefined);
  assert.equal(resolveArticleCoverUri({ coverUri: "freenet-media:new" }, "freenet-media:old"), "freenet-media:new");
  assert.equal(resolveArticleCoverUri(null, "freenet-media:old"), "freenet-media:old");
});

test("articles: formatArticlePostCaption and parseArticleCaption round-trip", () => {
  const caption = formatArticlePostCaption({
    title: "Zero-Server Newsletters",
    subtitle: "Substack meets post-quantum mail",
    readingMinutes: 4,
    tags: ["freenet", "mail"],
    hash: HASH,
  });
  assert.equal(isArticlePost({ caption }), true);
  assert.equal(isArticlePost({ caption: "Just a regular thought" }), false);

  const ref = parseArticleCaption(caption);
  assert.ok(ref);
  assert.equal(ref.hash, HASH);
  assert.equal(ref.title, "Zero-Server Newsletters");
  assert.equal(ref.subtitle, "Substack meets post-quantum mail");
  assert.equal(ref.readingMinutes, 4);
  assert.deepEqual(ref.tags, ["freenet", "mail"]);
});

test("articles: renderArticleMarkdown renders rich Markdown and blocks XSS", () => {
  const md = [
    "# Main Title",
    "",
    "Paragraph with **bold**, *italic*, `inline`, and [safe](https://freenet.org) and [bad](javascript:alert(1)).",
    "",
    "> Quoted insight",
    "",
    "- Item one",
    "- Item two",
    "",
    "```ts",
    "const x = '<script>alert(1)</script>';",
    "```",
  ].join("\n");

  const html = renderArticleMarkdown(md);
  assert.match(html, /<h1 class="article-h1">Main Title<\/h1>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<code class="article-inline-code">inline<\/code>/);
  assert.match(html, /<a href="https:\/\/freenet\.org" class="article-md-link" target="_blank" rel="noopener noreferrer">safe<\/a>/);
  assert.doesNotMatch(html, /javascript:/i);
  assert.match(html, /<blockquote class="article-quote">Quoted insight<\/blockquote>/);
  assert.match(html, /<ul class="article-ul"><li>Item one<\/li><li>Item two<\/li><\/ul>/);
  assert.doesNotMatch(html, /<script>/);
});

test("articles: drafts persistence and article cache", () => {
  const store = memStore();
  saveArticleDraft(PUBKEY, { id: "d1", title: "Draft 1", subtitle: "", body: "Body 1", tags: ["a"], updatedAt: 100 }, store);
  saveArticleDraft(PUBKEY, { id: "d2", title: "Draft 2", subtitle: "Sub", body: "Body 2", tags: [], updatedAt: 200 }, store);
  const loaded = loadArticleDrafts(PUBKEY, store);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].id, "d2"); // sorted newest first

  const afterDel = deleteArticleDraft(PUBKEY, "d2", store);
  assert.equal(afterDel.length, 1);
  assert.equal(afterDel[0].id, "d1");

  const payload: ArticlePayload = {
    v: 1,
    title: "Cached",
    subtitle: "",
    body: "Hello",
    tags: [],
    readingMinutes: 1,
    publishedAt: 123,
    author: PUBKEY,
  };
  cacheArticlePayload(HASH, payload, store);
  assert.deepEqual(getCachedArticlePayload(HASH, store), payload);
});

test("articles: buildNewsletterEmail and renderArticleFeedCardHtml", () => {
  const email = buildNewsletterEmail({
    title: "Issue #1",
    subtitle: "Welcome to Radica",
    body: "# Hello\n\nThis is **our** first newsletter.",
    readingMinutes: 3,
    authorName: "Alice",
    permalink: "http://127.0.0.1:7509/#article=p1&author=" + PUBKEY,
  });
  assert.equal(email.subject, "[Newsletter] Issue #1");
  assert.match(email.content, /By Alice · 3 min read/);
  assert.match(email.content, /#article=p1&author=/);

  const cardHtml = renderArticleFeedCardHtml(
    { id: "p1", author: PUBKEY, caption: "", timestamp: 123 },
    { hash: HASH, title: "Issue #1", subtitle: "Welcome", readingMinutes: 3, tags: ["news"] }
  );
  assert.match(cardHtml, /article-feed-card/);
  assert.match(cardHtml, /Issue #1/);
  assert.match(cardHtml, /3 min read/);
  assert.match(cardHtml, /#news/);
});

// A permalink opened in a fresh session finds no loaded posts: the reader must ask the author's feed instead of
// showing "Untitled Article" with an empty hash.
test("articles: a permalink resolves its post from the author's feed when none is loaded", async () => {
  const post = { id: "p1", author: "a".repeat(64), caption: "x" } as never;
  const calls: string[] = [];
  const feed = async (author: string, id: string) => (calls.push(`${author}:${id}`), id === "p1" ? post : null);

  assert.equal(await resolveArticlePost([post], "a".repeat(64), "p1", feed), post); // loaded: the feed is not asked
  assert.equal(calls.length, 0);
  assert.equal(await resolveArticlePost([], "a".repeat(64), "p1", feed), post); // fresh session: asked
  assert.equal(calls.length, 1);
  assert.equal(await resolveArticlePost([], "a".repeat(64), "nope", feed), null); // not there at all
  assert.equal(await resolveArticlePost([], "a".repeat(64), "p1"), null); // no lookup available
  assert.equal(await resolveArticlePost([], "b".repeat(64), "p1", async () => { throw new Error("offline"); }), null); // a failing lookup is "not found"
  // a post by someone else with the same id is not this article
  assert.equal(await resolveArticlePost([{ id: "p1", author: "c".repeat(64) } as never], "a".repeat(64), "p1"), null);
});

test("articles: the missing-body note tells not-found from still-propagating", () => {
  assert.match(articleMissingNote(""), /could not be found/);
  assert.doesNotMatch(articleMissingNote(""), /propagating|<code>/);
  assert.match(articleMissingNote("abcdef0123456789"), /still propagating.*<code>abcdef012345…<\/code>/);
  assert.doesNotMatch(articleMissingNote('"><img src=x>'), /<img/); // the hash is escaped
});

// TASK-155: a caption holding only the link has no title; the card takes it from the payload. A new hash per case: what is known of a hash is module state.
let nextHash = 1;
const newHash = () => (nextHash++).toString(16).padStart(64, "0");
const payloadOf = (p: Partial<ArticlePayload> = {}): ArticlePayload => ({
  v: 1, title: "Real title", subtitle: "Real subtitle", body: "Hello", tags: ["paper", "p2p"], readingMinutes: 7, publishedAt: 1, author: PUBKEY, ...p,
});
const cardOf = (caption: string) => renderArticleFeedCardHtml({ id: "p1", author: PUBKEY, caption, timestamp: 1 }, parseArticleCaption(caption)!);

for (const [where, captionOf, title, subtitle] of [
  ["alone", (tok: string) => tok, "Untitled Article", ""],
  ["after text on its line", (tok: string) => `my new article ${tok}`, "my new article", ""],
  ["before text on its line", (tok: string) => `${tok} my new article`, "my new article", ""],
  ["under a line of text", (tok: string) => `my new article\nread it\n\n${tok}`, "my new article", "read it"],
] as const) {
  test(`articles: a link ${where} shows the payload's title once known`, () => {
    const hash = newHash();
    const caption = captionOf(`radica-article:${hash}`);
    assert.deepEqual(parseArticleCaption(caption), { hash, title, subtitle, readingMinutes: 1, tags: [], bare: true, pending: true });
    assert.match(cardOf(caption), / data-article-bare>/);
    cacheArticlePayload(hash, payloadOf());
    assert.deepEqual(parseArticleCaption(caption), { hash, title: "Real title", subtitle: "Real subtitle", readingMinutes: 7, tags: ["paper", "p2p"], bare: true });
    assert.doesNotMatch(cardOf(caption), /data-article-bare/);
  });
}

test("articles: a composer caption is never bare, and keeps its own text beside a cached payload", () => {
  const hash = newHash();
  const caption = formatArticlePostCaption({ title: "Shit happens", subtitle: "Sub", readingMinutes: 4, tags: ["mail"], hash });
  const ref = { hash, title: "Shit happens", subtitle: "Sub", readingMinutes: 4, tags: ["mail"] };
  assert.deepEqual(parseArticleCaption(caption), ref);
  cacheArticlePayload(hash, payloadOf());
  assert.deepEqual(parseArticleCaption(caption), ref);
  assert.match(cardOf(caption), />Shit happens</); // masking is on by default, for bare links only
});

test("articles: fillBareArticle fetches a hash once and stores nothing", async () => {
  const hash = newHash();
  let calls = 0;
  const get = async () => (calls++, serializeArticlePayload(payloadOf()));
  assert.deepEqual(await Promise.all([fillBareArticle(hash, get), fillBareArticle(hash, get)]), [true, true]);
  assert.equal(await fillBareArticle(hash, get), true);
  assert.equal(calls, 1);
  assert.equal(parseArticleCaption(`radica-article:${hash}`)!.title, "Real title");
  assert.equal(safeStorage.getItem(`radica_article_cache_${hash}`), null);
});

for (const [what, answer] of [
  ["no bytes", async () => null],
  ["a rejection", async () => { throw new Error("timeout"); }],
  ["invalid bytes", async () => new TextEncoder().encode("{}")],
] as const) {
  test(`articles: ${what} is not asked again, and a payload cached later is used`, async () => {
    const hash = newHash();
    let calls = 0;
    const get = () => (calls++, answer());
    assert.equal(await fillBareArticle(hash, get), false);
    assert.equal(await fillBareArticle(hash, get), false);
    assert.equal(calls, 1);
    assert.equal(parseArticleCaption(`radica-article:${hash}`)!.pending, true);
    cacheArticlePayload(hash, payloadOf());
    assert.equal(parseArticleCaption(`radica-article:${hash}`)!.title, "Real title");
  });
}

test("articles: a payload's card text is clamped, escaped and masked", async (t) => {
  const card = async (p: Partial<ArticlePayload>) => {
    const hash = newHash();
    await fillBareArticle(hash, async () => serializeArticlePayload(payloadOf(p)));
    return `radica-article:${hash}`;
  };
  const long = parseArticleCaption(await card({ title: "t".repeat(500), subtitle: "s".repeat(500), tags: ["#Odd Tag!", "x".repeat(400)] }))!;
  assert.equal(long.title.length, 160);
  assert.equal(long.subtitle.length, 280);
  assert.deepEqual(long.tags, ["odd", "tag", "x".repeat(290)]); // 300 characters in all, separators included

  const evil = "<script>alert(1)</script>";
  assert.doesNotMatch(cardOf(await card({ title: evil, subtitle: evil, tags: [evil] })), /<script/i);

  const rude = await card({ title: "Shit happens", subtitle: "holy shit", tags: ["shit"] });
  assert.doesNotMatch(cardOf(rude), /shit/i); // on by default
  setMaskBadWords(false);
  t.after(() => setMaskBadWords(true));
  assert.equal(cardOf(rude).match(/shit/gi)!.length, 3);
});

test("articles: a failed fill is tried again after a minute, not before", async (ctx) => {
  ctx.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const hash = "7e".repeat(32);
  let calls = 0;
  const miss = async () => (calls++, null);
  assert.equal(await fillBareArticle(hash, miss), false);
  ctx.mock.timers.tick(59_000);
  assert.equal(await fillBareArticle(hash, miss), false);
  assert.equal(calls, 1);
  ctx.mock.timers.tick(1_000);
  await Promise.all([fillBareArticle(hash, miss), fillBareArticle(hash, miss)]);
  assert.equal(calls, 2);
});
