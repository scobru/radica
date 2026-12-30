// TASK-162: linked Telegram accounts in a bridged group, with no node and no bridge: its entries are put in the local log.
import { test, expect, type Page } from "./offline.ts";
import { BRIDGE_ISSUERS } from "../../shared/protocol.js";

const BRIDGE = BRIDGE_ISSUERS.telegram; // pinned: badges are offered
const ZOE = "d".repeat(64);

async function openGroup(page: Page) {
  await page.goto("/");
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.getByRole("button", { name: "Create New Keypair" });
  await expect(guestSignIn.or(createKey)).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
  await page.evaluate(
    async ({ BRIDGE, ZOE }) => {
      const { freenet } = await import("/src/freenet.ts");
      const f = freenet as any;
      const room = await f.createPrivateRoom(f.identity, "Bridged garden", []);
      await f.addBridgeToPrivateRoom(f.identity, room.id, BRIDGE);
      f.knownPeers[ZOE] = { display_name: "Zoe Radica" };
      const name = `room/${room.id}`;
      let n = 0;
      const put = (author: string, body: object) => {
        const ts = Date.now() + ++n;
        f.logs.save(name, [...f.logs.entries(name), { author, id: `x${n}`, ts, body: JSON.stringify(body), sig: `${n}`, v: 2, nonce: 0 }]);
        f.applyLog(name);
      };
      const h = "1".repeat(64);
      const say = (author: string, id: string, text: string, linked?: string) => put(author, { type: "chat", message: { id, room_id: room.id, sender: author, text, timestamp: Date.now() + n, linked } });
      put(ZOE, { type: "room_join", roomId: room.id });
      put(ZOE, { type: "bridge_link", roomId: room.id, bridge: BRIDGE, h, exp: 1 });
      put(BRIDGE, { type: "bridge_links", roomId: room.id, net: "telegram", links: { [ZOE]: { h } } });
      say(BRIDGE, "m1", "[Telegram] zoe_outside: linked words", ZOE);
      say(BRIDGE, "m2", "[Telegram] Mallory: other words");
      say(BRIDGE, "m4", "[Telegram] zoe_outside: more of hers", ZOE);
      say(BRIDGE, "m3", "[Telegram] Mallory: forged words", f.me); // I have no link
      f.notifyListeners();
    },
    { BRIDGE, ZOE },
  );
  await page.click("#open-chat-btn");
  // an open group keeps the room as it was when opened: open it again until the page has read the entries above
  await expect(async () => {
    await page.locator(".rm-conv-item", { hasText: "Bridged garden" }).click();
    await expect(page.locator(".rm-sender-label", { hasText: "Zoe Radica" }).first()).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(page.getByText("linked words").last()).toBeVisible();
}

/** The messages of the open thread (the chat list shows the last one too). */
const thread = (page: Page) => page.locator(".rm-sender-label").locator("..");

test("a linked line shows the member and the network; a forged one stays a plain bridged line", async ({ page }) => {
  await openGroup(page);
  const labels = page.locator(".rm-sender-label");
  await expect(labels.filter({ hasText: "Zoe Radica" })).toHaveCount(2);
  await expect(labels.filter({ hasText: "Zoe Radica" }).first()).toContainText("via Telegram");
  await expect(labels.filter({ hasText: "zoe_outside" })).toHaveCount(0);
  await expect(labels.filter({ hasText: "Mallory" })).toHaveCount(2); // m3 names me, who has no link
  await expect(page.locator('[data-edit-msg="m3"]')).toHaveCount(0);

  // removed while the group is open: the member's name goes at the next redraw
  await page.evaluate(async (ZOE) => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as any;
    const room = (await f.getPrivateRooms(f.identity)).find((r: any) => r.bridges);
    await f.kickMemberFromPrivateRoom(f.identity, room.id, ZOE);
    f.notifyListeners();
  }, ZOE);
  await expect(labels.filter({ hasText: "zoe_outside" })).toHaveCount(2);
  await expect(labels.filter({ hasText: "Zoe Radica" })).toHaveCount(0);
});

test("Report on a linked line reports the member and the bridge; Hide author hides that member only", async ({ page }) => {
  await openGroup(page);
  await page.locator('[data-report-bridged="m1"]').dispatchEvent("click");
  await page.click("[data-dialog-ok]");
  await expect(thread(page).filter({ hasText: "linked words" })).toHaveCount(0);
  const targets = () => page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const f = freenet as any;
    return f.logs.entries(`blocklist/${f.me}`).map((e: any) => JSON.parse(e.body)).filter((b: any) => b.type === "report").map((b: any) => b.target).sort();
  });
  // two entries, one after the other: the line is gone after the first
  await expect.poll(targets).toEqual([`${BRIDGE}:m1`, `${ZOE}:m1`].sort());

  await expect(thread(page).filter({ hasText: "more of hers" })).toHaveCount(1);
  await page.locator("[data-hide-linked]").first().dispatchEvent("click");
  await page.click("[data-dialog-ok]");
  await expect(thread(page).filter({ hasText: "more of hers" })).toHaveCount(0);
  await expect(thread(page).filter({ hasText: "other words" })).toHaveCount(1);
});

test("Info → Linked accounts: both public choices start off, the code is shown once, Cancel ends the request", async ({ page }) => {
  await openGroup(page);
  await page.click('[data-menu="rm-header-menu"]');
  await page.click("#rm-btn-drawer-toggle");
  const card = page.locator(".rm-link-card");
  await expect(card).toHaveCount(1);
  await card.locator('[data-link-act="form"]').click();
  await expect(card.locator('[data-link-choice="badge"]')).not.toBeChecked();
  await expect(card.locator('[data-link-choice="user"]')).not.toBeChecked();
  await expect(card.locator('[data-link-choice="user"]')).toBeDisabled();
  await card.locator('[data-link-act="start"]').click();
  await expect(card.locator(".rm-link-code")).toHaveText(/^radica-link [0-9a-f]{48}$/);
  const line = await card.locator(".rm-link-code").innerText();
  const saved = await page.evaluate(() => JSON.stringify(Object.entries(localStorage)));
  expect(saved).toContain("bridge_link");
  expect(saved).not.toContain(line.slice(12, 44));
  await card.locator('[data-link-act="unlink-now"]').click();
  await expect(card.locator('[data-link-act="form"]')).toBeVisible();
  await expect(card.locator(".rm-link-code")).toHaveCount(0);
});
