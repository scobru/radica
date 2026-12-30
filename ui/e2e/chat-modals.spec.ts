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
