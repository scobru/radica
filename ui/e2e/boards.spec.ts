import { test, expect, type Page } from "./offline.ts";

// TASK-179: the "Save to a board" window lists every board of mine. How boards are merged: tests/boards.test.ts.

const picker = (p: Page) => p.locator("#board-picker-modal");
const picks = (p: Page) => p.locator("#board-picker-existing .board-pick-btn");
const existing = (p: Page) => p.locator("#board-picker-existing");
const card = (p: Page, text: string) => p.locator("#posts-container .gram-card", { hasText: text }).first();

async function signIn(page: Page) {
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

/** Someone's post, as the network would deliver it, waited for in the feed. */
async function receive(page: Page, caption: string) {
  await page.evaluate(async (caption) => {
    const { freenet } = await import("/src/freenet.ts");
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts");
    const author = "b".repeat(64);
    const ts = Date.now() - 1000;
    const id = postIdWithPow(ts, await solvePoW(author, ts, POST_POW_BITS));
    (freenet as unknown as { handlePeerEvent(d: unknown): void }).handlePeerEvent({ type: "post", post: { id, author, category: "thought", caption, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} } });
  }, caption);
  await expect(card(page, caption)).toBeVisible({ timeout: 20_000 });
}

/** Publish a snapshot of a board of mine without this page's local copy of it, as another client would. */
const publishElsewhere = (page: Page, title: string, id = `brd_${title}`) =>
  page.evaluate(async ({ title, id }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { getIdentity } = await import("/src/crypto.ts");
    const { createBoard, serializeBoardPostCaption } = await import("/src/boards.ts");
    const me = (await getIdentity())!;
    await freenet.publishPost(me, "thought", serializeBoardPostCaption({ ...createBoard(me.pubkey, title), id }));
  }, { title, id });

/** A post of mine: stored here, so it is in the feed from the first drawing after a reload. */
const publishOwn = (page: Page, caption: string) =>
  page.evaluate(async (caption) => {
    const { freenet } = await import("/src/freenet.ts");
    const { getIdentity } = await import("/src/crypto.ts");
    await freenet.publishPost((await getIdentity())!, "thought", caption);
  }, caption);

const localBoards = (page: Page) =>
  page.evaluate(async () => {
    const { getIdentity } = await import("/src/crypto.ts");
    const { loadLocalBoards } = await import("/src/boards.ts");
    return loadLocalBoards((await getIdentity())!.pubkey).map((b) => ({ title: b.title, visibility: b.visibility, saved: b.items.map((i) => i.captionPreview) }));
  });

async function openPicker(page: Page, caption: string) {
  await card(page, caption).locator(".save-to-board-btn").evaluate((b: HTMLElement) => b.click());
  await expect(picker(page)).toBeVisible();
}

async function openMyBoards(page: Page) {
  await page.locator("#pp-view-public-btn").evaluate((b: HTMLElement) => b.click());
  await page.locator('#uview-tabs [data-tab="boards"]').click();
  await expect(page.locator("#uview-new-board-btn")).toBeVisible();
}

async function create(page: Page, title: string, visibility: "public" | "private") {
  await page.fill("#board-new-title", title);
  await page.selectOption("#board-new-visibility", visibility);
  await page.click("#board-create-save-btn");
}

test("a public board that is only in my posts is listed and can be picked", async ({ page }) => {
  await signIn(page);
  await receive(page, "basil grows on the balcony");
  await openPicker(page, "basil grows");
  await create(page, "Herbs", "public");
  await expect(picker(page)).toBeHidden();
  await receive(page, "the museum is open on Sunday");
  await page.evaluate(async () => {
    const { getIdentity } = await import("/src/crypto.ts");
    const { safeStorage } = await import("/src/storage.ts");
    safeStorage.removeItem(`radica_boards_${(await getIdentity())!.pubkey}`);
  });
  expect(await localBoards(page)).toEqual([]);

  await openPicker(page, "the museum");
  await expect(picks(page)).toHaveText([/Herbs\s*🌐 1/]);
  await picks(page).click();
  await expect(picker(page)).toBeHidden();
  await expect.poll(() => localBoards(page)).toEqual([{ title: "Herbs", visibility: "public", saved: ["the museum is open on Sunday", "basil grows on the balcony"] }]);
  await openPicker(page, "the museum");
  await expect(picks(page)).toHaveText([/Herbs\s*🌐 2/]);
});

test("a private board the node gives back late is not lost when a board is created before", async ({ page }) => {
  await signIn(page);
  await receive(page, "basil grows on the balcony");
  await openPicker(page, "basil grows");
  await create(page, "Diary", "private");
  await expect(picker(page)).toBeHidden();

  // the page loses its copy; after the reload the node's answer waits for answerNode()
  const kept = await page.evaluate(async () => {
    const { getIdentity } = await import("/src/crypto.ts");
    const { safeStorage } = await import("/src/storage.ts");
    const key = `radica_boards_${(await getIdentity())!.pubkey}`;
    const value = safeStorage.getItem(key)!;
    safeStorage.removeItem(key);
    return { [key]: value };
  });
  await page.addInitScript((kept) => {
    const w = window as unknown as { answerNode(): void; nodeAnswer: Promise<string> };
    w.nodeAnswer = new Promise((r) => (w.answerNode = () => r(JSON.stringify(kept))));
  }, kept);
  await page.route(/\/src\/delegate\.ts/, async (route) => {
    const response = await route.fetch();
    const source = await response.text();
    const body = source.replace(/export async function nodeRead\((\w+)\) \{/, '$& if ($1.startsWith("durable:")) return $1.endsWith(":device") ? null : window.nodeAnswer;');
    expect(body).not.toBe(source);
    await route.fulfill({ response, body });
  });
  await page.reload();
  // the feed is drawn after the node's answer: until then the window opens from my profile
  await expect(page.locator("#posts-container")).toContainText("Not connected to a Freenet node.", { timeout: 20_000 });
  await openMyBoards(page);
  await expect(page.locator("#uview-posts-gallery")).toContainText("No curated boards yet.");
  await page.click("#uview-new-board-btn");
  await expect(existing(page)).toHaveText("Loading…");
  await page.fill("#board-new-title", "Trips");
  await page.selectOption("#board-new-visibility", "private");
  await page.locator("#board-create-save-btn").evaluate((b: HTMLElement) => (b.click(), b.click()));
  await page.waitForTimeout(500);
  expect(await localBoards(page)).toEqual([]); // nothing written yet: it would hide the node's copy
  await expect(existing(page)).toHaveText("Loading…");

  await page.evaluate(() => (window as unknown as { answerNode(): void }).answerNode());
  await expect(picker(page)).toBeHidden();
  expect(await localBoards(page)).toEqual([
    { title: "Trips", visibility: "private", saved: [] },
    { title: "Diary", visibility: "private", saved: ["basil grows on the balcony"] },
  ]);
  await expect(page.locator("#user-profile-modal .board-card")).toHaveText([/Trips/, /Diary/]);
  await page.click("#uview-new-board-btn");
  await expect(picks(page)).toHaveText([/Trips\s*🔒 0/, /Diary\s*🔒 1/]);
});

test("a deleted board does not come back, not even from a snapshot published after the profile opened", async ({ page }) => {
  await signIn(page);
  await receive(page, "basil grows on the balcony");
  await publishElsewhere(page, "Herbs");
  await publishElsewhere(page, "Trips");
  await openPicker(page, "basil grows");
  await picks(page).filter({ hasText: "Herbs" }).click();
  await expect(picker(page)).toBeHidden();

  await openMyBoards(page);
  const profile = page.locator("#user-profile-modal");
  await expect(profile.locator(".board-card")).toHaveCount(2);
  await publishElsewhere(page, "Herbs"); // newer than all the profile has seen
  await profile.locator(".board-card", { hasText: "Herbs" }).locator(".board-delete-btn").click();
  await page.locator("[data-dialog-ok]").click();
  await expect(profile.locator(".board-card")).toHaveText([/Trips/]);

  await publishOwn(page, "a note of my own");
  await page.reload();
  await page.locator("#rail-home-btn").click();
  await expect(card(page, "a note of my own")).toBeVisible({ timeout: 20_000 });
  await openPicker(page, "a note of my own");
  await expect(picks(page)).toHaveText([/Trips/]);
  expect(await localBoards(page)).toEqual([]);
});

test("with no stored feed the window waits for the network, and a late answer leaves a reopened window alone", async ({ page }) => {
  await signIn(page);
  await receive(page, "basil grows on the balcony");
  await receive(page, "the museum is open on Sunday");
  await publishElsewhere(page, "Herbs");
  // the feed is empty until the network answers, one answer per opening
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const { getIdentity } = await import("/src/crypto.ts");
    const me = (await getIdentity())!.pubkey;
    const w = window as unknown as { answers: (() => void)[]; hasFeed: boolean };
    w.answers = [];
    w.hasFeed = false;
    const getFeed = freenet.getFeed.bind(freenet);
    const refresh = freenet.refresh.bind(freenet);
    freenet.getFeed = async (pk) => (pk === me && !w.hasFeed ? { ...(await getFeed(pk)), posts: {} } : getFeed(pk));
    freenet.refresh = (pk, ...rest) => (pk === me ? new Promise((r) => w.answers.push(() => r(true))) : refresh(pk, ...rest));
  });
  const answers = () => page.evaluate(() => (window as unknown as { answers: unknown[] }).answers.length);
  const answer = (i: number, hasFeed: boolean) =>
    page.evaluate(({ i, hasFeed }) => {
      const w = window as unknown as { answers: (() => void)[]; hasFeed: boolean };
      w.hasFeed = hasFeed;
      w.answers[i]();
    }, { i, hasFeed });

  const before = await answers();
  await openPicker(page, "basil grows");
  await expect.poll(answers).toBe(before + 1);
  await expect(existing(page)).toHaveText("Loading…");
  await page.click("#board-picker-close-btn");
  await openPicker(page, "the museum");
  await expect.poll(answers).toBe(before + 2);

  await answer(before, false); // the first opening's: it would say "No boards yet"
  await page.waitForTimeout(300);
  await expect(existing(page)).toHaveText("Loading…");
  await answer(before + 1, true);
  await picks(page).filter({ hasText: "Herbs" }).click();
  await expect(picker(page)).toBeHidden();
  expect(await localBoards(page)).toEqual([{ title: "Herbs", visibility: "public", saved: ["the museum is open on Sunday"] }]);
});

test("with no boards at all, offline, the window says so", async ({ page }) => {
  await signIn(page);
  await receive(page, "basil grows on the balcony");
  await openPicker(page, "basil grows");
  await expect(existing(page)).toHaveText("No boards yet. Create your first one below!", { timeout: 20_000 });
});
