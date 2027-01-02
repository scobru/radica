import { test, expect, type Locator, type Page } from "./offline.ts";

// TASK-188: a saved post kept the outlined bookmark; only its thin line changed, to the colour it also has on hover.
// TASK-189: a save made while the post was being published was lost, and one on a post opened from a profile did nothing.

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("radica_ui_layout", "modern"));
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

/** The bookmark as drawn with the pointer elsewhere: hovering gives an unsaved one the accent colour too. */
async function expectSaved(page: Page, button: Locator, saved: boolean) {
  await page.mouse.move(0, 0);
  const look = () => button.evaluate((b) => {
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: "color: var(--primary)" }));
    const primary = getComputedStyle(probe).color;
    probe.remove();
    const icon = getComputedStyle(b.querySelector("svg path")!);
    return { filled: icon.fill === primary, outline: icon.fill === "none", accent: icon.stroke === primary };
  });
  await expect.poll(look).toEqual({ filled: saved, outline: !saved, accent: saved });
}

/** The card is first drawn with a temporary id: wait for the published post's. */
async function published(quick: Locator) {
  await expect.poll(() => quick.evaluate(async (b) => {
    const { freenet } = await import("/src/freenet.ts" as string);
    return Object.values((await freenet.getFeed(freenet.me)).posts as Record<string, { id: string }>).some((p) => p.id === (b as HTMLElement).dataset.postId);
  }), { timeout: 30_000 }).toBe(true);
}

test("a saved post has a filled bookmark, also after a reload, and an outlined one once unsaved", async ({ page }) => {
  await signIn(page);
  await page.fill("#post-caption", "keep this one");
  await page.locator("#publish-btn").click();
  const card = page.locator("#posts-container .gram-card", { hasText: "keep this one" });
  const quick = card.locator(".ml-quick-save-btn");
  const inMenu = card.locator(".post-more .save-post-btn");
  await published(quick);
  await expectSaved(page, quick, false);
  await expectSaved(page, inMenu, false);

  await quick.click();
  await expectSaved(page, quick, true);
  await expectSaved(page, inMenu, true);

  await page.reload();
  await expect(quick).toBeVisible({ timeout: 30_000 });
  await expectSaved(page, quick, true);

  await card.locator(".post-more summary").click();
  await inMenu.click();
  await expectSaved(page, quick, false);
  await expectSaved(page, inMenu, false);
});

test("Save in Communities fills its bookmark, and empties it again", async ({ page }) => {
  await signIn(page);
  await page.locator("#open-communities-btn").evaluate((b: HTMLElement) => b.click()); // may be behind More
  await page.locator("#reddit-post-comm-select").selectOption("c_radica");
  await page.fill("#reddit-post-title", "keep this thread");
  await page.click("#reddit-publish-btn");
  const save = page.locator(".reddit-post-card", { hasText: "keep this thread" }).locator('[data-raction="save"]');
  await expect(save).toBeVisible({ timeout: 30_000 });
  await expectSaved(page, save, false);
  await save.click();
  await expectSaved(page, save, true);
  await save.click();
  await expectSaved(page, save, false);
});

/** A new post of mine whose publishing waits for `end`. */
async function publishHeld(page: Page, caption: string) {
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts" as string);
    const publish = freenet.publishPost.bind(freenet);
    const gate = new Promise<void>((ok, fail) => Object.assign(window, { endPublish: (works: boolean) => (works ? ok() : fail(new Error("no node"))) }));
    freenet.publishPost = async (...args: unknown[]) => (await gate, publish(...args));
  });
  await page.fill("#post-caption", caption);
  await page.locator("#publish-btn").click();
  const card = page.locator("#posts-container .gram-card", { hasText: caption });
  await expect(card).toBeVisible({ timeout: 30_000 });
  return { card, quick: card.locator(".ml-quick-save-btn"), end: (works: boolean) => page.evaluate((w) => (window as any).endPublish(w), works) };
}

const savedIds = (page: Page) => page.evaluate(async () => {
  const { freenet } = await import("/src/freenet.ts" as string);
  const { savedPosts } = await import("/src/savedPosts.ts" as string);
  return (savedPosts(freenet.me) as { id: string }[]).map((p) => p.id);
});

const myPostIds = (page: Page) => page.evaluate(async () => {
  const { freenet } = await import("/src/freenet.ts" as string);
  return Object.keys((await freenet.getFeed(freenet.me)).posts);
});

test("a save made while the post is being published moves to the published post", async ({ page }) => {
  await signIn(page);
  const { quick, end } = await publishHeld(page, "saved at once");
  const tempId = await quick.getAttribute("data-post-id");
  await quick.click();
  await expectSaved(page, quick, true);
  expect(await savedIds(page)).toEqual([tempId]);

  await end(true);
  await published(quick);
  const id = await quick.getAttribute("data-post-id");
  expect(id).not.toBe(tempId);
  await expectSaved(page, quick, true);
  expect(await savedIds(page)).toEqual([id]);

  await page.reload();
  await expect(quick).toBeVisible({ timeout: 30_000 });
  await expectSaved(page, quick, true);
});

test("a save goes away with the post when publishing fails", async ({ page }) => {
  await signIn(page);
  const { card, quick, end } = await publishHeld(page, "never sent");
  await quick.click();
  await expect(page.locator("#scope-saved-count")).toHaveText("1");
  await end(false);
  await expect(card).toHaveCount(0);
  await expect(page.locator("#scope-saved-count")).toHaveText("0");
  expect(await savedIds(page)).toEqual([]);
});

test("Save works from a menu opened before publishing ended", async ({ page }) => {
  await signIn(page);
  const { card, quick, end } = await publishHeld(page, "menu still open");
  const inMenu = card.locator(".post-more .save-post-btn");
  const tempId = await inMenu.getAttribute("data-post-id");
  await card.locator(".post-more summary").click();
  await end(true);
  await expect.poll(() => myPostIds(page)).toHaveLength(1);
  const [id] = await myPostIds(page);
  expect(await inMenu.getAttribute("data-post-id")).toBe(tempId); // an open menu holds the redraw back
  await inMenu.click();
  await expect.poll(() => savedIds(page)).toEqual([id]);
  await expect(quick).toHaveAttribute("data-post-id", id);
  await expectSaved(page, quick, true);
});

test("Save and Board work on a post opened from a profile, in no list of the feed", async ({ page }) => {
  await signIn(page);
  const author = "b".repeat(64);
  const id = await page.evaluate(async (author) => {
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts" as string);
    const ts = Date.now() - 1000;
    const id = postIdWithPow(ts, await solvePoW(author, ts, POST_POW_BITS));
    const post = { id, author, category: "moment", caption: "far away clip", media_uri: `radica-video:${"a".repeat(64)}:${"c".repeat(64)}:${"d".repeat(64)}`, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} };
    const { freenet } = await import("/src/freenet.ts" as string);
    const getFeed = freenet.getFeed.bind(freenet);
    freenet.getFeed = async (pk: string) => (pk === author ? { owner: author, posts: { [id]: post }, following: [] } : getFeed(pk));
    history.replaceState(history.state, "", `#user=${author}`);
    dispatchEvent(new HashChangeEvent("hashchange", { newURL: location.href }));
    return id;
  }, author);
  await page.locator('#uview-tabs [data-tab="videos"]').click();
  await page.locator(".uview-watch-btn").click();
  const view = page.locator("#single-post-body");
  const quick = view.locator(".ml-quick-save-btn");
  await expect(view).toContainText("far away clip");
  await expect(page.locator(`#posts-container [data-post-id="${id}"]`)).toHaveCount(0);
  expect(await page.evaluate(async (id) => id in (await import("/src/freenet.ts" as string)).freenet.peerCache, id)).toBe(false);

  await quick.click();
  await expectSaved(page, quick, true);
  await expect(view).toContainText("far away clip");
  expect(await savedIds(page)).toEqual([id]);

  await view.locator(".post-more summary").click();
  await view.locator(".save-to-board-btn").click();
  await expect(page.locator("#board-picker-modal")).toBeVisible();
});

test("my post deleted from its single view is no longer shown there", async ({ page }) => {
  await signIn(page);
  await page.fill("#post-caption", "gone soon");
  await page.locator("#publish-btn").click();
  const card = page.locator("#posts-container .gram-card", { hasText: "gone soon" });
  await published(card.locator(".ml-quick-save-btn"));
  await card.locator(".post-more summary").click();
  await card.locator(".open-single-post-btn").click();
  const view = page.locator("#single-post-body");
  await view.locator(".delete-post-btn").click();
  await page.locator("[data-dialog-ok]").click();
  await expect(view).toHaveText("This post is no longer available.");
});
