import * as ed from "@noble/ed25519";
import { postMsg3 } from "../src/crypto.ts";
import { test, expect } from "./offline.ts";

// A post holding only an article's link shows the article's real title, from the payload behind the hash (TASK-155).
// No node: the post comes in as a peer's event, the payload from a fake getMedia.
test("a post with only an article link shows its title in the feed, on the profile and in Articles", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.getByRole("button", { name: "Create New Keypair" });
  await expect(guestSignIn.or(createKey)).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");

  const secret = ed.utils.randomPrivateKey();
  const author = ed.etc.bytesToHex(await ed.getPublicKeyAsync(secret));
  const post = async (hash: string, timestamp: number) => {
    const fields = { id: `post_${timestamp}_aaaaaa`, author, category: "thought" as const, caption: `radica-article:${hash}`, media_uri: "", community_id: "", location: "", event_date: "", is_nsfw: false, timestamp };
    const sig = ed.etc.bytesToHex(await ed.signAsync(new TextEncoder().encode(postMsg3(fields)), secret));
    return { ...fields, v: 3, sig, likes: {}, comments: {} };
  };
  const TS = Date.UTC(2026, 10, 1); // before readers check the anti-bot proof (POST_POW_SINCE)
  const inFeed = await post("ab".repeat(32), TS);
  const inList = await post("cd".repeat(32), TS + 1000); // held back until Articles is open

  await page.evaluate(async ({ posts, author, held }) => {
    const { freenet } = await import("/src/freenet.ts");
    const w = window as unknown as { asked: string[]; sendHeld: () => void };
    w.asked = [];
    const gate = new Promise<void>((r) => (w.sendHeld = r));
    const app = freenet as unknown as { getMedia(h: string): Promise<Uint8Array | null>; handlePeerEvent(d: unknown): void };
    Object.defineProperty(freenet, "isNodeOnline", { get: () => true });
    app.getMedia = async (hash) => {
      w.asked.push(hash);
      if (hash === held) await gate;
      const title = hash === held ? "Second stack" : "A stack of paper, no server";
      return new TextEncoder().encode(JSON.stringify({ v: 1, title, subtitle: "On paper", body: "Hello", tags: ["paper"], readingMinutes: 7, publishedAt: 1, author }));
    };
    localStorage.setItem(`freenet_feed_${author}`, JSON.stringify({ owner: author, posts: Object.fromEntries(posts.map((p) => [p.id, p])) }));
    for (const p of posts) app.handlePeerEvent({ type: "post", post: p });
  }, { posts: [inFeed, inList], author, held: "cd".repeat(32) });

  const card = page.locator(`#card-${inFeed.id}`);
  await expect(card.locator(".article-feed-card-title")).toHaveText("A stack of paper, no server", { timeout: 20_000 });
  await expect(card.locator(".article-feed-card-sub")).toHaveText("On paper");
  await expect(card.locator(".article-tag-pill")).toHaveText("#paper");
  await expect(card.locator(".article-read-time")).toContainText("7 min");
  await expect(page.locator(`#card-${inList.id} .article-feed-card-title`)).toHaveText("Untitled Article");

  await card.locator(".gram-author-name").click();
  const profile = page.locator("#user-profile-modal");
  await profile.locator('#uview-tabs [data-tab="articles"]').click();
  await expect(profile.locator(".article-feed-card-title", { hasText: "A stack of paper, no server" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.click("#open-articles-btn");
  const titles = page.locator("#articles-grid .article-list-card-title");
  await expect(titles).toHaveText(["Untitled Article", "A stack of paper, no server"], { timeout: 20_000 });
  const open = page.locator("#articles-grid .article-open-btn").last();
  await page.setViewportSize({ width: 1280, height: 300 });
  await open.focus();
  const scrollY = await page.evaluate(() => window.scrollY);
  expect(scrollY).toBeGreaterThan(0);
  await page.evaluate(() => (window as unknown as { sendHeld: () => void }).sendHeld());
  await expect(titles).toHaveText(["Second stack", "A stack of paper, no server"]);
  await expect(open).toBeFocused(); // the redraw keeps the reader's place
  expect(await page.evaluate(() => window.scrollY)).toBe(scrollY);
  await page.fill("#articles-search-input", "second");
  await expect(titles).toHaveText(["Second stack"]);
  expect(await page.evaluate(() => (window as unknown as { asked: string[] }).asked.sort())).toEqual(["ab".repeat(32), "cd".repeat(32)]); // each once
});
