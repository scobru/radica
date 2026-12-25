import * as ed from "@noble/ed25519";
import { postMsg3 } from "../src/crypto.ts";
import { ortoBlogHref } from "../src/orto.ts";
import { test, expect, type Page } from "./offline.ts";

// Orto blogs read from Freenet (TASK-141): the card of a #blog= link, and the blog on a profile. No node: the post comes
// in as a peer's event and `ortoBlogAt` is faked.

async function signIn(page: Page) {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.getByRole("button", { name: "Create New Keypair" });
  await expect(guestSignIn.or(createKey)).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

const KEY = "5jQAw8QEzaWvC1ZZKnjQwgv7dtCZ9X8vHjTheCRBBygN";
const HEX = "464b576da4cc5bcf31febd41a863ac251d04024c19f1786b24ca6620a0cce53b";

/** A stranger's signed post with `caption`, as a peer sends it. Every blog but KEY's is the stranger's own. */
async function receivePost(page: Page, caption: string, community_id = "") {
  const secret = ed.utils.randomPrivateKey();
  const author = ed.etc.bytesToHex(await ed.getPublicKeyAsync(secret));
  const timestamp = Date.UTC(2026, 10, 1); // before readers check the anti-bot proof (POST_POW_SINCE)
  const id = `post_${timestamp}_${author.slice(0, 6)}`;
  const fields = { id, author, category: "thought" as const, caption, media_uri: "", community_id, location: "", event_date: "", is_nsfw: false, timestamp };
  const sig = ed.etc.bytesToHex(await ed.signAsync(new TextEncoder().encode(postMsg3(fields)), secret));
  await page.evaluate(async ({ post, HEX, KEY }) => {
    const { freenet } = await import("/src/freenet.ts");
    const w = window as unknown as { reads: string[]; ownBlog: Promise<void>; sendOwnBlog: () => void };
    w.reads = [];
    w.ownBlog = new Promise((r) => (w.sendOwnBlog = r));
    const app = freenet as unknown as { ortoBlogAt(hex: string): Promise<unknown>; handlePeerEvent(d: unknown): void };
    app.ortoBlogAt = async (hex) => {
      w.reads.push(hex);
      if (hex !== HEX) {
        await w.ownBlog;
        return { title: "own blog", key: KEY, posts: [{ id: "own", title: "Own persona post", content: "" }] };
      }
      return { title: "scobru", key: KEY, posts: [{ id: "p 1", title: "Links on freenet", content: "Some **shit** links" }, { id: "p2", title: "Hello", content: "" }] };
    };
    localStorage.setItem(`freenet_feed_${post.author}`, JSON.stringify({ owner: post.author, posts: { [post.id]: post } }));
    app.handlePeerEvent({ type: "post", post });
  }, { post: { ...fields, v: 3, sig, likes: {}, comments: {} }, HEX, KEY });
  return { author, card: page.locator(`#card-${id}`) };
}

const reads = (page: Page) => page.evaluate(() => (window as unknown as { reads: string[] }).reads);

test("a #blog= link shows the post's title and excerpt in the feed, the single post and communities", async ({ page }) => {
  await signIn(page);
  const { card } = await receivePost(page, `read this #blog=${KEY}/p%201`);
  const filled = async (at: ReturnType<Page["locator"]>) => {
    const orto = at.locator(".orto-card");
    await expect(orto.locator(".blog-embed-title")).toHaveText("Links on freenet", { timeout: 20_000 });
    await expect(orto.locator(".blog-embed-sitename")).toHaveText("scobru");
    await expect(orto.locator(".blog-embed-excerpt")).toHaveText(/^Some \S+ links$/);
    await expect(orto).not.toContainText("shit"); // the reader's bad words setting is on by default
    expect(await orto.locator(".blog-embed-title").getAttribute("href")).toContain(ortoBlogHref("", KEY, "p 1"));
  };
  await filled(card);
  await card.locator(".open-single-post-trigger").click();
  await filled(page.locator("#single-post-body"));
  await page.click("#single-post-close-btn");
  await receivePost(page, `and this #blog=${KEY}/p%201`, "c_radica"); // a community's posts are in the feed only once joined
  await page.click("#open-communities-btn");
  await page.locator("#reddit-post-comm-select").selectOption("c_radica");
  await filled(page.locator(".reddit-post-card", { hasText: "and this" }));
});

test("the blog of a hidden author is not read: the card stays a plain link", async ({ page }) => {
  await signIn(page);
  await page.evaluate((hex) => localStorage.setItem("radica_hidden_users", JSON.stringify([hex])), HEX);
  const { card } = await receivePost(page, `read this #blog=${KEY}/p%201`);
  await expect(card.locator(".orto-card .blog-embed-title")).toHaveText("Post on Orto", { timeout: 20_000 });
  expect(await reads(page)).toEqual([]);
});

test("a profile shows the blog its owner chose, also when their own persona's blog arrives later", async ({ page }) => {
  await signIn(page);
  const { author, card } = await receivePost(page, "hello from a stranger");
  await page.evaluate(async ({ author, KEY }) => {
    const { freenet } = await import("/src/freenet.ts");
    const app = freenet as unknown as { refreshLog(name: string, ...a: unknown[]): Promise<void> };
    const real = app.refreshLog.bind(freenet);
    app.refreshLog = async (name, ...a) => {
      if (name !== `orto/${author}`) return real(name, ...a);
      const entry = { author, id: "o1", ts: 1, sig: "s", body: JSON.stringify({ type: "blog", url: KEY }) };
      localStorage.setItem(`freenet_log_${name}`, JSON.stringify({ [`${author}:o1`]: entry }));
    };
  }, { author, KEY });
  await card.locator(".gram-author-name").click();
  const blog = page.locator("#uview-orto-blog");
  await expect(blog.locator(".link-card-title")).toHaveText("scobru", { timeout: 20_000 });
  expect(await reads(page)).toEqual([author, HEX]); // the persona's read had started and still waits
  await page.evaluate(() => (window as unknown as { sendOwnBlog: () => void }).sendOwnBlog());
  await page.waitForTimeout(300); // give a wrong redraw time to show
  await expect(blog.locator(".link-card-title")).toHaveText("scobru");
  await expect(blog.locator(".blog-card-pages a")).toHaveText(["Links on freenet", "Hello"]);
  expect(await blog.locator(".blog-card-pages a").first().getAttribute("href")).toContain(ortoBlogHref("", KEY, "p 1"));
  expect(await blog.locator(".blog-card-open").getAttribute("href")).toContain(ortoBlogHref("", KEY));
});
