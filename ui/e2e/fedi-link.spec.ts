import { test, expect, type Page } from "./offline.ts";

// TASK-138: `#fedi=<post or account>` links and Identity → Fediverse → Reply to a post. The bridge is a stub: the client's
// poll and its commands are replaced on the prototype, the glue, the page and the routing are the app's own.

const POST = "https://mastodon.example/@bob/116";
const link = (v: string) => `#fedi=${encodeURIComponent(v)}`;
const url = (p: Page) => p.locator("#fedi-reply-url");
const text = (p: Page) => p.locator("#fedi-reply-text");
const send = (p: Page) => p.locator("#fedi-reply-btn");
const panel = (p: Page) => p.locator("#identity-panel-fediverse");
const calls = (p: Page) => p.evaluate(() => (window as any).__fedi.calls as string[][]);
const hash = (p: Page) => p.evaluate(() => location.hash);

async function stubBridge(page: Page) {
  await page.evaluate(async () => {
    const { FedlinkClient } = await import("/src/fedlink.ts");
    const w = ((window as any).__fedi = { calls: [] as string[][], push: null as any, fail: "" });
    const proto = FedlinkClient.prototype as any;
    proto.startPolling = function (onUpdate: unknown) {
      w.push = onUpdate;
      this.stopper = () => void (this.stopper = null);
      return this.stopper;
    };
    for (const name of ["reply", "follow", "claim"])
      proto[name] = async (...args: string[]) => {
        w.calls.push([name, ...args]);
        if (w.fail) throw new Error(w.fail);
        return "id";
      };
  });
}

/** The bridge's next snapshot: connected, the handle claimed or not. */
async function snapshot(page: Page, claimed: boolean) {
  await expect.poll(() => page.evaluate(() => !!(window as any).__fedi.push)).toBe(true);
  await page.evaluate((claimed) => {
    const account = { handle: "me@radica.bridge.example", following: [] };
    (window as any).__fedi.push({
      connection: { state: "connected" },
      status: null,
      claim: claimed ? { state: "claimed", account, handle: account.handle } : { state: "none" },
      account: claimed ? account : null,
      outboxes: [],
      inbox: null,
      error: null,
    });
  }, claimed);
}

async function signIn(page: Page, at = "/") {
  await page.goto(at);
  const guestSignIn = page.locator("#guest-signin-btn");
  const createKey = page.getByRole("button", { name: "Create New Keypair" });
  await expect(guestSignIn.or(createKey)).toBeVisible();
  if (await guestSignIn.isVisible()) await guestSignIn.click();
  await createKey.click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

const follow = (page: Page, h: string) => page.evaluate((h) => void (location.hash = h), h);

test("a post link before the claim fills the disabled form; the claim keeps it and gives the focus once", async ({ page }) => {
  await signIn(page);
  await stubBridge(page);
  await follow(page, link(POST));
  await expect(panel(page)).toBeVisible();
  await expect(url(page)).toHaveValue(POST);
  await expect.poll(() => hash(page)).not.toContain("fedi=");
  await snapshot(page, false);
  for (const f of [url(page), text(page), send(page)]) await expect(f).toBeDisabled();
  await expect(page.locator("#fedi-reply-original")).toHaveAttribute("href", POST);
  await snapshot(page, true);
  await expect(text(page)).toBeEnabled();
  await expect(url(page)).toHaveValue(POST);
  await expect(text(page)).toBeFocused();
  // later polls leave the focus and the text alone
  await text(page).fill("draft");
  await url(page).focus();
  await snapshot(page, true);
  await expect(url(page)).toBeFocused();
  await expect(text(page)).toHaveValue("draft");
  expect(await calls(page)).toEqual([]);
});

test("sending: privacy asked once, a refusal or a failure keeps the text, a sent reply clears the form", async ({ page }) => {
  await signIn(page);
  await stubBridge(page);
  await follow(page, link(POST));
  await snapshot(page, true);
  await text(page).fill("  hello Bob ");
  const dialog = page.locator(".app-dialog");
  await send(page).click();
  await expect(dialog).toContainText("Reply anyway?");
  await dialog.locator("[data-dialog-cancel]").click();
  await expect(dialog).toHaveCount(0);
  expect(await calls(page)).toEqual([]);
  await expect(text(page)).toHaveValue("  hello Bob ");

  await page.evaluate(() => void ((window as any).__fedi.fail = "boom"));
  await send(page).click();
  await dialog.locator("[data-dialog-ok]").click();
  await expect(page.getByText("Could not send the reply: boom")).toBeVisible();
  await expect(text(page)).toHaveValue("  hello Bob ");
  await expect(url(page)).toHaveValue(POST);

  await page.evaluate(() => void ((window as any).__fedi.fail = ""));
  await send(page).click(); // no second privacy question
  await expect(text(page)).toHaveValue("");
  await expect(url(page)).toHaveValue("");
  await expect(page.locator("#fedi-reply-original")).toBeHidden();
  expect(await calls(page)).toEqual([["reply", POST, "hello Bob"], ["reply", POST, "hello Bob"]]);

  // not a post: refused in the form, nothing sent
  for (const bad of ["https://mastodon.example/@bob", "http://mastodon.example/@bob/1", "javascript:alert(1)"]) {
    await url(page).fill(bad);
    await text(page).fill("x");
    await send(page).click();
    await expect(page.locator("#fedi-reply-error")).toBeVisible();
    await expect(page.locator("#fedi-reply-original")).toBeHidden();
  }
  // the on-device check asks before personal data goes out
  await url(page).fill(POST);
  await text(page).fill("write me at bob.rossi@example.com");
  await send(page).click();
  await expect(dialog).toContainText("Local moderation warning");
  await dialog.locator("[data-dialog-cancel]").click();
  expect((await calls(page)).length).toBe(2);
});

test("an account link fills Follow; an invalid one only says so; none of them acts", async ({ page }) => {
  await signIn(page);
  await stubBridge(page);
  for (const bad of ["javascript:alert(1)", "https://freenet-fedlink.com/n/1", ""]) {
    await follow(page, link(bad));
    await expect(page.getByText("This link is not a fediverse post or account.").last()).toBeVisible();
    await expect.poll(() => hash(page)).not.toContain("fedi=");
    await expect(page.locator("#identity-modal")).toBeHidden();
  }
  await follow(page, link("acct:bob@mastodon.example"));
  await snapshot(page, true);
  await expect(page.locator("#fedi-follow-input")).toHaveValue("bob@mastodon.example");
  await expect(page.locator("#fedi-follow-input")).toBeFocused();
  await expect(url(page)).toHaveValue("");
  expect(await calls(page)).toEqual([]);
});

test("a link clicked while a page is open: popstate closes the page and rewrites the hash first, the link still lands", async ({ page }) => {
  await signIn(page);
  await stubBridge(page);
  await page.evaluate(() => document.getElementById("settings-open-btn")!.click());
  await expect(page.locator("#settings-modal")).toBeVisible();
  await expect.poll(() => hash(page)).toBe("#page=settings");
  await page.evaluate((h) => {
    const a = document.createElement("a");
    a.href = h;
    document.body.append(a);
    a.click();
  }, link(POST));
  await expect(panel(page)).toBeVisible();
  await expect(url(page)).toHaveValue(POST);
  await expect.poll(() => hash(page)).not.toContain("fedi=");
});

test("boot link: signed in it fills the form, a guest is told to sign in and nothing is filled", async ({ page }) => {
  await page.goto(`/${link(POST)}`);
  await expect(page.getByText("Sign in, then open the link again.")).toBeVisible();
  await expect(panel(page)).toBeVisible();
  await expect(url(page)).toHaveValue("");
  await expect.poll(() => hash(page)).not.toContain("fedi=");

  await signIn(page);
  await page.goto("about:blank");
  await page.goto(`/${link(POST)}`);
  await expect(panel(page)).toBeVisible({ timeout: 20_000 });
  await expect(url(page)).toHaveValue(POST);
  await expect.poll(() => hash(page)).not.toContain("fedi=");
});
