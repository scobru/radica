import { test, expect, type Page } from "./offline.ts";

// TASK-175: the Charts tab of the Living Tree page. What is counted: tests/treeCharts.test.ts.

// a zone where it is about noon now: a post just received must not fall on another day halfway through a test
const behind = new Date().getUTCHours() - 12;
test.use({ timezoneId: `Etc/GMT${behind < 0 ? "" : "+"}${behind}` });

const slider = (p: Page) => p.locator("#tree-time-slider");
const total = (p: Page, key: string) => p.locator(`[data-chart=${key}] [data-chart-total]`);
const cursors = (p: Page) => p.locator(".tree-chart-cursor").evaluateAll((els) => els.map((e) => Number(e.getAttribute("x1"))));

async function signIn(page: Page) {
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

/** Someone's post, as the network would deliver it, waited for in the feed. */
async function receive(page: Page) {
  await page.evaluate(async (author) => {
    const { freenet } = await import("/src/freenet.ts");
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts");
    const ts = Date.now() - 1000;
    const id = postIdWithPow(ts, await solvePoW(author, ts, POST_POW_BITS));
    (freenet as unknown as { handlePeerEvent(d: unknown): void }).handlePeerEvent({ type: "post", post: { id, author, category: "thought", caption: "basil grows", timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} } });
  }, "b".repeat(64));
  await expect(page.locator("#posts-container .gram-card", { hasText: "basil grows" }).first()).toBeVisible({ timeout: 20_000 });
}

/** Older posts of one author, put where the node's answers are kept. */
async function seed(page: Page, dates: number[]) {
  await page.evaluate(async ({ author, dates }) => {
    const { freenet } = await import("/src/freenet.ts");
    const cache = (freenet as unknown as { peerCache: Record<string, unknown> }).peerCache;
    for (const timestamp of dates) cache[`${author}:old${timestamp}`] = { id: `old${timestamp}`, author, category: "thought", caption: "old", timestamp, sig: "", likes: {}, comments: {} };
  }, { author: "b".repeat(64), dates });
}

/** The Tree page, then its Charts tab with the arrow key. */
async function openCharts(page: Page) {
  await page.locator("#open-tree-btn").evaluate((b: HTMLElement) => b.click()); // the rail is hidden on a phone
  await expect(page.locator("#tree-tab-tree")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#tree-workspace svg.radica-tree-svg")).toBeVisible();
  await expect(page.locator("#tree-charts")).toBeHidden();
  await page.locator("#tree-tab-tree").press("ArrowRight");
  await expect(page.locator("#tree-tab-charts")).toBeFocused();
  await expect(page.locator("#tree-tab-charts")).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".tree-chart-svg")).toHaveCount(3);
}

test("Charts opens with the keyboard, and the time bar, the pointer and Play move all three lines", async ({ page }) => {
  await signIn(page);
  await receive(page);
  await openCharts(page);
  const treeOnly = ["#tree-toolbar", "#tree-workspace", "#tree-repulsion", "#tree-stage-pill"];
  for (const sel of treeOnly) await expect(page.locator(sel)).toBeHidden();

  await expect(total(page, "posts")).toHaveText("1");
  await expect(total(page, "people")).toHaveText("1");
  await expect(total(page, "replies")).toHaveText("0");
  await expect(slider(page)).toHaveAttribute("max", "1");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", /Posts: 1 /);
  const today = await page.locator("#tree-time-label").textContent();
  const end = await cursors(page);

  await slider(page).press("ArrowLeft");
  await expect(total(page, "posts")).toHaveText("0");
  await expect(slider(page)).toHaveAttribute("aria-valuetext", /Posts: 0 /);
  await expect(page.locator("#tree-time-label")).not.toHaveText(today!);
  expect(await cursors(page)).toEqual([48, 48, 48]);

  const svg = page.locator(".tree-chart-svg").nth(1);
  const box = (await svg.boundingBox())!;
  await svg.hover({ position: { x: box.width - 12, y: 80 } });
  await expect(total(page, "posts")).toHaveText("1");
  expect(new Set(await cursors(page)).size).toBe(1);
  expect((await cursors(page))[0]).toBeCloseTo(end[0], 0);
  await svg.hover({ position: { x: 60, y: 80 } });
  await expect(total(page, "posts")).toHaveText("0");

  const play = page.locator("#tree-play-growth-btn");
  await play.click();
  await expect(play).toHaveAttribute("aria-pressed", "true");
  await expect(play).toHaveAttribute("aria-pressed", "false", { timeout: 15_000 });
  await expect(total(page, "posts")).toHaveText("1");
  await expect(page.locator("#tree-time-label")).toHaveText(today!);
  await expect(slider(page)).toHaveValue("1");

  await page.click("#tree-tab-tree");
  await expect(page.locator("#tree-charts")).toBeHidden();
  for (const sel of treeOnly) await expect(page.locator(sel)).toBeVisible();
  await expect(slider(page)).toHaveAttribute("max", "100");
  await expect(slider(page)).toHaveValue("100");
  await expect(slider(page)).not.toHaveAttribute("aria-valuetext");
});

test("Totals, Per day and Per week change what the charts show and leave the cursor on its day", async ({ page }) => {
  await signIn(page);
  const day = 86_400_000;
  await seed(page, [20, 20, 10, 9].map((n, i) => Date.now() - n * day - i));
  await openCharts(page);
  const mode = (name: string) => page.locator(`[data-chart-mode=${name}]`);
  const headings = page.locator(".tree-chart h4");
  const pressed = page.locator("#tree-chart-modes [aria-pressed=true]");
  await expect(pressed).toHaveText("Totals");
  await expect(headings).toHaveText(["People", "Posts", "Replies"]);

  // 20 days ago is the second point; 9 days ago is the 13th, with the other recent post in its week
  await slider(page).fill("12");
  await expect(total(page, "posts")).toHaveText("4");
  const date = await page.locator("#tree-time-label").textContent();
  const at = await cursors(page);
  for (const [name, label, posts, beside] of [["day", "Per day", "1", "that day"], ["week", "Per week", "2", "in the 7 days to this date"]]) {
    await mode(name).click();
    await expect(pressed).toHaveText(label);
    await expect(headings).toHaveText(["Active people", "New posts", "New replies"]);
    await expect(total(page, "posts")).toHaveText(posts);
    await expect(total(page, "people")).toHaveText("1");
    await expect(page.locator("[data-chart=posts] [data-chart-added]")).toHaveText(beside);
    await expect(slider(page)).toHaveValue("12");
    await expect(slider(page)).toHaveAttribute("aria-valuetext", new RegExp(`New posts: ${posts} `));
    await expect(page.locator("#tree-time-label")).toHaveText(date!);
    expect(await cursors(page)).toEqual(at);
  }
  // the choice outlives a visit to the tree; the lens buttons are not touched by it
  await page.click("#tree-tab-tree");
  await expect(page.locator("#tree-toolbar [data-tree-mode].active")).toHaveCount(1);
  await page.click("#tree-tab-charts");
  await expect(pressed).toHaveText("Per week");
  await expect(headings.first()).toHaveText("Active people");
  await mode("totals").click();
  await expect(headings.first()).toHaveText("People");
});

test("with nothing dated there is a message and no time bar, which the tree gets back", async ({ page }) => {
  await signIn(page);
  await page.locator("#open-tree-btn").evaluate((b: HTMLElement) => b.click());
  await page.click("#tree-tab-charts");
  await expect(page.locator(".tree-charts-empty")).toContainText("Nothing with a date yet");
  await expect(page.locator("#tree-growth-bar")).toBeHidden();
  await expect(page.locator("#tree-chart-modes")).toBeHidden();
  await page.click("#tree-tab-tree");
  await expect(page.locator("#tree-growth-bar")).toBeVisible();
});

test("the charts fit from 360 to 1280px, in both themes, over two years, and follow the width", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await signIn(page);
  await receive(page);
  await seed(page, [Date.UTC(2026, 9, 20)]); // the dates on the axis carry the year
  await openCharts(page);
  await page.click("[data-chart-mode=week]");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    for (const width of [360, 424, 768, 1280]) {
      const at = `${theme} ${width}`;
      await page.setViewportSize({ width, height: 740 });
      const over = () => page.evaluate(() => {
        const card = document.querySelector(".tree-page-card")!;
        const host = document.querySelector("#tree-charts")!;
        return {
          page: Math.max(0, document.documentElement.scrollWidth - innerWidth),
          card: Math.max(0, card.scrollWidth - card.clientWidth),
          datesApart: [...host.querySelectorAll("svg")].every((s) => {
            const boxes = [...s.querySelectorAll(".tree-chart-axis:not([dy])")].map((l) => l.getBoundingClientRect());
            return boxes.length >= 2 && boxes.every((b, i) => !i || b.left > boxes[i - 1].right + 4);
          }),
          charts: [...host.querySelectorAll("svg")].map((s) => s.getBoundingClientRect().width - host.clientWidth),
        };
      });
      await expect.poll(over, at).toEqual({ page: 0, card: 0, datesApart: true, charts: [0, 0, 0] });
      await page.screenshot({ path: test.info().outputPath(`${theme}-${width}.png`) });
    }
  }
});
