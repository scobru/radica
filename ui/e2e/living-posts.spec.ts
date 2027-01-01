import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils.js";
import { test, expect, type Page } from "./offline.ts";

// TASK-178: living posts on the page. Who gives how much time is in tests/livingPosts.test.ts. No node here: other people's
// posts and waterings are put in as the network would have left them, and the clock is the page's.

const HOUR = 3_600_000, DAY = 24 * HOUR;
const START = Date.UTC(2027, 0, 13, 9); // a Wednesday morning, so a few hours more are still the same UTC day
const secrets = new Map(["a", "b", "c"].map((d) => d.repeat(64)).map((s) => [bytesToHex(ed25519.getPublicKey(hexToBytes(s))), s]));
const [ada, bea, cleo] = [...secrets.keys()];
const feed = (p: Page) => p.locator("#posts-container");
const card = (p: Page, text: string) => feed(p).locator(".gram-card", { hasText: text });
const water = (p: Page, text: string) => card(p, text).locator(".lv-water");

async function signIn(page: Page) {
  page.on("dialog", (d) => d.accept());
  await page.clock.install({ time: START });
  // a stored feed is checked when read, so their posts are really signed
  await page.exposeFunction("signAs", (who: string, msg: string) => bytesToHex(ed25519.sign(utf8ToBytes(msg), hexToBytes(secrets.get(who)!))));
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

interface Seed { author: string; text: string; ageH: number; living?: boolean; community?: string }

/** People's posts, as their own Radica publishes them; `loaded`: their waterings were read from the network. Returns the ids. */
async function receive(page: Page, seeds: Seed[], loaded = true): Promise<string[]> {
  return page.evaluate(async ({ seeds, loaded }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { solvePoW, POST_POW_BITS } = await import("/src/pow.ts");
    const ids: string[] = [];
    for (const { author, text, ageH, living, community } of seeds) {
      if (loaded) (freenet as any).logs.markLoaded(`reactions/${author}`);
      const proof = await solvePoW(author, Date.now() - ageH * 3_600_000, POST_POW_BITS);
      const identity = { pubkey: author, encPub: author, type: "local", sign: (msg: string) => (window as any).signAs(author, msg) };
      ids.push((await freenet.publishPost(identity as any, "thought", text, undefined, undefined, undefined, community, false, 0, proof, living)).id);
    }
    (freenet as any).notifyListeners();
    return ids;
  }, { seeds, loaded });
}

/** `by` watered `postId` `agoH` hours ago, as the author's log would say once read. */
async function watered(page: Page, author: string, postId: string, by: string, agoH: number) {
  await page.evaluate(async ({ author, postId, by, agoH }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { stateSlotFor, utcDay } = await import("/src/logfold.ts");
    const f = freenet as any;
    const ts = Date.now() - agoH * 3_600_000;
    const body = { type: "post_water", postId, day: utcDay(ts) };
    const name = `reactions/${author}`;
    f.logs.save(name, [...f.logs.stored(name), { author: by, id: stateSlotFor(body), ts, body: JSON.stringify(body), sig: "" }]);
    f.applyLog(name);
    f.notifyListeners();
  }, { author, postId, by, agoH });
}

/** A Radica link, opened in the page. */
const openHash = (page: Page, hash: string) =>
  page.evaluate((h) => {
    history.replaceState(history.state, "", h); // assigning it also fires popstate, which the app takes for Back
    dispatchEvent(new HashChangeEvent("hashchange", { newURL: location.href }));
  }, hash);

/** I follow `pubkey`: their waterings count a whole day for me. */
async function follow(page: Page, pubkey: string) {
  await openHash(page, `#user=${pubkey}`);
  await page.click("#uview-follow-btn");
  await page.locator("[data-dialog-ok]").click(); // no node: whether I already follow people cannot be read (TASK-182)
  await expect(page.locator("#uview-follow-btn")).toContainText("Following");
  await page.keyboard.press("Escape");
  await expect(page.locator("#user-profile-modal")).toBeHidden();
}

/** My own feed can be read, as with a node: watering asks for it to count my Linfa. */
async function withNode(page: Page) {
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    (freenet as any).refresh = async () => true;
  });
}

async function publish(page: Page, text: string, living: boolean) {
  await page.fill("#post-caption", text);
  if (living) await page.click("#living-toggle-btn");
  await page.click("#publish-btn");
  await expect(card(page, text)).toBeVisible({ timeout: 30_000 });
}

test("publishing: the choice explains itself, is not for events, and marks only that post; my own has no water button", async ({ page }) => {
  await signIn(page);
  const toggle = page.locator("#living-toggle-btn"), note = page.locator("#living-note");
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(note).toBeHidden();
  await toggle.click();
  await expect(note).toContainText("This post withers in 7 days");
  await expect(note).toContainText("do not use it for secrets");
  await page.locator(".composer-tab", { hasText: "Event" }).click();
  await expect(toggle).toBeHidden();
  await expect(note).toBeHidden();
  await page.locator(".composer-tab", { hasText: "Thought" }).click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");

  await publish(page, "my living thought", true);
  const mine = card(page, "my living thought");
  await expect(mine.locator(".lv-strip")).toContainText("Lives 7 more days");
  await expect(mine.locator(".lv-leaf:not(.off)")).toHaveCount(7);
  await expect(mine.locator(".lv-water")).toHaveCount(0);
  await expect(mine.locator(".delete-post-btn")).toHaveCount(1);
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  const marker = () => page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    return Object.values((await freenet.getFeed((freenet as any).me)).posts).map((p) => p.event_date && Date.parse(p.event_date) - p.timestamp);
  });
  await expect.poll(marker).toEqual([7 * DAY]);
});

test("watering: a seed cannot, then one post a day; the other says Tomorrow, and both open again the next UTC day", async ({ page }) => {
  await signIn(page);
  await withNode(page);
  await receive(page, [
    { author: ada, text: "ada living", ageH: 72, living: true },
    { author: bea, text: "bea living", ageH: 48, living: true },
    { author: cleo, text: "cleo normal", ageH: 5 },
  ]);
  await expect(card(page, "ada living")).toContainText("Lives 4 more days");
  await expect(card(page, "cleo normal").locator(".lv-strip, .lv-water")).toHaveCount(0);
  // moderation stays on the card of a living post
  await expect(card(page, "ada living").locator(".hide-user-btn")).toHaveCount(1);
  await expect(card(page, "ada living").locator(".report-post-btn")).toHaveCount(1);

  await water(page, "ada living").click();
  await expect(page.locator(".toast")).toContainText("your plant is still a seed");
  await expect(water(page, "ada living")).toHaveText("Water");

  await publish(page, "my first post", false); // one point: a seedling
  await water(page, "ada living").dblclick(); // in a hurry: still one
  await expect(water(page, "ada living")).toHaveText("Watered");
  await expect(card(page, "ada living")).toContainText("Lives 5 more days");
  await expect(card(page, "ada living")).toContainText("Watered by you");
  await expect(water(page, "bea living")).toHaveText("Tomorrow");
  await water(page, "bea living").click({ force: true }); // aria-disabled, and it still says why
  await expect(page.locator(".toast", { hasText: "You already watered a post today" })).toBeVisible();
  const count = () => page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    return freenet.reactionWaterings().flatMap(([, l]) => l).length;
  });
  expect(await count()).toBe(1);

  // once I am at the top, it is over a normal post of 5 hours ago (mine is newer still), and it sinks back within a day
  const order = async () => (await feed(page).locator(".gram-card .gram-caption").allInnerTexts()).map((s) => s.trim());
  await page.evaluate(() => scrollTo(0, 0));
  await page.clock.fastForward(60_000);
  await expect.poll(order).toEqual(["my first post", "ada living", "cleo normal", "bea living"]);
  await expect(card(page, "ada living").locator(".lv-up")).toBeVisible();

  await page.clock.fastForward(DAY + HOUR);
  await expect(water(page, "bea living")).toHaveText("Water");
  await expect(water(page, "ada living")).toHaveText("Water");
  await expect.poll(order).toEqual(["my first post", "cleo normal", "bea living", "ada living"]);
  await expect(card(page, "ada living").locator(".lv-up")).toHaveCount(0);
});

test("a post withers while on screen, by the minute; its repost says so; a late watering of a friend brings back only an unread one", async ({ page }) => {
  await signIn(page);
  const [id] = await receive(page, [{ author: ada, text: "ada in her last hour", ageH: 7 * 24 - 0.5, living: true }]);
  await receive(page, [{ author: bea, text: `look at this #post=${id}&author=${ada}`, ageH: 1 }]);
  const last = card(page, "ada in her last hour").filter({ has: page.locator(".lv-strip") }).first();
  await expect(last).toContainText("Withers in less than an hour");
  await expect(last).toHaveClass(/lv-dry/);
  await expect(page.locator(".repost-card")).toContainText("ada in her last hour");
  await page.clock.fastForward(HOUR);
  await expect(last).toHaveCount(0);
  await expect(page.locator(".repost-card")).toContainText("This post has withered");
  await expect(page.locator("body")).not.toContainText("ada in her last hour");

  // past its seven days and its log not read yet: nothing flashes; once read, a friend's watering of yesterday shows it
  await follow(page, cleo);
  const [late] = await receive(page, [{ author: bea, text: "bea saved by cleo", ageH: 7 * 24 + 2, living: true }], false);
  await expect.poll(() => page.evaluate(async () => Object.keys((await import("/src/freenet.ts")).freenet.peerCache).length)).toBe(3);
  await expect(card(page, "bea saved by cleo")).toHaveCount(0);
  await watered(page, bea, late, cleo, 30);
  await expect(card(page, "bea saved by cleo")).toContainText("Withers in 21 hours");
});

test("a withered post: gone from feed, search, profile, saved and community; mine is only in My Posts, to delete", async ({ page }) => {
  await signIn(page);
  await publish(page, "my short life", true);
  const [id] = await receive(page, [
    { author: ada, text: "ada was here", ageH: 24, living: true },
    { author: ada, text: "ada stays", ageH: 30 },
    { author: bea, text: "bea in the hub", ageH: 25, living: true, community: "c_radica" },
  ]);
  await page.evaluate(async ({ id }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { toggleSaved } = await import("/src/savedPosts.ts");
    toggleSaved((freenet as any).me, freenet.peerCache[id]);
    (freenet as any).logs.markLoaded(`reactions/${(freenet as any).me}`);
  }, { id });
  const places = async (shown: boolean) => {
    const n = shown ? 1 : 0;
    await page.click("#scope-explore-btn");
    await expect(card(page, "ada stays")).toHaveCount(1);
    await expect(card(page, "ada was here")).toHaveCount(n);
    await expect(card(page, "my short life")).toHaveCount(n);
    await page.click("#scope-saved-btn");
    await expect(card(page, "ada was here")).toHaveCount(n);
    await expect(page.locator("#scope-saved-count")).toHaveText(String(n));
    await page.click("#scope-explore-btn");
    await page.keyboard.press("Control+k");
    await expect(page.locator("#global-search-input")).toBeFocused();
    await page.keyboard.type("ada");
    const found = page.locator(`[role=group][aria-labelledby="gsearch-group-post"] [role=option]`);
    await expect(found).toHaveCount(1 + n);
    await page.keyboard.press("Escape");
    await openHash(page, `#user=${ada}`);
    const profile = page.locator("#user-profile-modal");
    await expect(profile).toContainText("ada stays");
    if (shown) await expect(profile).toContainText("ada was here");
    else await expect(profile).not.toContainText("ada was here");
    await page.keyboard.press("Escape");
    await expect(profile).toBeHidden();
    await page.click("#open-communities-btn");
    const hub = page.locator("#communities-modal");
    await expect(hub.locator(".comm-pill").first()).toBeVisible();
    await expect(hub.getByText("bea in the hub")).toHaveCount(n);
    await page.keyboard.press("Escape");
    await expect(hub).toBeHidden();
  };
  await places(true);
  await page.clock.fastForward(7 * DAY + HOUR);
  await places(false);

  await page.click("#scope-myposts-btn");
  const mine = card(page, "my short life");
  await expect(mine.locator(".lv-strip")).toContainText("Withered");
  await expect(mine.locator(".lv-strip")).toContainText("Only you still see it");
  await mine.locator(".delete-post-btn").click();
  await page.locator("[data-dialog-ok]").click();
  await expect(mine).toHaveCount(0);
});

test("a cold link to a post past its time says so and never shows it", async ({ page }) => {
  await signIn(page);
  const [id] = await receive(page, [{ author: ada, text: "ada long gone", ageH: 9 * 24, living: true }], false);
  await page.evaluate(async () => (await import("/src/durable.ts")).durable.flush?.());
  await page.addInitScript(() => {
    const seen = ((window as any).__toasts = [] as string[]);
    (window as any).__flashed = false;
    new MutationObserver((list) => {
      for (const m of list) for (const n of m.addedNodes) if (n instanceof HTMLElement) {
        if (n.matches(".toast")) seen.push(n.textContent ?? "");
        if (n.textContent?.includes("ada long gone")) (window as any).__flashed = true;
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto("about:blank");
  await page.goto(`/#post=${id}&author=${ada}`);
  const toasts = () => page.evaluate(() => (window as any).__toasts.join("|"));
  // no node: Radica cannot know, and does not call it withered
  await expect.poll(toasts, { timeout: 20_000 }).toContain("This post is past its time, and no watering has been found yet");
  expect(await toasts()).not.toContain("has withered");
  expect(await page.evaluate(() => (window as any).__flashed)).toBe(false);
  // with the log read, the same link says it has withered
  await page.evaluate(async (a) => (await import("/src/freenet.ts") as any).freenet.logs.markLoaded(`reactions/${a}`), ada);
  await openHash(page, `#post=${id}&author=${ada}`);
  await expect.poll(toasts).toContain("This post has withered: nobody watered it in time.");
  expect(await page.evaluate(() => (window as any).__flashed)).toBe(false);
});

/** The visible texts (a closed menu keeps the colours of the last theme) under `root` with a WCAG contrast below 4.5 against what is really behind them, tints composed. */
async function lowContrast(page: Page, root: string): Promise<string[]> {
  return page.evaluate((root) => {
    const ctx = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d", { willReadFrequently: true })!;
    const paint = (colours: string[]) => {
      for (const c of ["#fff", ...colours]) (ctx.fillStyle = c), ctx.fillRect(0, 0, 1, 1);
      return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    };
    const lum = (rgb: number[]) => rgb.map((v) => ((v /= 255), v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
    const texts = [...document.querySelectorAll<HTMLElement>(`${root}, ${root} *`)].filter(
      (e) => e.checkVisibility() && !(e as HTMLButtonElement).disabled && [...e.childNodes].some((n) => n.nodeType === 3 && /[\p{L}\p{N}]/u.test(n.textContent!)),
    );
    if (!texts.length) return [`${root}: no text on the page`];
    return texts.flatMap((el) => {
      const behind: string[] = [];
      for (let e: Element | null = el; e; e = e.parentElement) behind.unshift(getComputedStyle(e).backgroundColor);
      const [a, b] = [lum(paint([...behind, getComputedStyle(el).color])), lum(paint(behind))];
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      return ratio < 4.5 ? [`${ratio.toFixed(2)} ${el.className || el.tagName} "${el.textContent!.trim().slice(0, 30)}"`] : [];
    });
  }, root);
}

test("360 px wide: no sideways scroll, and the tinted cards read well in both themes", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await signIn(page);
  await withNode(page);
  await follow(page, cleo);
  const [risen, dry] = await receive(page, [
    { author: ada, text: "ada risen", ageH: 72, living: true },
    { author: bea, text: "bea dry, with enough words to fill more than one line on a narrow phone", ageH: 7 * 24 + 15, living: true },
    { author: bea, text: "bea plain", ageH: 30 },
  ]);
  await watered(page, ada, risen, cleo, 1);
  await watered(page, bea, dry, cleo, 20);
  await expect(card(page, "ada risen")).toHaveClass(/lv-risen/);
  await expect(card(page, "bea dry")).toHaveClass(/lv-dry/);
  await page.click("#living-toggle-btn");
  const wide = () => page.evaluate(() => {
    const out = [...document.querySelectorAll(".lv-strip, .lv-water, .lv-note, .gram-actions > *, .composer-actions > *")]
      .filter((e) => e.getClientRects().length && (e.getBoundingClientRect().right > innerWidth + 0.5 || e.getBoundingClientRect().left < -0.5))
      .map((e) => e.className);
    return { scroll: document.documentElement.scrollWidth - innerWidth, out };
  });
  for (const lang of ["en", "de", "es", "fr", "it", "pt"]) {
    await page.evaluate(async (l) => (await import("/src/i18n.ts")).setUiLang(l as never), lang);
    expect(await wide(), lang).toEqual({ scroll: 0, out: [] });
  }
  await page.evaluate(async () => (await import("/src/i18n.ts")).setUiLang("en"));
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.waitForTimeout(400); // colours fade from one theme to the other
    await page.screenshot({ path: test.info().outputPath(`${theme}.png`), fullPage: true });
    for (const root of ["#posts-container .lv-risen", "#posts-container .lv-dry", "#living-note", "#living-toggle-btn"]) expect.soft(await lowContrast(page, root), `${theme} ${root}`).toEqual([]);
  }
});
