import * as ed from "@noble/ed25519";
import { postMsg3 } from "../src/crypto.ts";
import { test, expect, type Page } from "./offline.ts";

// A FreeTunes track shared in a post plays from the post and from a repost of it, and keeps playing when the feed
// redraws its card (TASK-140). No node: posts come in as a peer's events, the release and its MP3 from a fake appContract.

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

/** A stranger's signed post, as their feed holds it. */
async function strangersPost(id: string, timestamp: number, caption: string) {
  const secret = ed.utils.randomPrivateKey();
  const author = ed.etc.bytesToHex(await ed.getPublicKeyAsync(secret));
  const fields = { id, author, category: "thought" as const, caption, media_uri: "", community_id: "", location: "", event_date: "", is_nsfw: false, timestamp };
  const sig = ed.etc.bytesToHex(await ed.signAsync(new TextEncoder().encode(postMsg3(fields)), secret));
  return { id, author, category: "thought", caption, timestamp, is_nsfw: false, v: 3, sig, likes: {}, comments: {} };
}

const TS = Date.UTC(2026, 10, 1); // before readers check the anti-bot proof (POST_POW_SINCE)
const RELEASE = "FhT3HnNwsKk7aa5MaGh9dtLFMcAHD8KdwYV2Sw7RVezY";
const CHUNK = "ChunkAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

/** The feed with a post that shares a two-track release and a repost of it, both by strangers. */
async function openFeed(page: Page) {
  await page.clock.setFixedTime(TS + 30_000); // the page's clock is ours: moving it redraws the cards ("just now" -> "2m ago")
  await signIn(page);
  const original = await strangersPost(`post_${TS}_aaaaaa`, TS, `🎵 Listening to **Morning Roots** by The Saplings\n\n#/r/${RELEASE}.${"ab".repeat(60)}`);
  const repost = await strangersPost(`post_${TS + 1000}_bbbbbb`, TS + 1000, `On repeat today\n\n/#post=${original.id}&author=${original.author}`);
  await page.evaluate(async ({ posts, release, chunk }) => {
    const { freenet } = await import("/src/freenet.ts");
    const track = (title: string) => ({ title, chunks: Array.from({ length: 4 }, () => ({ a: chunk, ms: 7800 })) });
    const meta = { title: "Roots EP", artist: "The Saplings", tracks: [track("Morning Roots"), track("Evening Leaves")] };
    const state = new TextEncoder().encode(JSON.stringify({ meta_json: JSON.stringify(meta) }));
    // 300 silent MP3 frames (MPEG-1 layer III, 128 kbps, 44.1 kHz)
    const mp3 = new Uint8Array(300 * 417);
    for (let i = 0; i < 300; i++) mp3.set([0xff, 0xfb, 0x90, 0], i * 417);
    const w = window as unknown as { chunkGate?: Promise<void> }; // set by holdChunks: the track stays "Loading…"
    const app = freenet as unknown as { appContract(id: string): Promise<Uint8Array | null>; handlePeerEvent(d: unknown): void };
    app.appContract = async (id) => {
      if (id === release) return state;
      if (id !== chunk) return null;
      await w.chunkGate;
      return mp3.slice();
    };
    for (const post of posts) {
      localStorage.setItem(`freenet_feed_${post.author}`, JSON.stringify({ owner: post.author, posts: { [post.id]: post } })); // for the profile and "open the original"
      app.handlePeerEvent({ type: "post", post });
    }
  }, { posts: [original, repost], release: RELEASE, chunk: CHUNK });
  const cards = {
    original: page.locator(`#card-${original.id}`),
    repost: page.locator(`#card-${repost.id}`),
  };
  await expect(cards.original.locator(".ft-play")).toBeVisible({ timeout: 20_000 });
  await expect(cards.repost.locator(".repost-card .ft-play")).toBeVisible();
  return cards;
}

type Cards = Awaited<ReturnType<typeof openFeed>>;

const holdChunks = (page: Page) =>
  page.evaluate(() => {
    const w = window as unknown as { chunkGate: Promise<void>; openGate: () => void };
    w.chunkGate = new Promise((r) => (w.openGate = r));
  });
const sendChunks = (page: Page) => page.evaluate(() => (window as unknown as { openGate: () => void }).openGate());

/** Two minutes later: every card's time changes, so the feed replaces each card with a new one. */
async function redraw(page: Page, cards: Cards) {
  const old = await cards.repost.elementHandle();
  await page.clock.setFixedTime(TS + 150_000);
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    (freenet as unknown as { notifyListeners(): void }).notifyListeners();
  });
  await expect.poll(() => old!.evaluate((el) => el.isConnected)).toBe(false); // it really was replaced
}

/** Where the sound comes from: how many players in the page are playing. */
const playing = (page: Page) => page.evaluate(() => [...document.querySelectorAll("audio")].filter((a) => !a.paused).length);
const timeOf = (card: ReturnType<Page["locator"]>) => card.locator("audio").evaluate((a: HTMLAudioElement) => (a.paused ? -1 : a.currentTime));
const expectPlaying = (card: ReturnType<Page["locator"]>, after = 0) => expect.poll(() => timeOf(card), { timeout: 15_000 }).toBeGreaterThan(after);

test("a shared FreeTunes track plays from the post and from its repost, one at a time", async ({ page }) => {
  const cards = await openFeed(page);
  await cards.original.locator(".ft-play").click();
  await expectPlaying(cards.original);
  await expect(cards.original.locator(".ft-play")).toHaveText("❚❚");

  await cards.repost.locator(".ft-play").click();
  await expectPlaying(cards.repost);
  expect(await playing(page)).toBe(1); // the original's stopped
  await expect(cards.original.locator(".ft-play")).toHaveText("▶");
  await cards.repost.locator(".ft-play").click();
  await expect.poll(() => playing(page)).toBe(0);
});

for (const [where, other] of [["repost", "original"], ["original", "repost"]] as const) {
  test(`a track playing in the ${where} survives a redraw of its card, in the same player`, async ({ page }) => {
    const cards = await openFeed(page);
    const card = cards[where];
    await card.locator(".ft-play").click();
    await expectPlaying(card, 0.5);
    const audio = await card.locator("audio").elementHandle();
    await audio!.evaluate((a) => a.addEventListener("pause", () => (a.dataset.paused = "1")));
    const before = await timeOf(card);

    await redraw(page, cards);

    expect(await card.locator("audio").evaluate((a, old) => a === old, audio)).toBe(true);
    await expectPlaying(card, before);
    expect(await audio!.evaluate((a) => a.dataset.paused)).toBeUndefined(); // no gap in the sound
    await expect(card.locator(".ft-play")).toHaveText("❚❚");
    await expect(cards[other].locator(".ft-play")).toHaveText("▶");
    expect(await playing(page)).toBe(1);
  });
}

test("a track still loading survives a redraw and then plays in the card on screen", async ({ page }) => {
  const cards = await openFeed(page);
  await holdChunks(page);
  await cards.repost.locator(".ft-play").click();
  await expect(cards.repost.locator(".ft-status")).toHaveText("Loading…");
  await redraw(page, cards);
  await expect(cards.repost.locator(".ft-status")).toHaveText("Loading…");
  await sendChunks(page);
  await expectPlaying(cards.repost);
  expect(await playing(page)).toBe(1);
  await cards.repost.locator(".ft-play").click(); // and its button stops it
  await expect.poll(() => playing(page)).toBe(0);
});

test("hiding the track's author removes both players, and a track that was loading stays silent", async ({ page }) => {
  const cards = await openFeed(page);
  await holdChunks(page);
  await cards.repost.locator(".ft-play").click();
  await expect(cards.repost.locator(".ft-status")).toHaveText("Loading…");
  const card = await cards.repost.locator(".ft-card").elementHandle();

  await cards.original.locator("details.post-more > summary").click();
  await cards.original.locator(".hide-user-btn").click();
  await page.locator("[data-dialog-ok]").click();
  await expect(cards.original).toHaveCount(0);
  await redraw(page, cards); // the quote is checked again when its card is redrawn
  await expect(cards.repost.locator(".repost-card")).toContainText("hidden on this device");
  await expect(cards.repost.locator(".ft-card")).toHaveCount(0);

  await sendChunks(page);
  // the whole track has arrived in the removed card, and nothing sounds
  await expect.poll(() => card!.evaluate((c) => c.querySelector(".ft-status")!.textContent), { timeout: 15_000 }).toBe("0:31");
  expect(await card!.evaluate((c) => c.querySelector("audio")!.paused)).toBe(true);
});

test("the player in a quote does not open the original, a click on the quote does", async ({ page }) => {
  const cards = await openFeed(page);
  const quote = cards.repost.locator(".repost-card");
  await quote.locator(".ft-play").click();
  await expectPlaying(cards.repost);
  await quote.locator(".ft-track-row").nth(1).click();
  await expect(quote.locator(".ft-active-title")).toHaveText("Evening Leaves");
  await expectPlaying(cards.repost);
  await quote.locator(".ft-play").press("Enter");
  await expect.poll(() => playing(page)).toBe(0);
  await quote.locator(".ft-card .ft-info").click();
  await page.waitForTimeout(500); // opening the original is async: give a wrong one time to show
  await expect(quote).toBeVisible(); // the feed is still the whole feed
  await expect(page.locator("#single-post-modal")).toBeHidden();

  await quote.locator(".repost-head").click();
  await expect(cards.repost).toHaveCount(0); // now the feed holds the original's author only
  await expect(cards.original).toBeVisible();
});

test("a reposted track plays in the profile's Reposts tab without closing the profile", async ({ page }) => {
  const cards = await openFeed(page);
  await cards.repost.locator(".gram-author-name").click();
  const profile = page.locator("#user-profile-modal");
  await expect(profile).toBeVisible();
  await profile.locator('#uview-tabs [data-tab="reposts"]').click();
  const quote = profile.locator(".uview-post .repost-card");
  await quote.locator(".ft-play").click({ timeout: 20_000 });
  await expectPlaying(quote);
  await quote.locator(".ft-play").press("Enter");
  await expect.poll(() => playing(page)).toBe(0);
  await expect(profile).toBeVisible();
});
