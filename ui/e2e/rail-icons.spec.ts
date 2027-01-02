import { test, expect, type Locator, type Page } from "./offline.ts";

// TASK-189: the Modern layout's left rail can shrink to icons only. 1280x674 is the maintainer's window.

const TOGGLE = "#ml-rail-toggle-btn";
const html = (p: Page) => p.locator("html");

async function open(page: Page, { layout = "modern", icons = false, textSize = "100" } = {}) {
  await page.setViewportSize({ width: 1280, height: 674 });
  // only where nothing is saved yet: a reload must find what the page itself saved
  await page.addInitScript(([layout, icons, textSize]) => {
    if (localStorage.getItem("radica_ui_layout") !== null) return;
    localStorage.setItem("radica_ui_layout", layout as string);
    localStorage.setItem("radica_text_size", textSize as string);
    if (icons) localStorage.setItem("radica_ui_rail", "icons");
  }, [layout, icons, textSize]);
  await page.goto("/");
}

async function signIn(page: Page) {
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.locator("#create-new-key-btn");
  await expect(guestSignIn.or(createKey).first()).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

/** Posts long enough to change height with the width of the column. */
async function addPosts(page: Page, count: number) {
  await page.evaluate(async (count) => {
    const { ed25519 } = await import("/node_modules/@noble/curves/ed25519.js" as string);
    const { freenet } = await import("/src/freenet.ts" as string);
    const { solvePoW, POST_POW_BITS } = await import("/src/pow.ts" as string);
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    const secret = new Uint8Array(32).fill(7);
    const pubkey = hex(ed25519.getPublicKey(secret));
    const identity = { pubkey, encPub: pubkey, type: "local", sign: (m: string) => hex(ed25519.sign(new TextEncoder().encode(m), secret)) };
    for (let i = 0; i < count; i++) {
      const proof = await solvePoW(pubkey, Date.now() - i * 1000, POST_POW_BITS);
      const text = `Post number ${i}. ` + "The seeds we planted in spring are now taller than the fence. ".repeat(7);
      await freenet.publishPost(identity, "thought", text, undefined, undefined, undefined, undefined, false, 0, proof);
    }
    freenet.notifyListeners();
  }, count);
  await expect(page.locator("#posts-container .gram-card")).toHaveCount(count);
}

const box = async (l: Locator) => (await l.boundingBox())!;
const width = async (l: Locator) => (await box(l)).width;

/** The menu is whole inside the window, beside the rail, and nothing is drawn over it. */
async function expectReadable(page: Page, menu: Locator) {
  await expect(menu).toBeVisible();
  const r = await box(menu);
  const rail = await box(page.locator(".rail"));
  const win = page.viewportSize()!;
  expect(r.x).toBeGreaterThan(rail.x + rail.width - 12);
  expect(r.y).toBeGreaterThanOrEqual(0);
  expect(r.x + r.width).toBeLessThanOrEqual(win.width);
  expect(r.y + r.height).toBeLessThanOrEqual(win.height);
  const covered = await menu.evaluate((pop) => {
    const r = pop.getBoundingClientRect();
    const hits = new Set<string>();
    for (let x = r.left + 15; x < r.right - 15; x += 8)
      for (let y = r.top + 15; y < r.bottom - 15; y += 8) {
        const hit = document.elementFromPoint(x, y);
        if (!hit || !pop.contains(hit)) hits.add(hit ? `${hit.tagName}.${hit.getAttribute("class")}` : "nothing");
      }
    return [...hits];
  });
  expect(covered).toEqual([]);
}

test("the rail collapses by keyboard, gives its room to the feed, and stays collapsed after a reload", async ({ page }) => {
  await open(page);
  await signIn(page);
  const toggle = page.locator(TOGGLE);
  const rail = page.locator(".rail");
  const feed = page.locator(".main-feed");

  await expect(toggle).toHaveAccessibleName("Collapse sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const wideRail = await width(rail);
  const narrowFeed = await width(feed);
  expect(wideRail).toBeGreaterThan(200);
  expect(narrowFeed).toBeLessThanOrEqual(660);

  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(html(page)).toHaveAttribute("data-rail", "icons");
  await expect(toggle).toBeFocused();
  await expect(toggle).toHaveAccessibleName("Expand sidebar");
  await expect(toggle).toHaveAttribute("title", "Expand sidebar");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(await width(rail)).toBeLessThanOrEqual(66);
  expect(await width(feed)).toBeGreaterThan(660);

  await page.reload();
  await expect(html(page)).toHaveAttribute("data-rail", "icons");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  expect(await width(rail)).toBeLessThanOrEqual(66);

  // the narrower desktop widths have their own columns
  await page.setViewportSize({ width: 1000, height: 674 });
  expect(await width(rail)).toBeLessThanOrEqual(66);
  const feedIcons = await width(feed);
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(html(page)).not.toHaveAttribute("data-rail");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  expect(await width(rail)).toBeGreaterThan(190);
  expect(await width(feed)).toBeLessThan(feedIcons - 100);

  await page.setViewportSize({ width: 1280, height: 674 });
  expect(await width(rail)).toBeCloseTo(wideRail, 0);
  expect(await width(feed)).toBeCloseTo(narrowFeed, 0);
});

test("both rails fit a 674px high window, and the collapsed buttons keep their names and badges", async ({ page }) => {
  await open(page);
  await signIn(page);
  const rail = page.locator(".rail");
  const overflow = () => rail.evaluate((el) => [el.scrollHeight - el.clientHeight, el.scrollWidth - el.clientWidth]);
  await page.evaluate(() => {
    for (const id of ["chat-badge", "mail-badge", "notif-badge"]) {
      const b = document.getElementById(id)!;
      b.textContent = "12";
      b.style.display = "";
    }
  });
  expect(await overflow()).toEqual([0, 0]);
  await page.click(TOGGLE);
  await expect(html(page)).toHaveAttribute("data-rail", "icons");
  expect(await overflow()).toEqual([0, 0]);

  for (const [id, name] of [["open-chat-btn", /^Chat\b/], ["open-mail-btn", /^Mail\b/], ["open-notifs-btn", /^Activity\b/], ["open-tree-btn", /^Tree$/], ["ml-rail-compose-btn", /Plant post/]] as const) {
    await expect(page.locator(`#${id}`)).toHaveAccessibleName(name);
  }
  const r = await box(rail);
  for (const id of ["chat-badge", "mail-badge", "notif-badge"]) {
    const b = await box(page.locator(`#${id}`));
    expect(b.x, id).toBeGreaterThanOrEqual(r.x);
    expect(b.x + b.width, id).toBeLessThanOrEqual(r.x + r.width);
  }
  const plant = await box(page.locator("#ml-rail-compose-btn"));
  expect(plant.width).toBeCloseTo(plant.height, 0);
});

for (const textSize of ["100", "130"]) {
  test(`the More and account menus are readable beside the collapsed rail at ${textSize}% text size`, async ({ page }) => {
    await open(page, { icons: true, textSize });
    await signIn(page);
    await addPosts(page, 3);
    await page.evaluate(() => document.querySelector("#posts-container .gram-card")!.scrollIntoView());

    for (const [button, id] of [["#rail-more-btn", "#ml-more-popover"], ["#ml-rail-profile-card", "#ml-profile-menu"]]) {
      await page.click(button);
      await expectReadable(page, page.locator(id));
      await page.click(TOGGLE); // expands the rail
      await expect(page.locator(id)).toBeHidden();
      await page.click(TOGGLE);
      await expect(html(page)).toHaveAttribute("data-rail", "icons");
    }

    // More is placed once, when it opens
    await page.click("#rail-more-btn");
    await expect(page.locator("#ml-more-popover")).toBeVisible();
    await page.setViewportSize({ width: 1200, height: 674 });
    await expect(page.locator("#ml-more-popover")).toBeHidden();
  });
}

test("the post being read stays where it was when the rail changes width", async ({ page }) => {
  await open(page);
  await signIn(page);
  await addPosts(page, 9);
  // the seventh post just under the sticky bar, the end of the sixth behind it
  await expect.poll(() => page.evaluate(() => {
    const bar = document.querySelector(".feed-scope-nav")!.getBoundingClientRect().bottom;
    const gap = document.querySelectorAll("#posts-container .gram-card")[6].getBoundingClientRect().top - bar;
    window.scrollBy({ top: gap - 4, behavior: "instant" }); // again, until the posts coming into view have their real height
    return Math.abs(gap - 4);
  })).toBeLessThan(1);
  for (const state of ["collapsed", "expanded"]) {
    const moved = await page.evaluate(async (toggle) => {
      const card = document.querySelectorAll("#posts-container .gram-card")[6];
      const top = () => card.getBoundingClientRect().top;
      const before = top();
      const height = card.getBoundingClientRect().height;
      document.querySelector<HTMLElement>(toggle)!.click();
      const now = top() - before;
      await new Promise((r) => setTimeout(r, 700));
      return { before, now, later: top() - before, resized: card.getBoundingClientRect().height - height };
    }, TOGGLE);
    expect(moved.resized, `${state}: the post changed height`).not.toBe(0);
    expect(Math.abs(moved.now), `${state}, at once`).toBeLessThanOrEqual(4);
    expect(Math.abs(moved.later), `${state}, 700ms later`).toBeLessThanOrEqual(4);
  }
});

test("the label follows a language change, also for a guest", async ({ page }) => {
  await open(page, { icons: true });
  const toggle = page.locator(TOGGLE);
  await expect(page.locator("#guest-signin-btn")).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-label", "Expand sidebar");
  await page.locator("#settings-open-btn").evaluate((b: HTMLElement) => b.click());
  await page.selectOption("#ui-lang-select", "it");
  await expect(toggle).toHaveAttribute("aria-label", "Espandi barra laterale");
  await expect(toggle).toHaveAttribute("title", "Espandi barra laterale");
  await toggle.evaluate((b: HTMLElement) => b.click());
  await expect(toggle).toHaveAttribute("aria-label", "Comprimi barra laterale");
});

test("Classic, 768px and the Messenger have no toggle and ignore a collapsed rail", async ({ page }) => {
  await open(page, { icons: true });
  const toggle = page.locator(TOGGLE);
  await expect(toggle).toBeVisible();
  await page.setViewportSize({ width: 768, height: 674 });
  await expect(toggle).toBeHidden();
  await page.setViewportSize({ width: 1280, height: 674 });
  await expect(toggle).toBeVisible();

  const railWidth = () => width(page.locator(".rail"));
  await page.evaluate(() => {
    localStorage.setItem("radica_ui_layout", "classic");
    localStorage.setItem("radica_ui_rail", "full");
  });
  await page.reload();
  await expect(html(page)).not.toHaveAttribute("data-rail");
  await expect(toggle).toBeHidden();
  const classic = await railWidth();
  await page.evaluate(() => localStorage.setItem("radica_ui_rail", "icons"));
  await page.reload();
  await expect(html(page)).toHaveAttribute("data-rail", "icons");
  await expect(toggle).toBeHidden();
  expect(await railWidth()).toBe(classic);

  await page.evaluate(() => {
    localStorage.setItem("radica_ui_layout", "modern");
    document.documentElement.setAttribute("data-ui", "modern");
  });
  await expect(toggle).toBeVisible();
  await page.evaluate(() => document.body.classList.add("messenger-mode"));
  await expect(toggle).toBeHidden();
});
