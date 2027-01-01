import * as ed from "@noble/ed25519";
import { profileMsg4 } from "../src/crypto.ts";
import { test, expect, type Page } from "./offline.ts";

// The box shown when someone I follow goes on air on Spore radio (TASK-157). No node: the people are signed feeds in
// storage, the stations come from a fake appContract, and the page's clock is ours.

async function signIn(page: Page) {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.locator("#create-new-key-btn");
  await expect(guestSignIn.or(createKey).filter({ visible: true }).first()).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

type Dj = { name: string; room: string; station: string; hidden?: boolean };

/** Signed in, following `djs` (their station link is in their signed bio), all on air. Returns their keys. */
async function follow(page: Page, ...djs: Dj[]) {
  await page.clock.install();
  await signIn(page);
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const { radioInstance } = await import("/src/sporeRadio.ts");
    const w = window as unknown as { stations: Record<string, string>; reads: string[] };
    w.stations = {};
    w.reads = [];
    Object.defineProperty(freenet, "isNodeOnline", { get: () => true });
    (freenet as unknown as { appContract(id: string): Promise<Uint8Array | null> }).appContract = async (id) => {
      const room = Object.keys(w.stations).find((r) => radioInstance(r) === id);
      if (!room) return null;
      w.reads.push(room);
      const station = { station_name: w.stations[room], dj_name: "dj", now_playing: "", live: true, ts: Date.now() };
      return new TextEncoder().encode(JSON.stringify({ station, signals: {} }));
    };
  });
  const keys: string[] = [];
  for (const dj of djs) {
    const secret = ed.utils.randomPrivateKey();
    const pk = ed.etc.bytesToHex(await ed.getPublicKeyAsync(secret));
    const profile = { display_name: dj.name, bio: `On air at night. spore:radio:${dj.room}`, avatar_url: "", enc_pub: "", updated_at: 1, v: 3, sig: "" };
    profile.sig = ed.etc.bytesToHex(await ed.signAsync(new TextEncoder().encode(profileMsg4(pk, profile)), secret));
    await page.evaluate(({ pk, profile, dj }) => {
      localStorage.setItem(`freenet_feed_${pk}`, JSON.stringify({ owner: pk, posts: {}, following: [], profile }));
      (window as unknown as { stations: Record<string, string> }).stations[dj.room] = dj.station;
      if (dj.hidden) localStorage.setItem("radica_hidden_users", JSON.stringify([pk]));
      const input = document.querySelector<HTMLInputElement>("#follow-pubkey-input")!;
      input.value = pk;
      input.form!.requestSubmit(); // off screen on a phone
    }, { pk, profile, dj });
    if (!keys.length) await page.locator("[data-dialog-ok]").click(); // no node: whether I already follow people cannot be read, so the first follow asks (TASK-182)
    await expect.poll(() => page.evaluate(async (pk) => (await import("/src/freenet.ts")).freenet.peerBios.has(pk), pk)).toBe(true);
    keys.push(pk);
  }
  return keys;
}

const box = (page: Page) => page.locator("#toast-status .toast-with-action");
const reads = (page: Page) => page.evaluate(() => (window as unknown as { reads: string[] }).reads);
const nextCheck = (page: Page) => page.clock.fastForward(60_000);

test("someone I follow on air: one box, with the station name as text, that does not come back", async ({ page }) => {
  await follow(page, { name: "Marta", room: "notte", station: "<img src=x onerror=alert(1)><b>Notte</b>" });
  await nextCheck(page);
  await expect(box(page)).toHaveCount(1);
  await expect(box(page).locator("span")).toHaveText("📻 Marta is live on Spore radio: <img src=x onerror=alert(1)><b>Notte</b>");
  await expect(box(page).locator("img, b")).toHaveCount(0);

  await page.clock.fastForward(8_000);
  await expect(box(page)).toBeVisible();
  await page.clock.fastForward(3_000);
  await expect(box(page)).toHaveCount(0);

  const before = (await reads(page)).length;
  await nextCheck(page);
  await expect.poll(async () => (await reads(page)).length).toBeGreaterThan(before);
  await expect(box(page)).toHaveCount(0);
});

test("the box stays while the pointer or the keyboard focus is on it, then leaves", async ({ page }) => {
  await follow(page, { name: "Marta", room: "notte", station: "Notte Fonda" });
  await nextCheck(page);
  await box(page).hover();
  await page.clock.fastForward(20_000);
  await expect(box(page)).toBeVisible();

  await box(page).getByRole("button", { name: "Open profile" }).focus();
  await page.mouse.move(5, 5);
  await page.clock.fastForward(20_000);
  await expect(box(page)).toBeVisible();

  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await page.clock.fastForward(2_500);
  await expect(box(page)).toHaveCount(0);
});

test("the box closes from its button", async ({ page }) => {
  await follow(page, { name: "Marta", room: "notte", station: "" });
  await nextCheck(page);
  await expect(box(page).locator("span")).toHaveText("📻 Marta is live on Spore radio"); // a station without a name
  await box(page).getByRole("button", { name: "Close" }).click();
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator("#user-profile-modal")).toBeHidden();
});

test("Open profile leads to the live radio card", async ({ page }) => {
  await follow(page, { name: "Marta", room: "notte", station: "Notte Fonda" });
  await nextCheck(page);
  await box(page).getByRole("button", { name: "Open profile" }).click();
  await expect(box(page)).toHaveCount(0);
  await expect(page.locator("#uview-name")).toContainText("Marta");
  const card = page.locator("#user-profile-modal .spore-radio-card");
  await expect(card).toBeVisible({ timeout: 20_000 });
  await page.clock.fastForward(5_000); // cards are filled every 5 s
  await expect(card.locator('[data-status="online"]')).toBeVisible();
  await expect(card).toContainText("Notte Fonda");
});

test("a hidden author gets no box and their station is not read; two people on one station get one box", async ({ page }) => {
  await follow(
    page,
    { name: "Hidden", room: "hidden_room", station: "Hidden FM", hidden: true },
    { name: "Marta", room: "notte", station: "Notte Fonda" },
    { name: "Piero", room: "notte", station: "Notte Fonda" },
  );
  await nextCheck(page);
  await expect(box(page)).toHaveCount(1);
  await expect(box(page)).toContainText("Marta");
  expect(await reads(page)).not.toContain("hidden_room");
});

test("my own station on air: the box speaks to me, once, as soon as I come back to the page", async ({ page }) => {
  await follow(page, { name: "Marta", room: "notte", station: "Notte Fonda" }); // links the same station
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    (freenet as unknown as { updateProfile: unknown }).updateProfile = async (_: unknown, edit: object) => ({ display_name: "Me", avatar_url: "", enc_pub: "", updated_at: 1, sig: "", ...edit });
  });
  await page.click("#edit-profile-btn");
  await page.fill("#modal-bio-input", "On air at night. spore:radio:notte");
  await page.click("#modal-save-btn");
  await expect(page.locator("#sidebar-bio")).toContainText("On air at night");
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(box(page)).toHaveCount(1);
  await expect(box(page).locator("span")).toHaveText("📻 You are live on Spore radio: Notte Fonda");
  await nextCheck(page);
  await expect(box(page)).toHaveCount(0);
});

for (const [locale, open] of [["de-DE", "Profil öffnen"], ["it-IT", "Apri profilo"]]) {
  test.describe(`on a 360 px phone, ${locale}`, () => {
    test.use({ locale, viewport: { width: 360, height: 740 } });

    test("a box with 80-character names fits, above the tab bar", async ({ page }) => {
      await follow(page, { name: "M".repeat(80), room: "notte", station: "W".repeat(80) });
      await nextCheck(page);
      await expect(box(page)).toContainText("W".repeat(80));
      await box(page).evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
      const toast = (await box(page).boundingBox())!;
      const bar = (await page.locator("nav.rail").boundingBox())!;
      expect(bar.y).toBeGreaterThan(600); // it is the bottom bar
      expect(toast.x).toBeGreaterThanOrEqual(0);
      expect(toast.x + toast.width).toBeLessThanOrEqual(360);
      expect(toast.y).toBeGreaterThanOrEqual(0);
      expect(toast.y + toast.height).toBeLessThanOrEqual(bar.y);
      expect(await box(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
      const buttons = box(page).getByRole("button");
      await expect(buttons).toHaveCount(2);
      await expect(buttons.first()).toHaveText(open);
      for (const b of await buttons.all()) {
        const r = (await b.boundingBox())!;
        expect(r.x).toBeGreaterThanOrEqual(toast.x);
        expect(r.x + r.width).toBeLessThanOrEqual(toast.x + toast.width);
        expect(r.y + r.height).toBeLessThanOrEqual(toast.y + toast.height);
        await b.click({ trial: true }); // nothing covers it
      }
    });
  });
}
