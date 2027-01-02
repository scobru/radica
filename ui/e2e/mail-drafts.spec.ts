import { test, expect, type Page } from "./offline.ts";

// TASK-187 (issue 644): a saved mail draft can be deleted from the composer, and saving or sending it leaves no copy.

const del = (p: Page) => p.locator("#mail-delete-draft-btn");
const title = (p: Page) => p.locator("#mail-compose-title");
const body = (p: Page) => p.locator("#mail-content-input");
const badge = (p: Page) => p.locator("#mail-drafts-badge");
const cards = (p: Page) => p.locator("#mail-list .mail-item-card");

async function openMail(page: Page) {
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
  await page.click("#open-mail-btn");
}

async function saveNew(page: Page, subject: string, to = "") {
  await page.click("#mail-new-btn");
  await expect(del(page)).toBeHidden();
  await page.fill("#mail-to-input", to);
  await page.fill("#mail-subject-input", subject);
  await body(page).fill(`Text of ${subject}`);
  await page.click("#mail-save-draft-btn");
}

test("saving twice keeps one draft, and Delete removes it only after a yes", async ({ page }) => {
  await openMail(page);
  await saveNew(page, "Seeds");
  await expect(title(page)).toHaveText("Edit Draft");
  await body(page).fill("Second version");
  await page.click("#mail-save-draft-btn");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText("Second version");
  await expect(badge(page)).toHaveText("1");

  await body(page).fill("Not saved yet");
  await del(page).click();
  await page.click("[data-dialog-cancel]");
  await expect(body(page)).toBeVisible();
  await expect(body(page)).toHaveValue("Not saved yet");
  await expect(cards(page)).toHaveCount(1);

  // a new mail has nothing to delete; the draft opened again does
  await page.click("#mail-new-btn");
  await expect(title(page)).toHaveText("New Message");
  await expect(del(page)).toBeHidden();
  await cards(page).click();
  await expect(body(page)).toHaveValue("Second version");

  await del(page).click();
  await page.click("[data-dialog-ok]");
  await expect(page.getByText("Draft deleted.")).toBeVisible();
  await expect(page.locator("#mail-compose-view")).toBeHidden();
  await expect(cards(page)).toHaveCount(0);
  await expect(badge(page)).toBeHidden();

  await page.reload(); // the address brings Mail back
  await page.click("#mail-folder-drafts-btn");
  await expect(page.locator("#mail-list")).toContainText("No messages in drafts.");
  await expect(cards(page)).toHaveCount(0);
});

test("a saved reply is still a reply, and can be deleted", async ({ page }) => {
  await openMail(page);
  await page.click("#mail-folder-inbox-btn");
  await cards(page).first().click();
  await page.click("#mail-reply-btn");
  await expect(del(page)).toBeHidden();
  await page.click("#mail-save-draft-btn");
  await expect(title(page)).toHaveText("Reply");
  await expect(del(page)).toBeVisible();
});

test("sending a saved draft removes it, and not another one opened meanwhile", async ({ page }) => {
  await openMail(page);
  await saveNew(page, "Other");
  await saveNew(page, "Sent one", `bob@${"A".repeat(44)}`);
  await expect(cards(page)).toHaveCount(2);

  // hold the network lookup of the recipient's inbox, so the sending is still going on
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    (freenet as any).getByInstance = () => new Promise((done) => ((window as any).releaseSend = () => done(null)));
  });
  await page.click("#mail-send-btn");
  await page.waitForFunction(() => (window as any).releaseSend);
  await cards(page).filter({ hasText: "Other" }).click();
  await page.evaluate(() => (window as any).releaseSend());

  await expect(page.locator("#mail-read-subject")).toHaveText("Sent one");
  await page.click("#mail-folder-drafts-btn");
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toContainText("Other");
});

test.describe("on a phone, in French", () => {
  test.use({ viewport: { width: 360, height: 740 }, locale: "fr-FR" });

  test("the four buttons are inside the screen", async ({ page }) => {
    await openMail(page);
    await saveNew(page, "Graines");
    await expect(del(page)).toHaveText("Supprimer");
    const buttons = page.locator(".mail-compose-actions button");
    await expect(buttons).toHaveCount(4);
    for (const b of await buttons.all()) {
      await expect(b).toBeVisible();
      const box = (await b.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(360);
    }
  });
});
