import { test, expect, type Page } from "./offline.ts";

// The interface language (TASK-144). Keys used in the code: tests/i18n.test.ts. Here: the fixed markup, as a browser serialises it.
// The language is switched through Settings: the dev server may give an import("/src/i18n.ts") from the page a copy of its own.

const html = (p: Page) => p.locator("html");

/** By id only: the page may be in Italian. */
async function signIn(page: Page) {
  page.on("dialog", (d) => d.accept());
  await page.goto("/");
  await page.locator("#guest-signin-btn").click();
  await page.locator("#create-new-key-btn").click();
  await expect(page.locator("#identity-modal")).toBeHidden({ timeout: 20_000 });
  await page.click("#welcome-skip-btn");
  await expect(page.locator("#welcome-modal")).toBeHidden({ timeout: 15_000 });
}

async function chooseLanguage(page: Page, lang: "auto" | "en" | "it") {
  await page.locator("#settings-open-btn").evaluate((b: HTMLElement) => b.click()); // behind More
  await expect(page.locator("#settings-modal")).toBeVisible();
  await page.selectOption("#ui-lang-select", lang);
}

/** Every text and attribute of `sel`, to compare before and after. */
const wording = (page: Page, sel: string) =>
  page.locator(sel).evaluate((root) =>
    [root, ...root.querySelectorAll("*")].flatMap((e) => [
      ...["title", "placeholder", "aria-label"].map((a) => e.getAttribute(a) ?? ""),
      ...[...e.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent!.trim()),
    ]).filter(Boolean),
  );

test("every fixed text of the page, the Messenger shell, call.html and the Guide has its Italian", async ({ page }) => {
  await page.goto("/call.html"); // any page of the dev server: the markup is read from its source, not from a running app
  const result = await page.evaluate(async () => {
    const load = (path: string) => import(/* @vite-ignore */ path);
    const { staticUnits } = await load("/src/i18n.ts");
    const { messengerShellHtml } = await load("/src/messengerShell.ts");
    const app: Record<string, string> = (await load("/src/locales/it/index.ts")).default;
    const source = async (url: string) => (await fetch(url)).text();
    const roots = { "index.html": await source("/index.html"), Messenger: messengerShellHtml(), "call.html": await source("/call.html") };
    const guide: Record<string, string> = (await load("/src/locales/it/guide.ts")).default;
    const body = (markup: string) => new DOMParser().parseFromString(markup, "text/html").body;
    const all: [string, Element][] = Object.entries(roots).map(([name, markup]) => [name, body(markup)]);
    all.push(["Guide", body(roots["index.html"]).querySelector("#guide-modal")!]); // the walk of the page skips it
    return all.map(([name, root]) => {
      const it = name === "Guide" ? { ...app, ...guide } : app;
      const keys: string[] = staticUnits(root);
      return { name, count: keys.length, missing: keys.filter((k) => !Object.hasOwn(it, k)).map((k) => `${name}: ${k}`) };
    });
  });
  expect(result.flatMap((r) => r.missing)).toEqual([]);
  // the walk really read them (about 900, 60 and 30 when written)
  expect(result.find((r) => r.name === "index.html")!.count).toBeGreaterThan(500);
  for (const r of result) expect(r.count, r.name).toBeGreaterThan(15);
});

test("the language changes live, both ways, and is kept", async ({ page }) => {
  await signIn(page);
  await page.click("#open-chat-btn"); // builds the Messenger shell in English
  const search = page.locator("#rm-inbox-search");
  await expect(search).toHaveAttribute("placeholder", "Search contacts, groups, or channels…");
  await page.evaluate(() => ((window as unknown as { samePage: boolean }).samePage = true));

  await chooseLanguage(page, "en");
  const settings = await wording(page, "#settings-modal");
  const rail = await wording(page, "#open-chat-btn");
  const shell = await wording(page, ".rm-inbox-header");

  await page.selectOption("#ui-lang-select", "it");
  await expect(html(page)).toHaveAttribute("lang", "it");
  await expect(page.locator("#settings-modal h3").first()).toHaveText("Impostazioni e preferenze");
  await expect(page.locator("#open-chat-btn")).toHaveAttribute("title", "Messaggi diretti");
  await expect(search).toHaveAttribute("placeholder", /^Cerca /);

  await page.selectOption("#ui-lang-select", "en");
  await expect(html(page)).toHaveAttribute("lang", "en");
  expect(await wording(page, "#settings-modal")).toEqual(settings);
  expect(await wording(page, "#open-chat-btn")).toEqual(rail);
  expect(await wording(page, ".rm-inbox-header")).toEqual(shell);
  expect(await page.evaluate(() => (window as unknown as { samePage?: boolean }).samePage)).toBe(true); // no reload

  await page.selectOption("#ui-lang-select", "it");
  await expect(html(page)).toHaveAttribute("lang", "it");
  await page.reload();
  await expect(html(page)).toHaveAttribute("lang", "it");
  await expect(page.locator("#open-chat-btn")).toHaveAttribute("title", "Messaggi diretti");
  await expect(page.locator("#ui-lang-select")).toHaveValue("it");
});

test("the Guide, opened in English, follows a switch and comes back", async ({ page }) => {
  await signIn(page);
  await page.locator("#guide-open-btn").evaluate((b: HTMLElement) => b.click());
  const title = page.locator("#guide-modal h3").first();
  await expect(title).toContainText("How Radica works");
  await page.click("#guide-close-btn");
  await chooseLanguage(page, "it");
  await page.locator("#guide-open-btn").evaluate((b: HTMLElement) => b.click());
  await expect(title).toContainText("Come funziona Radica");
  await page.click("#guide-close-btn");
  await chooseLanguage(page, "en");
  await expect(title).toContainText("How Radica works");
});

test("what people write is not translated, even when it reads like a button", async ({ page }) => {
  await signIn(page);
  await page.fill("#post-caption", "Settings");
  await page.click("#publish-btn");
  const caption = page.locator(".gram-card .gram-caption").filter({ hasText: /^Settings$/ });
  await expect(caption).toHaveCount(1, { timeout: 30_000 });

  await chooseLanguage(page, "it");
  await expect(page.locator("#settings-open-btn")).toContainText("Impostazioni"); // the same word, the app's own
  await page.click("#settings-close-btn");
  await expect(caption).toHaveCount(1);
  await expect(caption).toBeVisible();
});

test.describe("with an Italian browser", () => {
  test.use({ locale: "it-IT" });

  test("the page starts in Italian, and works", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page);
    await expect(html(page)).toHaveAttribute("lang", "it");
    await expect(page.locator("#ui-lang-select")).toHaveValue("auto");
    await expect(page.locator("#publish-btn")).toHaveText("Pianta post");
    await page.click("#open-chat-btn"); // a shell built while the page is Italian
    await expect(page.locator("#rm-inbox-search")).toHaveAttribute("placeholder", /^Cerca /);
    await chooseLanguage(page, "en"); // against the browser's own
    await expect(page.locator("#settings-modal h3").first()).toHaveText("Settings & Preferences");
    expect(errors).toEqual([]);
  });

  test("a catalogue that does not load leaves a working English page", async ({ page }) => {
    let refused = 0;
    await page.route("**/locales/it/**", (r) => (refused++, r.abort()));
    await signIn(page);
    expect(refused).toBeGreaterThan(0);
    await expect(html(page)).toHaveAttribute("lang", "en");
    await expect(page.locator("#publish-btn")).toHaveText("Plant post");
    await chooseLanguage(page, "it");
    await expect(page.locator("#settings-modal h3").first()).toHaveText("Settings & Preferences");
  });

  test("a slow catalogue does not hold the page, which switches when it arrives", async ({ page }) => {
    let release = () => {};
    const arrives = new Promise<void>((r) => (release = r));
    await page.route("**/locales/it/index.ts*", async (r) => (await arrives, r.continue()));
    await page.goto("/");
    await expect(page.locator("#guest-signin-btn")).toHaveText("Sign in / Create key", { timeout: 20_000 });
    await expect(page.locator("#boot-screen")).toBeHidden({ timeout: 20_000 });
    release();
    await expect(html(page)).toHaveAttribute("lang", "it");
    await expect(page.locator("#guest-signin-btn")).toHaveText(/^Accedi/);
  });
});
