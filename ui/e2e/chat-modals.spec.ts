import { test, expect, type Page } from "./offline.ts";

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

test("the chat's safety-number and new-message windows close with their X", async ({ page }) => {
  await signIn(page);
  const sender = Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
  await page.evaluate(async (sender) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; getRoomId(a: string, b: string): string; handlePeerEvent(d: unknown): void };
    f.handlePeerEvent({ type: "chat", message: { id: `m_${Date.now()}`, room_id: f.getRoomId(f.me, sender), sender, recipient: f.me, text: "hello from a stranger", timestamp: Date.now(), sig: "" } });
  }, sender);
  await page.click("#open-chat-btn");
  await page.locator(".rm-conv-item", { hasText: "hello from a stranger" }).first().click();

  await page.click("#rm-inline-verify-btn");
  await expect(page.locator("#rm-safety-modal")).toHaveClass(/\bopen\b/);
  await page.click("#rm-safety-modal-close");
  await expect(page.locator("#rm-safety-modal")).not.toHaveClass(/\bopen\b/);

  await page.click('button[title="New chat, group or channel"]');
  await page.click("#rm-btn-new-chat");
  await expect(page.locator("#rm-new-chat-modal")).toHaveClass(/\bopen\b/);
  await page.click("#rm-new-chat-close");
  await expect(page.locator("#rm-new-chat-modal")).not.toHaveClass(/\bopen\b/);
});

test("a poll can be taken back out of a post before it is planted", async ({ page }) => {
  await signIn(page);
  await page.click("#poll-toggle-btn");
  await page.fill("#poll-options", "yes\nno");
  await page.click("#poll-remove-btn");
  await expect(page.locator("#poll-fields")).toBeHidden();
  await page.click("#poll-toggle-btn");
  await expect(page.locator("#poll-options")).toHaveValue("");
});

test("editing in a room that cannot seal the edit sends nothing in the clear", async ({ page }) => {
  await signIn(page);
  const leaked = await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; editChatMessage(r: string, m: string, t: string): Promise<void> };
    const secret = "a".repeat(64), other = "b".repeat(64);
    const rooms = [`secret_${[f.me, secret].sort().join("_")}`, `unknown_${other}`];
    for (const r of rooms) await f.editChatMessage(r, "m1", "my private words").catch(() => {});
    return Object.keys(localStorage).filter((k) => k.startsWith("freenet_log_")).some((k) => (localStorage.getItem(k) ?? "").includes("my private words"));
  });
  expect(leaked).toBe(false);
});

test("the chat list keeps a steady scroll height while scrolling on a computer", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await signIn(page);
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; getRoomId(a: string, b: string): string; handlePeerEvent(d: unknown): void };
    for (let i = 0; i < 40; i++) {
      const sender = Array.from({ length: 64 }, () => "0123456789abcdef"[Math.floor(Math.random() * 16)]).join("");
      f.handlePeerEvent({ type: "chat", message: { id: `m_${Date.now()}_${i}`, room_id: f.getRoomId(f.me, sender), sender, recipient: f.me, text: `hello ${i}`, timestamp: Date.now() - i * 1000, sig: "" } });
    }
  });
  await page.click("#open-chat-btn");
  await expect(page.locator(".rm-conv-item", { hasText: "hello 39" })).toBeVisible();
  const heights = await page.evaluate(async () => {
    let el = document.querySelector(".rm-conv-item")?.parentElement ?? null;
    while (el && !(el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;
    if (!el) return [];
    const seen = new Set<number>([el.scrollHeight]);
    for (let top = 0; top < el.scrollHeight - el.clientHeight; top += 25) {
      el.scrollTop = top;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      seen.add(el.scrollHeight);
    }
    return [...seen];
  });
  expect(heights).toHaveLength(1);
});

test("in the group member list the buttons never cover a name", async ({ page }) => {
  await page.setViewportSize({ width: 1275, height: 674 });
  await signIn(page);
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const names = ["🌱 The Gardener", "Agent.666", "p", "Averylongnamewithoutanyspaceinsideitatall"];
    const pks = names.map((_, i) => `${i + 1}`.repeat(64));
    names.forEach((display_name, i) => (freenet.knownPeers[pks[i]] = { display_name }));
    // made-up members have no signed join in the room's log, so they are added to what the page reads
    const read = freenet.getPrivateRooms.bind(freenet);
    freenet.getPrivateRooms = async (id) => (await read(id)).map((r) => ({ ...r, members: [...r.members, ...pks], moderators: [pks[0]] }));
  });
  await page.click("#open-chat-btn");
  await page.click('button[title="New chat, group or channel"]');
  await page.click("#rm-btn-create-room");
  await page.fill("#privroom-name-input", "Crowded group");
  await page.click("#create-privroom-submit-btn");
  const item = page.locator(".rm-conv-item", { hasText: "Crowded group" }).first();
  await expect(item).toBeVisible({ timeout: 20_000 });
  await item.click();
  await page.click("#rm-header-peer-trigger");
  const rows = page.locator("#rm-drawer-content .rm-member-row");
  await expect(rows).toHaveCount(5);
  await expect(rows.locator("[data-room-kick]")).toHaveCount(4);

  // the side panel on a computer, then the full page on a tablet and on phones
  for (const width of [1275, 800, 412, 320]) {
    await page.setViewportSize({ width, height: 674 });
    const problems = await rows.evaluateAll((els) =>
      els.flatMap((row) => {
        const box = row.getBoundingClientRect();
        const buttons = [...row.querySelectorAll("button")].map((b) => b.getBoundingClientRect());
        const texts = [...row.querySelectorAll(".rm-member-name > span, .rm-member-sub")].flatMap((el) => {
          const range = document.createRange();
          range.selectNodeContents(el);
          return [...range.getClientRects()];
        });
        const who = row.querySelector(".rm-member-name")!.textContent!.trim().slice(0, 14);
        const out: string[] = [];
        if (texts.some((a) => buttons.some((b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1))) out.push(`${who}: covered`);
        if ([...texts, ...buttons].some((r) => r.left < box.left - 1 || r.right > box.right + 1)) out.push(`${who}: outside the row`);
        return out;
      }),
    );
    expect(problems, `at ${width}px`).toEqual([]);
  }
});

// TASK-177: message requests by Linfa level
const STRANGER = "5a".repeat(32), FRIEND = "6b".repeat(32);
/** A direct message from `sender`, as the page gets one. */
const receive = (page: Page, sender: string, text: string) =>
  page.evaluate(async ([sender, text]) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as unknown as { me: string; getRoomId(a: string, b: string): string; handlePeerEvent(d: unknown): void };
    f.handlePeerEvent({ type: "chat", message: { id: `m_${text}`, room_id: f.getRoomId(f.me, sender), sender, recipient: f.me, text, timestamp: Date.now(), sig: "" } });
  }, [sender, text]);
async function setRequests(page: Page, level: string) {
  await page.locator("#settings-open-btn").evaluate((b: HTMLElement) => b.click());
  await expect(page.locator("#message-requests-select")).toBeEnabled();
  await page.selectOption("#message-requests-select", { label: level });
  await page.click("#settings-close-btn");
}
const badge = (page: Page) => page.locator("#chat-badge");
const chatRow = (page: Page, text: string) => page.locator(".rm-conv-item", { hasText: text });
const chip = (page: Page, filter: string) => page.locator(`.rm-filter-chip[data-filter="${filter}"]`);

for (const width of [1280, 390]) {
  test(`a stranger's message waits under Requests until it is accepted, at ${width}px`, async ({ page }) => {
    const back = () => (width < 700 ? page.click("#rm-btn-mobile-back") : Promise.resolve());
    await page.setViewportSize({ width, height: 844 });
    await signIn(page);
    await setRequests(page, "Sapling · 12+");
    await receive(page, STRANGER, "hello from a stranger");

    await page.click("#open-chat-btn");
    await expect(chip(page, "requests")).toBeVisible();
    await expect(page.locator("#rm-chip-requests-count")).toHaveText("1");
    await expect(page.locator("#rm-chip-unread-count")).toHaveText("0");
    await expect(badge(page)).toBeHidden();
    await expect(page.locator("#rm-request-bar"), "the Chat button opens no request").toBeHidden();
    for (const filter of ["all", "unread", "dm"]) {
      await chip(page, filter).click();
      await expect(chip(page, filter)).toHaveAttribute("aria-pressed", "true");
      await expect(chatRow(page, "hello from a stranger"), filter).toHaveCount(0);
    }
    await chip(page, "all").click();
    await page.fill("#rm-inbox-search", "from a stranger");
    await expect(chatRow(page, "hello from a stranger")).toBeVisible();
    await page.click("#rm-inbox-search-clear");
    await expect(chatRow(page, "hello from a stranger")).toHaveCount(0);

    await chip(page, "requests").click();
    await expect(chatRow(page, "hello from a stranger").locator(".rm-unread-pill"), "still unread").toBeVisible();
    await chatRow(page, "hello from a stranger").click();
    const bar = page.locator("#rm-request-bar");
    await expect(bar).toBeVisible();
    await expect(bar).toContainText("has not reached Sapling yet. They are not told.");
    await expect(page.locator("#rm-request-hide")).toBeVisible();
    await expect(async () => { // once the thread has slid in
      const outside = await bar.evaluate((el) =>
        [el, ...el.querySelectorAll("p, button")].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.left < 0 || r.right > innerWidth + 1;
        }).length);
      expect(outside).toBe(0);
    }).toPass({ timeout: 5000 });

    await back(); // reading it is not an answer
    await chip(page, "all").click();
    await expect(page.locator("#rm-chip-requests-count")).toHaveText("1");
    await expect(chatRow(page, "hello from a stranger")).toHaveCount(0);

    // the choice is kept, and the Chat button still opens no request
    await page.reload();
    await expect(page.locator("#sidebar-name")).not.toHaveText(/^(Guest)?$/); // signed in again
    await page.locator("#settings-open-btn").evaluate((b: HTMLElement) => b.click());
    await expect(page.locator("#message-requests-select")).toBeEnabled();
    await expect(page.locator("#message-requests-select")).toHaveValue("2");
    await expect(async () => { // the start of the page may put its feed back over the chat
      if (!(await page.locator("#rm-inbox-search").isVisible())) await page.click("#open-chat-btn");
      await expect(page.locator("#rm-inbox-search")).toBeVisible({ timeout: 1000 });
    }).toPass();
    await expect(bar).toBeHidden();

    await chip(page, "requests").click();
    await chatRow(page, "hello from a stranger").click();
    await page.click("#rm-request-accept");
    await expect(bar).toBeHidden();
    await back();
    await chip(page, "all").click();
    await expect(chatRow(page, "hello from a stranger")).toBeVisible();
    await expect(chip(page, "requests")).toBeHidden();

    // Off brings back the ones that wait, and the badge counts them
    await receive(page, FRIEND, "hello from another one");
    await expect(page.locator("#rm-chip-requests-count")).toHaveText("1");
    await expect(badge(page)).toBeHidden();
    await setRequests(page, "Off");
    await expect(badge(page)).toHaveText("1");
  });
}

test("a stranger leaves Requests by level once people I follow have answered their posts, and a hidden one leaves for good", async ({ page }) => {
  await signIn(page);
  await setRequests(page, "Sapling · 12+");
  // six posts on one day are 1 point; the answers of somebody I follow are 2 each
  await page.evaluate(async ([stranger, friend]) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as any;
    const getFeed = f.getFeed.bind(f);
    const ts = Date.now() - 3_600_000;
    const w = window as any;
    w.reachable = false;
    w.reads = 0;
    f.refresh = async (pk: string) => (pk === stranger && w.reads++, w.reachable);
    f.getFeed = async (pk: string) => {
      const feed = await getFeed(pk);
      if (pk === f.me) return { ...feed, following: [...feed.following, friend], following_sig: "00" }; // the page takes only a signed list (TASK-182)
      if (pk !== stranger) return feed;
      const posts = Object.fromEntries([1, 2, 3, 4, 5, 6].map((i) => [`p${i}`, {
        id: `p${i}`, author: stranger, category: "thought", caption: `post ${i}`, timestamp: ts + i, sig: "", likes: {},
        comments: { [`${friend}:c${i}`]: { id: `c${i}`, author: friend, text: "well said", timestamp: ts + 60_000 + i, sig: "" } },
      }]));
      return { ...feed, posts };
    };
  }, [STRANGER, FRIEND]);
  await receive(page, STRANGER, "hello from a grown stranger");
  await receive(page, "7c".repeat(32), "hello from a seed");
  await expect(page.locator(`.unfollow-btn[data-pubkey="${FRIEND}"]`), "the page knows whom I follow").toBeAttached();
  await page.click("#open-chat-btn");
  await expect.poll(() => page.evaluate(() => (window as any).reads)).toBeGreaterThan(0);
  await expect(page.locator("#rm-chip-requests-count"), "a feed that cannot be read lets nobody in").toHaveText("2");

  // choosing a level asks again at once
  await page.evaluate(() => void ((window as any).reachable = true));
  await setRequests(page, "Young tree · 40+");
  await setRequests(page, "Sapling · 12+");
  await expect(badge(page)).toHaveText("1");
  await page.click("#open-chat-btn");
  await chip(page, "all").click();
  await expect(chatRow(page, "hello from a grown stranger")).toBeVisible();
  await expect(page.locator("#rm-chip-requests-count")).toHaveText("1");

  await chip(page, "requests").click();
  await chatRow(page, "hello from a seed").click();
  await page.click("#rm-request-hide");
  await page.click(".app-dialog-ok");
  await expect(page.locator("#rm-chip-requests-count")).toHaveText("0");
  await expect(chatRow(page, "hello from a seed")).toHaveCount(0);
});
