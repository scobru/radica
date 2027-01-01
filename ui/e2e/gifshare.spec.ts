import fs from "node:fs";
import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { test, expect, type Page } from "./offline.ts";

// TASK-185: the GIFShare tab of the GIF picker, and a GIF in a post or a comment. No node: GIFShare's contracts are served
// by a fake appContract, the stock GIFs stand for its files. What the reader accepts is in tests/gifshare.test.ts.

interface Fake {
  title: string;
  /** A stock GIF: the file itself. */
  gif: string;
  /** The scanner's score of its preview. */
  score?: number;
  /** "broken": bytes that are no picture, with no file to fall back on; "gif": the file's own frames, not a flat picture. */
  preview?: "broken" | "gif";
}
const gifBytes = (name: string) => fs.readFileSync(`public/gifs/${name}.gif`);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const overlay = (p: Page) => p.locator(".gif-picker-overlay");
const tiles = (p: Page) => overlay(p).locator(".gif-item");
const tile = (p: Page, title: string) => overlay(p).locator(".gif-item", { hasText: title });
const publishBtn = (p: Page) => p.locator("#publish-btn");
const gifTab = (p: Page, cat: string) => overlay(p).locator(`.gif-tab[data-cat="${cat}"]`);

async function signIn(page: Page) {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

/** The scanner without its model. A fake preview is a flat JPEG whose width is 100 + its score in percent; a GIF's frames
 *  score `frames[n]`, n counting from the first scanned one. */
async function stubScanner(page: Page) {
  const s = { up: true, frames: [] as number[], scanned: [] as string[] };
  await page.route("**/src/moderation.ts*", async (route) => {
    const res = await route.fetch();
    let body = await res.text();
    for (const [call, stub] of [
      ["await getModerator()", "(await window.scannerUp() ? { analyze: async (x) => { const score = await window.scoreOf(x.constructor.name, x.displayWidth ?? x.width, x.timestamp ?? -1); return { score, isNSFW: score >= 0.5, regions: {} }; } } : null)"],
      ["return getModerator()", "return window.scannerUp()"], // retryModerator
    ]) {
      if (!body.includes(call)) throw new Error(`moderation.ts no longer has: ${call}`);
      body = body.replace(call, stub);
    }
    await route.fulfill({ response: res, body });
  });
  await page.exposeFunction("scannerUp", () => s.up);
  let n = 0;
  await page.exposeFunction("scoreOf", (kind: string, width: number, at: number) => {
    s.scanned.push(`${kind} ${width}`);
    if (kind === "ImageBitmap") return (width - 100) / 100;
    if (kind !== "VideoFrame") return 0.1;
    n = at === 0 ? 0 : n + 1;
    return s.frames[n] ?? 0.1;
  });
  return s;
}

/** Serves `items`, the first being the newest, and keeps what Radica publishes to its own media contract (`keep` false: left alone). */
async function fakeGifShare(page: Page, items: Fake[], keep = true) {
  const entries = items.map((i, n) => {
    const bytes = gifBytes(i.gif);
    return { ...i, id: `1-0-${n}`, seq: 1000 - n, blob: sha(bytes), size: bytes.length, tokens: "#gif #fmt:gif" };
  });
  await page.evaluate(async ({ entries, keep }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { gifShareInstances: at } = await import("/src/gifshare.ts");
    const utf8 = (o: unknown) => new TextEncoder().encode(JSON.stringify(o));
    const states = new Map<string, () => Promise<Uint8Array>>();
    states.set(at.root(), async () => utf8({ version: 2, shardCounts: [1, 0, 0, 0, 0, 0, 0] }));
    states.set(at.shard(1, 0), async () => utf8({ version: 1, category: 1, index: 0, capacity: 500, entries }));
    for (const e of entries) {
      const file = async () => new Uint8Array(await (await fetch(`./gifs/${e.gif}.gif`)).arrayBuffer());
      if (e.preview !== "broken") states.set(at.blob(e.blob, e.size), file);
      states.set(at.preview(e.blob), async () => {
        if (e.preview === "broken") return utf8("no picture");
        if (e.preview === "gif") return file();
        const c = Object.assign(document.createElement("canvas"), { width: 100 + Math.round((e.score ?? 0.1) * 100), height: 120 });
        const g = c.getContext("2d")!;
        g.fillStyle = `hsl(${(1000 - e.seq) * 47} 60% 50%)`;
        g.fillRect(0, 0, 300, 300);
        const jpeg = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg"));
        return new Uint8Array([...new TextEncoder().encode("GSPV2\0"), 2, 0, 123, 125, ...new Uint8Array(await jpeg.arrayBuffer())]);
      });
    }
    const w = window as any;
    w.gs = { down: false, noFiles: false, gate: null, asked: [] as string[] };
    const f = freenet as any;
    f.appContract = async (id: string) => {
      w.gs.asked.push(id);
      if (w.gs.down) return null;
      const file = entries.some((e) => at.blob(e.blob, e.size) === id);
      if (file) await w.gs.gate;
      return file && w.gs.noFiles ? null : ((await states.get(id)?.()) ?? null);
    };
    if (!keep) return;
    // what goes to the media contract, as it would leave for the node
    w.published = [] as { hash: string; sha: string; bytes: number }[];
    const { mediaHashOf } = await import("/src/media.ts");
    const put = async (bytes: Uint8Array) => {
      const d = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
      const hash = mediaHashOf(bytes);
      w.published.push({ hash, sha: [...d].map((b) => b.toString(16).padStart(2, "0")).join(""), bytes: bytes.length });
      return hash;
    };
    f.putMedia = put; // comments
    f.net.putMedia = put; // posts, which only look at the node when it is connected
    const mediaRefOf = f.mediaRefOf;
    f.mediaRefOf = function (uri?: string) {
      const was = this.isConnected;
      this.isConnected = true;
      try {
        return mediaRefOf.call(this, uri);
      } finally {
        this.isConnected = was;
      }
    };
  }, { entries, keep });
}

const published = (page: Page) => page.evaluate(() => (window as any).published as { hash: string; sha: string; bytes: number }[]);
const setFake = (page: Page, o: object) => page.evaluate((o) => void Object.assign((window as any).gs, o), o);

/** The bytes a picture on the page really shows. */
const shown = (page: Page, selector: string) =>
  page.locator(selector).first().evaluate(async (img: HTMLImageElement) => {
    const d = new Uint8Array(await crypto.subtle.digest("SHA-256", await (await fetch(img.src)).arrayBuffer()));
    return [...d].map((b) => b.toString(16).padStart(2, "0")).join("");
  });

const LIST: Fake[] = [
  { title: "Happy <b>cat</b>", gif: "typing-cat" },
  { title: "Fine dog", gif: "this-is-fine", score: 0.6 },
  { title: "Explicit thing", gif: "shrug", score: 0.85 },
  { title: "Broken thing", gif: "fire-lit", preview: "broken" },
  { title: "che cazzo", gif: "angry-mad" },
];

async function openFromComposer(page: Page) {
  await page.click("#composer-gif-btn");
  await expect(overlay(page)).toBeVisible();
}

test("the GIFShare tab: newest first, each preview scanned before its picture exists, search, footer", async ({ page }) => {
  const scan = await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST);
  await openFromComposer(page);
  await expect(gifTab(page, "gifshare")).toHaveAttribute("aria-pressed", "true");
  await expect(overlay(page).locator(".gif-tab").first()).toHaveText("GIFShare");
  await expect(overlay(page).locator(".gif-picker-input")).toBeFocused();

  await expect(tiles(page).locator("img")).toHaveCount(3);
  // explicit: gone. Broken: no picture, cannot be chosen, and the one after it still came. Bad words masked, no markup.
  await expect(tiles(page).locator(".gif-item-title")).toHaveText(["Happy <b>cat</b>", "Fine dog", "Broken thing", /^che \*+$/]);
  await expect(tile(page, "Broken thing")).toContainText("Preview unavailable");
  await expect(tile(page, "Broken thing")).toBeDisabled();
  await expect(tile(page, "Fine dog")).toHaveClass(/gif-item-blur/);
  expect(await tile(page, "Fine dog").locator("img").evaluate((i) => getComputedStyle(i).filter)).toContain("blur");
  await expect(tile(page, "Happy")).not.toHaveClass(/gif-item-blur/);
  await expect(overlay(page).locator(".gif-picker-note")).toContainText("Some previews could not be loaded.");

  const link = overlay(page).locator(".gif-picker-footer a");
  await expect(link).toHaveText("by GIFShare");
  await expect(link).toHaveAttribute("href", /\/v1\/contract\/web\/gifsKZZ2A8P3KGNRc2KQ1exwEJRJoAbTVqTyePX1131\/$/);
  await expect(link).toHaveAttribute("rel", "noopener");

  const input = overlay(page).locator(".gif-picker-input");
  await input.fill("DOG");
  await expect(tiles(page)).toHaveCount(1);
  await expect(tile(page, "Fine dog").locator("img")).toBeVisible();
  await input.fill("nothing like this");
  await expect(overlay(page).locator(".gif-empty-state")).toHaveText("No matching GIFs found.");
  await input.fill("");
  await expect(tiles(page).locator("img")).toHaveCount(3);

  // the stock tabs as before, without the footer
  await gifTab(page, "memes").click();
  await expect(tile(page, "Typing Cat")).toBeVisible();
  await expect(link).toBeHidden();
  await gifTab(page, "gifshare").click();
  await expect(link).toBeVisible();

  // reopened: nothing is scanned twice
  const scans = scan.scanned.length;
  await page.keyboard.press("Escape");
  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(3);
  await expect(tiles(page)).toHaveCount(4);
  expect(scan.scanned.length).toBe(scans);
});

test("more than twelve: the rest wait behind a button", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  const names = ["angry-mad", "crying-sad", "fire-lit", "heart-eyes", "hundred-points", "love-heart", "party-popper", "pray-thanks", "side-eye-look", "skull-dead", "sparkles-twinkle", "thinking-face", "facepalm", "shrug"];
  await fakeGifShare(page, names.map((gif) => ({ title: `n ${gif}`, gif })));
  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(12);
  await overlay(page).getByRole("button", { name: "Show more (2 left)" }).click();
  await expect(tiles(page).locator("img")).toHaveCount(14);
  await expect(overlay(page).locator(".gif-show-more")).toHaveCount(0);
});

test("the scanner is missing: no picture is shown, and Retry checks the same ones", async ({ page }) => {
  const scan = await stubScanner(page);
  scan.up = false;
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 2));
  await openFromComposer(page);
  const note = overlay(page).locator(".gif-picker-note");
  await expect(note).toContainText("The on-device scanner is unavailable");
  await expect(tiles(page)).toHaveCount(2);
  await expect(overlay(page).locator(".gif-item img")).toHaveCount(0);
  for (const t of await tiles(page).all()) await expect(t).toBeDisabled();
  await note.getByRole("button", { name: "Retry" }).click(); // still down
  await expect(note).toContainText("The on-device scanner is unavailable");
  await expect(overlay(page).locator(".gif-item img")).toHaveCount(0);
  scan.up = true;
  await note.getByRole("button", { name: "Retry" }).click();
  await expect(tiles(page).locator("img")).toHaveCount(2);
  await expect(note).toBeEmpty();
});

test("GIFShare cannot be reached: Retry, and the stock GIFs still work; an empty GIFShare says so", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await setFake(page, { down: true });
  await openFromComposer(page);
  const state = overlay(page).locator(".gif-empty-state");
  await expect(state).toContainText("GIFShare could not be reached.");
  await gifTab(page, "all").click();
  await expect(tile(page, "Thumbs Up")).toBeVisible();
  await gifTab(page, "gifshare").click();
  await setFake(page, { down: false });
  await state.getByRole("button", { name: "Retry" }).click();
  await expect(tile(page, "Happy").locator("img")).toBeVisible();

  await page.keyboard.press("Escape");
  await fakeGifShare(page, []);
  await openFromComposer(page);
  await expect(state).toHaveText("There are no GIFs on GIFShare yet.");
});

test("a download in progress is dropped by closing or another choice, and a failed one leaves the picker open", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, [{ title: "first", gif: "angry-mad" }, { title: "second", gif: "crying-sad" }]);
  const preview = page.locator("#image-preview-container");
  const hold = () => page.evaluate(() => void ((window as any).gs.gate = new Promise((r) => ((window as any).gs.open = r))));
  const release = () => page.evaluate(() => (window as any).gs.open());

  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(2);
  await hold();
  await tile(page, "first").click();
  await expect(tile(page, "first")).toContainText("Downloading…");
  await page.keyboard.press("Escape");
  await release();
  await page.waitForTimeout(300);
  await expect(preview).toBeHidden();

  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(2);
  await setFake(page, { noFiles: true, gate: null });
  await tile(page, "first").click();
  await expect(page.locator(".toast", { hasText: "This GIF could not be downloaded from GIFShare." })).toBeVisible();
  await expect(tile(page, "first")).not.toHaveAttribute("aria-busy");

  await setFake(page, { noFiles: false });
  await hold();
  await tile(page, "first").click();
  await tile(page, "second").focus();
  await page.keyboard.press("Enter"); // the later choice wins
  await expect(tile(page, "first")).not.toContainText("Downloading…");
  await release();
  await expect(overlay(page)).toHaveCount(0);
  await expect(preview).toBeVisible();
  expect(await shown(page, "#image-preview")).toBe(sha(gifBytes("crying-sad")));
});

for (const layout of ["classic", "modern"] as const) {
  test(`${layout} composer: a chosen GIF makes the post a Moment and is published byte for byte`, async ({ page }) => {
    const scan = await stubScanner(page);
    await page.addInitScript((l) => localStorage.setItem("radica_ui_layout", l), layout);
    await signIn(page);
    await fakeGifShare(page, LIST.slice(0, 1));
    const [mine, other] = layout === "modern" ? ["#ml-comp-gif-btn", "#composer-gif-btn"] : ["#composer-gif-btn", "#ml-comp-gif-btn"];
    await expect(page.locator(other)).toBeHidden();
    await page.click(mine);
    await tile(page, "Happy").click();
    await expect(overlay(page)).toHaveCount(0);
    await expect(page.locator('.composer-tab[data-type="moment"]')).toHaveClass(/active/);
    if (layout === "modern") await expect(page.locator("#ml-comp-media-btn")).toHaveClass(/active/);
    await expect(page.locator("#image-preview-container")).toBeVisible();
    await expect(publishBtn(page)).toBeEnabled();
    expect(scan.scanned.filter((s) => s === "VideoFrame 200")).toHaveLength(6); // the file itself, on six frames

    await page.fill("#post-caption", "a cat that types");
    await publishBtn(page).click();
    const file = gifBytes("typing-cat");
    await expect.poll(() => published(page), { timeout: 30_000 }).toEqual([{ hash: expect.any(String), sha: sha(file), bytes: file.length }]);
    const img = "#posts-container .gram-card:has-text('a cat that types') img[src^='blob:']";
    await expect(page.locator(img).first()).toBeVisible({ timeout: 30_000 });
    expect(await shown(page, img)).toBe(sha(file)); // still animated in the feed
    const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }));
    expect(stored).toContain(`radica-media:${(await published(page))[0].hash}`);
    expect(stored).not.toContain("data:image/gif");
  });
}

test("a comment takes a GIF from GIFShare, published byte for byte; an explicit later frame refuses it", async ({ page }) => {
  const scan = await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await page.fill("#post-caption", "comment on me");
  await publishBtn(page).click();
  const card = page.locator("#posts-container .gram-card", { hasText: "comment on me" }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const pick = async () => {
    await card.locator(".comment-btn-gif").click();
    await tile(page, "Happy").click();
    await expect(overlay(page)).toHaveCount(0);
  };
  const staging = card.locator(".comment-staging");

  scan.frames = [0.1, 0.1, 0.1, 0.9]; // its preview looked fine
  await pick();
  await expect(page.locator(".toast", { hasText: "Image flagged for adult content." })).toBeVisible();
  await expect(staging).toBeHidden();

  scan.frames = [];
  await pick();
  await expect(staging).toContainText("GIFShare.gif");
  await card.locator("textarea.comment-input").fill("look at this");
  await card.locator(".comment-submit-btn").click();
  const file = gifBytes("typing-cat");
  await expect.poll(() => published(page), { timeout: 30_000 }).toEqual([{ hash: expect.any(String), sha: sha(file), bytes: file.length }]);
  const comment = ".comment-item:has-text('look at this') img[src^='blob:']";
  await expect(page.locator(comment).first()).toBeVisible({ timeout: 20_000 });
  expect(await shown(page, comment)).toBe(sha(file));

  // a stock GIF in a comment: by its name, as before
  await card.locator(".comment-btn-gif").click();
  await gifTab(page, "memes").click();
  await tile(page, "Typing Cat").click();
  await expect(staging).toContainText("GIF Link");
});

test("an event takes the GIF as its cover", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await page.click('.composer-tab[data-type="event"]');
  await openFromComposer(page);
  await tile(page, "Happy").click();
  await expect(page.locator("#image-preview-container")).toBeVisible();
  await expect(page.locator('.composer-tab[data-type="event"]')).toHaveClass(/active/);
  await page.fill("#post-caption", "typing contest");
  await page.fill("#post-event-date", "2099-05-01T18:00");
  await expect(publishBtn(page)).toBeEnabled();
  await publishBtn(page).click();
  await expect.poll(async () => (await published(page)).map((p) => p.sha), { timeout: 30_000 }).toEqual([sha(gifBytes("typing-cat"))]);
  const img = ".gram-card:has-text('typing contest') img[src^='blob:']";
  await expect(page.locator(img).first()).toBeVisible({ timeout: 30_000 });
  expect(await shown(page, img)).toBe(sha(gifBytes("typing-cat")));
});

test("a GIF chosen after a video replaces it", async ({ page }) => {
  test.setTimeout(120_000);
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await page.click('.composer-tab[data-type="moment"]');
  await page.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 240 });
    const g = canvas.getContext("2d")!;
    const rec = new MediaRecorder(canvas.captureStream(20), { mimeType: "video/webm" });
    const parts: Blob[] = [];
    rec.ondataavailable = (e) => parts.push(e.data);
    const stopped = new Promise((r) => (rec.onstop = r));
    rec.start();
    for (let i = 0; i < 20; i++) {
      g.fillStyle = `hsl(${i * 18} 80% 50%)`;
      g.fillRect(0, 0, 320, 240);
      await new Promise((r) => setTimeout(r, 50));
    }
    rec.stop();
    await stopped;
    const files = new DataTransfer();
    files.items.add(new File(parts, "clip.webm", { type: "video/webm" }));
    const input = document.querySelector<HTMLInputElement>("#post-file-picker")!;
    input.files = files.files;
    input.dispatchEvent(new Event("change"));
  });
  await expect(page.locator("#image-preview")).toHaveAttribute("src", /^blob:/, { timeout: 60_000 }); // the video's poster
  await expect(publishBtn(page)).toBeEnabled();

  await openFromComposer(page);
  await tile(page, "Happy").click();
  await expect(page.locator("#image-preview")).toHaveAttribute("src", /^data:image\/gif/);
  await expect(publishBtn(page)).toBeEnabled();
  await page.fill("#post-caption", "no longer a video");
  await publishBtn(page).click();
  const card = page.locator("#posts-container .gram-card", { hasText: "no longer a video" }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  await expect.poll(async () => (await published(page)).map((p) => p.sha), { timeout: 30_000 }).toEqual([sha(gifBytes("typing-cat"))]);
  await expect(card.locator("video")).toHaveCount(0);
});

test("an explicit later frame blocks the post, though its preview looked fine", async ({ page }) => {
  const scan = await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  scan.frames = [0.1, 0.1, 0.1, 0.1, 0.1, 0.9]; // the very last one scanned
  await openFromComposer(page);
  await tile(page, "Happy").click();
  await expect(page.locator("#moderation-status")).toBeVisible();
  await expect(publishBtn(page)).toBeDisabled();
});

test("stock GIFs in the composer stay animated; one over 768 KB becomes a still, and Radica says so", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await openFromComposer(page);
  await gifTab(page, "all").click();
  await tile(page, "Hundred").or(tile(page, "100")).first().click();
  await expect(page.locator("#image-preview")).toHaveAttribute("src", /^data:image\/gif/);
  expect(await shown(page, "#image-preview")).toBe(sha(gifBytes("hundred-points")));
  const still = page.locator(".toast", { hasText: "The GIF is posted as a still picture" });
  await expect(still).toHaveCount(0);
  await openFromComposer(page);
  await gifTab(page, "all").click();
  await tile(page, "Cheers").click();
  await expect(still).toBeVisible();
  await expect(page.locator("#image-preview")).toHaveAttribute("src", /^data:image\/webp/);
  await expect(publishBtn(page)).toBeEnabled();
});

test("a link pasted in the picker goes into the post as a link, scanned first", async ({ page }) => {
  const scan = await stubScanner(page);
  const url = "https://pictures.example/cat.gif";
  await page.route(url, (r) => r.fulfill({ contentType: "image/gif", headers: { "access-control-allow-origin": "*" }, body: gifBytes("typing-cat") }));
  await signIn(page);
  await fakeGifShare(page, LIST);
  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(3);
  const scans = scan.scanned.length;
  await overlay(page).locator(".gif-picker-input").fill(url);
  await expect(overlay(page).locator(".gif-url-preview-item")).toBeVisible(); // over any tab
  await page.keyboard.press("Enter");
  await expect(overlay(page)).toHaveCount(0);
  await expect(page.locator('.composer-tab[data-type="moment"]')).toHaveClass(/active/);
  await expect(page.locator("#post-media-url")).toHaveValue(url);
  await expect(page.locator("#image-preview")).toHaveAttribute("src", url);
  await expect.poll(() => scan.scanned.length).toBeGreaterThan(scans);
  await expect(publishBtn(page)).toBeEnabled();
});

test("on a phone the picker fits the screen and its GIFs can be reached", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST);
  await openFromComposer(page);
  await expect(tiles(page).locator("img")).toHaveCount(3);
  for (const sel of [".gif-picker-modal", ".gif-tab >> nth=-1", ".gif-picker-footer a", ".gif-picker-close"]) {
    const b = (await overlay(page).locator(sel).boundingBox())!;
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= 360 && b.y + b.height <= 640, `${sel} ${JSON.stringify(b)}`).toBe(true);
  }
  await tile(page, "Happy").click();
  await expect(page.locator("#image-preview-container")).toBeVisible();
});

// ---- the Messenger, and the 60% limit where nothing can be blurred (requirements 10-12) ----
const stage = (p: Page) => p.locator("#rm-media-stage");
const refused = (p: Page) => p.locator(".toast", { hasText: "This GIF may be sensitive, and it cannot be blurred here." });
const [PEER, OTHER] = ["5a", "6b"].map((b) => bytesToHex(ed25519.getPublicKey(hexToBytes(b.repeat(32))))); // real keys: messages to them are encrypted

const openDm = (page: Page, peer: string) => page.evaluate(async (peer) => {
  const { openChatWithPeer } = await import("/src/chatGlue.ts");
  openChatWithPeer(peer);
}, peer);

async function openChatPicker(page: Page) {
  await page.click("#rm-btn-attach");
  await page.click('.rm-attach-item[data-attach="gif"]');
  await expect(overlay(page)).toBeVisible();
}

/** A flat PNG photo that the stub scanner rates `score`. */
async function photo(page: Page, score: number) {
  const b64 = await page.evaluate((w) => Object.assign(document.createElement("canvas"), { width: w, height: 90 }).toDataURL("image/png").split(",")[1], 100 + score * 100);
  return { name: "photo.png", mimeType: "image/png", buffer: Buffer.from(b64, "base64") };
}
const device = (gif: string) => ({ name: `${gif}.gif`, mimeType: "image/gif", buffer: gifBytes(gif) });

/** Another person's Radica in a browser of its own, with the encrypted messages and sealed files of `from`, and nothing else of it. */
async function otherSide(from: Page): Promise<Page> {
  const ctx = await from.context().browser()!.newContext({ baseURL: "http://localhost:5199", locale: "en-US" });
  await ctx.routeWebSocket(/.*/, () => {}); // no node, and no relay by the dev server
  const to = await ctx.newPage();
  await signIn(to);
  await from.exposeFunction("toPeer", (kind: string, a: unknown, b: unknown) =>
    to.evaluate(async ([kind, a, b]) => {
      const f = (await import("/src/freenet.ts")).freenet as any;
      if (kind === "chat") f.handlePeerEvent(a);
      else f.offlineMedia.set(a, Uint8Array.from(b as number[]));
    }, [kind, a, b] as const));
  await from.evaluate(async () => {
    const f = (await import("/src/freenet.ts")).freenet as any;
    const w = window as any;
    w.sent = [];
    const { putMedia, broadcast } = f;
    f.putMedia = async (bytes: Uint8Array) => {
      const hash = await putMedia.call(f, bytes);
      await w.toPeer("media", hash, [...bytes]);
      return hash;
    };
    f.broadcast = (data: any) => {
      if (data.type === "chat") w.sent.push(JSON.stringify(data)), void w.toPeer("chat", data);
      return broadcast.call(f, data);
    };
  });
  return to;
}
const me = (page: Page) => page.evaluate(async () => ((await import("/src/freenet.ts")).freenet as any).me as string);
const received = ".rm-msg-row.theirs img[src^='blob:']";

/** Picks the GIFShare cat, sends it from `a`, and checks what left and what `b` shows. */
async function sendAndReceive(a: Page, b: Page) {
  await openChatPicker(a);
  await tile(a, "Happy").click();
  await expect(stage(a)).toBeVisible();
  await expect(overlay(a)).toHaveCount(0);
  await a.locator("#rm-composer-input").fill("look at this cat");
  await a.locator("#rm-composer-input").press("Enter");
  await expect(stage(a)).toBeHidden({ timeout: 20_000 });
  const file = gifBytes("typing-cat");
  await expect(b.locator(received).first()).toBeVisible({ timeout: 30_000 });
  expect(await shown(b, received)).toBe(sha(file));
  await expect(b.locator(".rm-msg-row.theirs", { hasText: "look at this cat" })).toBeVisible();
  // neither the message nor the file left in the clear
  const sent = (await a.evaluate(() => (window as any).sent as string[])).join("\n");
  expect(sent).not.toMatch(/radica-cm1|look at this cat/);
  const clear = await a.evaluate(async () => [...((await import("/src/freenet.ts")).freenet as any).offlineMedia.values()].some((m: Uint8Array) => String.fromCharCode(...m.subarray(0, 4)) === "GIF8"));
  expect(clear).toBe(false);
}

test("a GIF sent in a private chat reaches the other person encrypted, its bytes unchanged", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1), false);
  const other = await otherSide(page);
  const [a, b] = [await me(page), await me(other)];
  // their signed profile, which names the key to write to
  const feed = await other.evaluate((b) => localStorage.getItem(`freenet_feed_${b}`), b);
  await page.evaluate(([b, feed]) => void (feed && localStorage.setItem(`freenet_feed_${b}`, feed)), [b, feed]);
  await openDm(other, a);
  await openDm(page, b);
  await sendAndReceive(page, other);
  await other.context().close();
});

test("a GIF sent in a group reaches another member encrypted, its bytes unchanged", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1), false);
  const other = await otherSide(page);
  const invite = await page.evaluate(async () => {
    const f = (await import("/src/freenet.ts")).freenet as any;
    const room = await f.createPrivateRoom(f.identity, "Cat lovers", []);
    const key: Uint8Array = await f.privateRooms.getPrivateRoomKey(f.identity, room);
    return { roomId: room.id, name: "Cat lovers", creator: room.creator, keyHex: [...key].map((x) => x.toString(16).padStart(2, "0")).join("") };
  });
  await other.evaluate(async (invite) => {
    const f = (await import("/src/freenet.ts")).freenet as any;
    await f.joinPrivateRoomFromInvite(f.identity, invite);
  }, invite);
  for (const p of [other, page]) {
    await p.click("#open-chat-btn");
    await p.locator(".rm-conv-item", { hasText: "Cat lovers" }).first().click();
  }
  await sendAndReceive(page, other);
  await other.context().close();
});

test("chat: a GIF at 60% or more is refused, a stock GIF and a photo at 60% are not", async ({ page }) => {
  const scan = await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await openDm(page, PEER);
  const file = page.locator("#rm-file-image");

  scan.frames = [0.1, 0.6];
  await openChatPicker(page);
  await tile(page, "Happy").click();
  await expect(refused(page)).toHaveCount(1);
  await expect(stage(page)).toBeHidden();
  await file.setInputFiles(device("shrug")); // from the device too
  await expect(refused(page)).toHaveCount(2);
  await expect(stage(page)).toBeHidden();

  scan.frames = [0.6];
  await openChatPicker(page);
  await gifTab(page, "memes").click();
  await tile(page, "Typing Cat").click();
  await expect(stage(page)).toBeVisible();
  expect(await shown(page, "#rm-media-stage-preview img")).toBe(sha(gifBytes("typing-cat")));
  await page.click("#rm-media-stage-cancel");
  await file.setInputFiles(await photo(page, 0.6));
  await expect(stage(page)).toBeVisible();
  await page.click("#rm-media-stage-cancel");
  await file.setInputFiles(await photo(page, 0.8)); // and a photo is still refused at 80%
  await expect(page.locator(".toast", { hasText: "Image flagged for adult content." })).toBeVisible();
  await expect(stage(page)).toBeHidden();
});

test("chat: a GIF from the device stays animated, one that is too large becomes a still, a pasted link goes in the text", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await openDm(page, PEER);
  const preview = "#rm-media-stage-preview img";
  await page.locator("#rm-file-image").setInputFiles(device("hundred-points"));
  await expect(stage(page)).toBeVisible();
  expect(await shown(page, preview)).toBe(sha(gifBytes("hundred-points")));
  await page.click("#rm-media-stage-cancel");
  await openChatPicker(page);
  await gifTab(page, "all").click();
  await tile(page, "Cheers").click();
  await expect(stage(page)).toBeVisible();
  expect(await page.locator(preview).evaluate(async (i: HTMLImageElement) => (await (await fetch(i.src)).blob()).type)).toBe("image/webp");
  await page.click("#rm-media-stage-cancel");
  const input = page.locator("#rm-composer-input");
  await input.fill("see");
  await openChatPicker(page);
  await overlay(page).locator(".gif-picker-input").fill("https://pictures.example/cat.gif");
  await page.keyboard.press("Enter");
  await expect(input).toHaveValue("see\nhttps://pictures.example/cat.gif");
  await expect(stage(page)).toBeHidden();
});

test("chat: a GIF chosen for one conversation never lands in another", async ({ page }) => {
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  const input = page.locator("#rm-composer-input");
  for (const pick of ["share", "stock", "link"]) {
    await openDm(page, PEER);
    await openChatPicker(page);
    await openDm(page, OTHER); // a notification opened meanwhile
    await page.waitForTimeout(300);
    if (pick === "share") await tile(page, "Happy").click();
    else if (pick === "stock") {
      await gifTab(page, "memes").click();
      await tile(page, "Typing Cat").click();
    } else {
      await overlay(page).locator(".gif-picker-input").fill("https://pictures.example/cat.gif");
      await page.keyboard.press("Enter");
    }
    await expect(overlay(page)).toHaveCount(0);
    await page.waitForTimeout(700);
    await expect(stage(page), pick).toBeHidden();
    await expect(input, pick).toHaveValue("");
  }
  // back in the first one: not there either
  await openDm(page, PEER);
  await page.waitForTimeout(300);
  await expect(stage(page)).toBeHidden();
});

test("comment: a GIF at 60% or more is refused, a stock GIF and a photo at 60% are not", async ({ page }) => {
  const scan = await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1));
  await page.fill("#post-caption", "comment on me");
  await publishBtn(page).click();
  const card = page.locator("#posts-container .gram-card", { hasText: "comment on me" }).first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  const staging = card.locator(".comment-staging"), file = card.locator(".comment-file-input");
  scan.frames = [0.1, 0.6];
  await card.locator(".comment-btn-gif").click();
  await tile(page, "Happy").click();
  await expect(refused(page)).toHaveCount(1);
  await file.setInputFiles(device("shrug"));
  await expect(refused(page)).toHaveCount(2);
  await expect(staging).toBeHidden();
  await file.setInputFiles(await photo(page, 0.6));
  await expect(staging).toContainText("photo.png");
  await card.locator(".comment-staging-remove").click();
  await card.locator(".comment-btn-gif").click();
  await gifTab(page, "memes").click();
  await tile(page, "Typing Cat").click();
  await expect(staging).toContainText("GIF Link");
});

test("on a phone: the attach menu's GIF opens the picker over the chat, and the staged GIF can be sent", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  await stubScanner(page);
  await signIn(page);
  await fakeGifShare(page, LIST.slice(0, 1), false);
  await openDm(page, PEER);
  await page.click("#rm-btn-attach");
  const inside = async (sel: string) => {
    const b = (await page.locator(sel).first().boundingBox())!;
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= 360 && b.y + b.height <= 640, `${sel} ${JSON.stringify(b)}`).toBe(true);
  };
  await inside('.rm-attach-item[data-attach="gif"]');
  await page.click('.rm-attach-item[data-attach="gif"]');
  await expect(tile(page, "Happy").locator("img")).toBeVisible();
  await inside(".gif-picker-modal");
  await tile(page, "Happy").click();
  await expect(stage(page)).toBeVisible();
  await inside("#rm-media-stage");
  await inside("#rm-media-stage-cancel");
  await page.click("#rm-composer-form button[type=submit]");
  const mine = ".rm-msg-row.mine img[src^='blob:']";
  await expect(page.locator(mine).first()).toBeVisible({ timeout: 30_000 });
  expect(await shown(page, mine)).toBe(sha(gifBytes("typing-cat")));
});
