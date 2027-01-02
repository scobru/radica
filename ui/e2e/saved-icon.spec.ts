import { test, expect, type Locator, type Page } from "./offline.ts";

// TASK-188: a saved post kept the outlined bookmark; only its thin line changed, to the colour it also has on hover.

async function signIn(page: Page) {
  await page.addInitScript(() => localStorage.setItem("radica_ui_layout", "modern"));
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

/** The bookmark as drawn with the pointer elsewhere: hovering gives an unsaved one the accent colour too. */
async function expectSaved(page: Page, button: Locator, saved: boolean) {
  await page.mouse.move(0, 0);
  const look = () => button.evaluate((b) => {
    const probe = document.body.appendChild(Object.assign(document.createElement("i"), { style: "color: var(--primary)" }));
    const primary = getComputedStyle(probe).color;
    probe.remove();
    const icon = getComputedStyle(b.querySelector("svg path")!);
    return { filled: icon.fill === primary, outline: icon.fill === "none", accent: icon.stroke === primary };
  });
  await expect.poll(look).toEqual({ filled: saved, outline: !saved, accent: saved });
}

/** The card is first drawn with a temporary id, and a save made then is lost: wait for the published post's. */
async function published(quick: Locator) {
  await expect.poll(() => quick.evaluate(async (b) => {
    const { freenet } = await import("/src/freenet.ts" as string);
    return Object.values((await freenet.getFeed(freenet.me)).posts as Record<string, { id: string }>).some((p) => p.id === (b as HTMLElement).dataset.postId);
  }), { timeout: 30_000 }).toBe(true);
}

test("a saved post has a filled bookmark, also after a reload, and an outlined one once unsaved", async ({ page }) => {
  await signIn(page);
  await page.fill("#post-caption", "keep this one");
  await page.locator("#publish-btn").click();
  const card = page.locator("#posts-container .gram-card", { hasText: "keep this one" });
  const quick = card.locator(".ml-quick-save-btn");
  const inMenu = card.locator(".post-more .save-post-btn");
  await published(quick);
  await expectSaved(page, quick, false);
  await expectSaved(page, inMenu, false);

  await quick.click();
  await expectSaved(page, quick, true);
  await expectSaved(page, inMenu, true);

  await page.reload();
  await expect(quick).toBeVisible({ timeout: 30_000 });
  await expectSaved(page, quick, true);

  await card.locator(".post-more summary").click();
  await inMenu.click();
  await expectSaved(page, quick, false);
  await expectSaved(page, inMenu, false);
});

test("Save in Communities fills its bookmark, and empties it again", async ({ page }) => {
  await signIn(page);
  await page.locator("#open-communities-btn").evaluate((b: HTMLElement) => b.click()); // may be behind More
  await page.locator("#reddit-post-comm-select").selectOption("c_radica");
  await page.fill("#reddit-post-title", "keep this thread");
  await page.click("#reddit-publish-btn");
  const save = page.locator(".reddit-post-card", { hasText: "keep this thread" }).locator('[data-raction="save"]');
  await expect(save).toBeVisible({ timeout: 30_000 });
  await expectSaved(page, save, false);
  await save.click();
  await expectSaved(page, save, true);
  await save.click();
  await expectSaved(page, save, false);
});
