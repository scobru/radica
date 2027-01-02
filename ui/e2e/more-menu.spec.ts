import { test, expect } from "./offline.ts";

// TASK-186: the Modern layout's More menu lives in the sticky rail, whose stacking context left it under the posts.
test("the open More menu is above the posts, and the closed one leaves the rail where it was", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => localStorage.setItem("radica_ui_layout", "modern"));
  await page.goto("/");
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.getByRole("button", { name: "Create New Keypair" });
  await expect(guestSignIn.or(createKey)).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });

  await page.evaluate(async () => {
    const { ed25519 } = await import("/node_modules/@noble/curves/ed25519.js" as string);
    const { freenet } = await import("/src/freenet.ts" as string);
    const { solvePoW, POST_POW_BITS } = await import("/src/pow.ts" as string);
    const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
    const secret = new Uint8Array(32).fill(7);
    const pubkey = hex(ed25519.getPublicKey(secret));
    const identity = { pubkey, encPub: pubkey, type: "local", sign: (m: string) => hex(ed25519.sign(new TextEncoder().encode(m), secret)) };
    for (let i = 0; i < 5; i++) {
      const proof = await solvePoW(pubkey, Date.now() - i * 1000, POST_POW_BITS);
      await freenet.publishPost(identity, "thought", `Post number ${i} under the menu`, undefined, undefined, undefined, undefined, false, 0, proof);
    }
    freenet.notifyListeners();
  });
  await expect(page.locator("#posts-container .gram-card")).toHaveCount(5);
  await page.evaluate(() => document.querySelector("#posts-container .gram-card")!.scrollIntoView());

  const rail = page.locator(".rail");
  const zIndex = () => rail.evaluate((el) => getComputedStyle(el).zIndex);
  const closed = await zIndex();
  await page.click("#rail-more-btn");
  const menu = page.locator("#ml-more-popover");
  await expect(menu).toBeVisible();
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });

  // what a click would hit, on a grid over the whole menu
  const covered = await menu.evaluate((pop) => {
    const r = pop.getBoundingClientRect();
    const hits = new Set<string>();
    for (let x = r.left + 15; x < r.right - 15; x += 8)
      for (let y = r.top + 15; y < r.bottom - 15; y += 8) {
        const hit = document.elementFromPoint(x, y);
        if (hit && !pop.contains(hit)) hits.add(`${hit.tagName}.${hit.getAttribute("class")}`);
      }
    return [...hits];
  });
  expect(covered).toEqual([]);

  await page.click("#rail-more-btn");
  await expect(menu).toBeHidden();
  expect(await zIndex()).toBe(closed);
});
