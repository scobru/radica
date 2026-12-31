import { test, expect, type Page } from "./offline.ts";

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
const openMenu = (page: Page) => page.click('[data-menu="rm-inbox-menu"]');
const presenceSwitch = (page: Page) => page.getByRole("menuitemcheckbox", { name: "Show when I'm online" });

test("the online switch is off until ticked, says what it does and survives a reload", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page);
  await page.click("#open-chat-btn");
  await openMenu(page);
  const sw = presenceSwitch(page);
  await expect(sw).toHaveAttribute("aria-checked", "false");
  await expect(sw).toHaveAccessibleDescription(/Only people who follow you back .* You see theirs only while this is on/);
  await expect(sw.locator(".rm-presence-check")).toBeHidden();
  await sw.click();
  await expect(sw, "the menu stays open").toHaveAttribute("aria-checked", "true");
  await expect(sw.locator(".rm-presence-check")).toBeVisible();

  await page.reload();
  await expect(page.locator("#sidebar-name")).not.toHaveText(/^(Guest)?$/); // signed in again
  await expect(async () => { // the start of the page may put its feed back over the chat
    if (!(await page.locator("#rm-inbox-search").isVisible())) await page.click("#open-chat-btn");
    await expect(page.locator("#rm-inbox-search")).toBeVisible({ timeout: 1000 });
  }).toPass();
  await openMenu(page);
  await expect(presenceSwitch(page)).toHaveAttribute("aria-checked", "true");
  await presenceSwitch(page).press("Enter"); // by keyboard too
  await expect(presenceSwitch(page)).toHaveAttribute("aria-checked", "false");
});

test("the online dot is on plain direct messages only: the row and the chat's header", async ({ page }) => {
  page.on("dialog", (d) => d.accept());
  await signIn(page);
  const [ann, ben] = ["a1", "b2"].map((x) => x.repeat(32));
  await page.evaluate(async ([ann, ben]) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as any;
    const w = window as any;
    w.online = new Set<string>();
    f.isPeerOnline = (pk: string) => w.online.has(pk);
    w.setOnline = (...pks: string[]) => {
      w.online = new Set(pks);
      f.setPresenceOn(!f.presenceOn()); // the page hears of it the way it does from presence.ts
    };
    for (const [sender, text] of [[ann, "hello from Ann"], [ben, "hello from Ben"]])
      f.handlePeerEvent({ type: "chat", message: { id: `m_${sender}`, room_id: f.getRoomId(f.me, sender), sender, recipient: f.me, text, timestamp: Date.now(), sig: "" } });
  }, [ann, ben]);
  await page.click("#open-chat-btn");
  const row = (text: string) => page.locator(".rm-conv-item", { hasText: text });
  const header = page.locator("#rm-header-peer-trigger .rm-online-dot");
  await expect(row("hello from Ann")).toBeVisible();
  await expect(page.locator(".rm-online-dot")).toHaveCount(0);

  // everybody "online", me included: Notes still has none
  const setOnline = (...pks: string[]) => page.evaluate((pks) => (window as any).setOnline(...pks), pks);
  const me = await page.evaluate(async () => ((await import("/src/freenet.ts")).freenet as any).me as string);
  await setOnline(ann, me);
  const dot = row("hello from Ann").getByRole("img", { name: "Online" });
  await expect(dot).toBeVisible();
  await expect(row("hello from Ben").locator(".rm-online-dot")).toHaveCount(0);
  await expect(row("Notes").locator(".rm-online-dot")).toHaveCount(0);

  await row("hello from Ann").click();
  await expect(header).toBeVisible();
  // the dot covers neither the lock badge nor the name
  const overlap = await row("hello from Ann").evaluate((el) => {
    const box = (s: string) => el.querySelector(s)!.getBoundingClientRect();
    const [d, b] = [box(".rm-online-dot"), box(".rm-avatar-subbadge")];
    return d.left < b.right && b.left < d.right && d.top < b.bottom && b.top < d.bottom;
  });
  expect(overlap).toBe(false);

  await row("hello from Ben").click();
  await expect(header).toHaveCount(0);
  await row("Notes").first().click();
  await expect(header).toHaveCount(0);

  // a Secret Chat and a group with the same person have none, though their direct message does
  await row("hello from Ann").click();
  await expect(header).toHaveCount(1);
  await page.click('button[title="New chat, group or channel"]');
  await page.click("#rm-btn-create-room");
  await page.fill("#privroom-name-input", "Dotless group");
  await page.click("#create-privroom-submit-btn");
  await expect(row("Dotless group").first()).toBeVisible({ timeout: 20_000 });
  await row("Dotless group").first().click();
  await expect(header).toHaveCount(0);
  await expect(page.locator(".rm-online-dot")).toHaveCount(1);

  await page.click('button[title="New chat, group or channel"]');
  await page.click("#rm-btn-new-chat");
  await page.click("#rm-new-chat-search-btn");
  await page.fill("#rm-new-chat-input", ann);
  await page.click(`[data-action="secret"][data-pk="${ann}"]`);
  await expect(page.locator("#rm-new-chat-modal")).not.toHaveClass(/\bopen\b/);
  await expect(page.locator("#rm-header-peer-trigger")).toContainText("Secret Chat");
  await expect(header).toHaveCount(0);
  await expect(page.locator(".rm-online-dot")).toHaveCount(1);

  // it leaves the row and the open chat at once
  await row("hello from Ann").click();
  await expect(header).toHaveCount(1);
  await setOnline();
  await expect(page.locator(".rm-online-dot")).toHaveCount(0);
});
