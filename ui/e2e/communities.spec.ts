import { test, expect, type Locator, type Page } from "./offline.ts";

// The r/slug page (TASK-041): a thread posted there is published, and a stranger's thread card has Hide and Report.
// Offline: publishPost keeps the post in the local feed, putMedia keeps the image bytes locally.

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

/** The on-device scanner model can't run in the e2e build (fail closed = every image refused): serve a moderation.ts
 *  whose analyzeImageFile returns `score`. e2e only; the production gate is untouched. */
async function stubScan(page: Page, score: number) {
  await page.route(/\/src\/moderation\.ts(\?.*)?$/, async (route) => {
    const res = await route.fetch();
    const body = (await res.text()).replace(
      "export async function analyzeImageFile(",
      `export async function analyzeImageFile() { return { isNSFW: ${score} >= 0.5, score: ${score}, label: "stub" }; }\nasync function realAnalyzeImageFile(`,
    );
    await route.fulfill({ response: res, body });
  });
}

const hex = () => Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
const tagOf = () => Math.random().toString(36).slice(2, 8).replace(/\d/g, "x");

async function openRadicaCommunity(page: Page) {
  await page.click("#open-communities-btn");
  await page.locator("#reddit-post-comm-select").selectOption("c_radica");
}

/** Posts in my local feed (where publishPost saves them offline) whose caption has `tag`. */
async function localPostsWith(page: Page, tag: string) {
  return page.evaluate(async (tag) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; getFeed(pk: string): Promise<{ posts: Record<string, { caption: string; media_uri?: string }> }> };
    return Object.values((await f.getFeed(f.me)).posts).filter((p) => p.caption.includes(tag));
  }, tag);
}

test("a thread posted from an r/ page is published and shown once", async ({ page }) => {
  await signIn(page);
  await openRadicaCommunity(page);
  const tag = tagOf();
  await page.fill("#reddit-post-title", `rail thread ${tag}`);
  await page.click("#reddit-publish-btn");
  await expect(page.locator(".reddit-post-card", { hasText: tag })).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(() => localPostsWith(page, tag).then((p) => p.length), { timeout: 10_000 }).toBe(1);
});

// a 1x1 PNG
const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("a thread with an image posted from an r/ page carries the uploaded media", async ({ page }) => {
  await stubScan(page, 0.1);
  await signIn(page);
  await openRadicaCommunity(page);
  const tag = tagOf();
  await page.setInputFiles("#reddit-post-file", { name: "dot.png", mimeType: "image/png", buffer: png });
  await page.fill("#reddit-post-title", `rail image ${tag}`);
  await expect(page.locator("#reddit-publish-btn")).toBeEnabled({ timeout: 20_000 });
  await page.click("#reddit-publish-btn");
  await expect(page.locator(".reddit-post-card", { hasText: tag })).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(async () => (await localPostsWith(page, tag))[0]?.media_uri ?? "", { timeout: 10_000 }).toMatch(/^radica-media:[0-9a-f]{64}$/);
});

test("a flagged image is refused in the r/ composer and removed from the box", async ({ page }) => {
  await stubScan(page, 0.95);
  await signIn(page);
  await openRadicaCommunity(page);
  await page.setInputFiles("#reddit-post-file", { name: "dot.png", mimeType: "image/png", buffer: png });
  await expect(page.getByText("Image flagged for adult content.")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator("#reddit-post-preview")).toBeHidden();
  await expect(page.locator("#reddit-post-file")).toHaveValue("");
});

test("a stranger's thread card has Hide (drops it at once) and Report (asks why)", async ({ page }) => {
  await signIn(page);
  const ts = Date.now() - 60_000;
  const [gone, kept] = [tagOf(), tagOf()];
  for (const [id, tag] of [[`post_${ts}_aaaaaa`, gone], [`post_${ts + 1}_bbbbbb`, kept]] as const) {
    await page.evaluate(async (p) => {
      const { freenet } = await import("/src/freenet.ts");
      (freenet as unknown as { handlePeerEvent(d: unknown): void }).handlePeerEvent({ type: "post", post: p });
    }, { id, author: hex(), category: "thought", caption: `stranger thread ${tag}`, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {}, community_id: "c_radica" });
  }
  await openRadicaCommunity(page);

  const goneCard = page.locator(".reddit-post-card", { hasText: gone });
  await goneCard.locator('[data-raction="hide-author"]').click({ timeout: 20_000 });
  await expect(goneCard).toHaveCount(0);

  const keptCard = page.locator(".reddit-post-card", { hasText: kept });
  await keptCard.locator('[data-raction="report"]').click();
  await expect(page.locator("[data-dialog-ok]")).toBeVisible();
});

/** The address of my local post with `tag`, as Share copies it. */
async function postLink(page: Page, tag: string) {
  return page.evaluate(async (tag) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; getFeed(pk: string): Promise<{ posts: Record<string, { id: string; caption: string }> }> };
    const post = Object.values((await f.getFeed(f.me)).posts).find((p) => p.caption.includes(tag))!;
    return `${location.origin}/#post=${post.id}&author=${f.me}`;
  }, tag);
}

test("a post link in a comment opens the post in the feed, from Communities and from the single post", async ({ page, context }) => {
  await signIn(page);
  await openRadicaCommunity(page);
  const tag = tagOf();
  await page.fill("#reddit-post-title", `link thread ${tag}`);
  await page.click("#reddit-publish-btn");
  const thread = page.locator(".reddit-post-card", { hasText: tag });
  await expect(thread).toHaveCount(1, { timeout: 30_000 });
  await expect.poll(() => localPostsWith(page, tag).then((p) => p.length), { timeout: 10_000 }).toBe(1);
  const link = await postLink(page, tag);

  await thread.locator('[data-raction="toggle-comments"]').click();
  await thread.locator(".comment-input").fill(`see [this post](${link})`);
  await thread.locator(".comment-input").press("Enter");
  await thread.locator(".reddit-comment-body a.post-link", { hasText: "this post" }).click({ timeout: 20_000 });
  await expect(page.locator("#communities-modal")).toBeHidden();
  const card = page.locator("#feed-view .gram-card", { hasText: tag });
  await expect(card).toBeVisible({ timeout: 20_000 });

  await page.click("#open-communities-btn");
  await thread.locator('.reddit-footer-btn[data-raction="open-single"]').click();
  const modal = page.locator("#single-post-modal");
  await modal.locator(".comment-text a.post-link", { hasText: "this post" }).click({ timeout: 20_000 });
  await expect(modal).toBeHidden();
  await expect(card).toBeVisible({ timeout: 20_000 });
  expect(context.pages()).toHaveLength(1);
});

test("a long word in a feed comment wraps inside the card", async ({ page }) => {
  await signIn(page);
  const tag = tagOf();
  await page.fill("#post-caption", `long word ${tag}`);
  await page.getByRole("button", { name: "Plant post" }).click();
  const card = page.locator("#feed-view .gram-card", { hasText: tag }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.locator(".comment-input").fill("w".repeat(200));
  await card.locator(".comment-input").press("Enter");
  await expect(card.locator(".comment-text", { hasText: "wwww" })).toBeVisible({ timeout: 15_000 });
  const { scroll, client } = await card.locator(".comments-list").evaluate((el) => ({ scroll: el.scrollWidth, client: el.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client);
});

test("the reply bar shows links and mentions by name, and masks bad words", async ({ page }) => {
  await signIn(page);
  const tag = tagOf();
  await page.fill("#post-caption", `reply bar ${tag}`);
  await page.getByRole("button", { name: "Plant post" }).click();
  const card = page.locator("#feed-view .gram-card", { hasText: tag }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await card.locator(".comment-input").fill(`fuck @${hex()} [the docs](https://example.org/guide)`);
  await card.locator(".comment-input").press("Enter");
  const comment = card.locator(".comment-item", { hasText: "the docs" });
  await expect(comment.locator(".comment-edit-btn")).toBeVisible({ timeout: 20_000 }); // once the real comment is back
  const mention = await comment.locator(".mention").innerText(); // "@Name"
  await comment.locator(".comment-reply-btn").click();
  const bar = card.locator(".comment-reply-banner-text");
  await expect(bar).toContainText(`**** ${mention} the docs`);
  await expect(bar).not.toContainText(/fuck|example\.org|[0-9a-f]{64}/);
});

test("pressing Reply keeps the comment being written, in the feed, on a single post and in Communities", async ({ page }) => {
  await signIn(page);
  await openRadicaCommunity(page);
  const tag = tagOf();
  await page.fill("#reddit-post-title", `draft ${tag}`);
  await page.click("#reddit-publish-btn");

  /** Type, press Reply, cancel the reply: the text stays each time, and Reply puts the caret in this page's box. */
  const keeps = async (card: Locator, text: string) => {
    const box = card.locator(".comment-input");
    await box.fill(text);
    await card.locator(".comment-reply-btn").first().click();
    await expect(card.locator(".comment-reply-banner")).toBeVisible();
    await expect(box).toHaveValue(text);
    await expect(box).toBeFocused();
    await card.locator(".comment-reply-cancel").click();
    await expect(card.locator(".comment-reply-banner")).toHaveCount(0);
    await expect(box).toHaveValue(text);
  };

  const thread = page.locator(".reddit-post-card", { hasText: tag });
  await expect(thread).toHaveCount(1, { timeout: 30_000 });
  if (!(await thread.locator(".comment-input").count())) await thread.locator('[data-raction="comments"], [data-raction="toggle-comments"]').first().click();
  await thread.locator(".comment-input").fill("parent comment");
  await thread.locator(".comment-input").press("Enter");
  await expect(thread.locator(".comment-edit-btn").first()).toBeVisible({ timeout: 20_000 }); // once the real comment is back
  await expect(thread.locator(".comment-input")).toHaveValue("");
  await keeps(thread, "rail draft");

  await page.click("#rail-home-btn");
  const card = page.locator("#feed-view .gram-card", { hasText: tag }).first();
  await expect(card).toBeVisible();
  await keeps(card, "feed draft");

  await card.locator(".open-single-post-trigger, .open-single-post-btn").first().click();
  const single = page.locator("#single-post-modal");
  await keeps(single, "single draft");
  await expect(card.locator(".comment-input")).toHaveValue("feed draft"); // each page keeps its own text

  // the draft is still sent, as a reply
  await single.locator(".comment-reply-btn").first().click();
  await page.waitForTimeout(1000); // a comment sent within a second of the last one is ignored
  await single.locator(".comment-input").press("Enter");
  await expect(single.locator(".comment-item.is-reply", { hasText: "single draft" })).toBeVisible({ timeout: 15_000 });
  await expect(single.locator(".comment-input")).toHaveValue("");
});
