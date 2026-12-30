import { test, expect, type Page } from "./offline.ts";

// TASK-167: Ctrl+K in a browser. What is found and in what order: tests/globalSearch.test.ts.

const search = (p: Page) => p.locator("#global-search-modal");
const input = (p: Page) => p.locator("#global-search-input");
const rows = (p: Page) => p.locator("#global-search-list [role=option]:not(.is-out)");
const group = (p: Page, kind: string) => p.locator(`[role=group][aria-labelledby="gsearch-group-${kind}"] [role=option]`);
const card = (p: Page, text: string) => p.locator("#posts-container .gram-card", { hasText: text }).first();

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

/** Someone's post, as the network would deliver it, waited for in the feed. */
async function receive(page: Page, digit: string, name: string, caption: string) {
  await page.evaluate(async ({ author, name, caption }) => {
    const { freenet } = await import("/src/freenet.ts");
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts");
    const f = freenet as unknown as { handlePeerEvent(d: unknown): void; knownPeers: Record<string, unknown> };
    f.knownPeers[author] = { display_name: name };
    const ts = Date.now() - 1000;
    const id = postIdWithPow(ts, await solvePoW(author, ts, POST_POW_BITS));
    f.handlePeerEvent({ type: "post", post: { id, author, category: "thought", caption, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} } });
  }, { author: digit.repeat(64), name, caption });
  await expect(card(page, caption)).toBeVisible({ timeout: 20_000 });
}

const expectFocusIn = (p: Page, sel: string) => expect.poll(() => p.evaluate((s) => !!document.activeElement?.closest(s), sel), { message: `focus inside ${sel}` }).toBe(true);

/** Ctrl+K, then the query once the results are collected (an empty query lists the pages). */
async function find(page: Page, query: string) {
  await page.keyboard.press("Control+k");
  await expect(input(page)).toBeFocused();
  await expect(group(page, "page").first()).toBeVisible();
  await page.keyboard.type(query);
}

test("from a half-written post: a person, a post and a page open with the keyboard, and the draft stays", async ({ page }) => {
  await signIn(page);
  await receive(page, "b", "Marta Bianchi", "basil grows on the balcony #herbs");
  await receive(page, "c", "Luca Rossi", "the museum is open on Sunday");
  await page.click("#post-caption");
  await page.keyboard.type("half a thought");

  await find(page, "marta");
  await expect(group(page, "person")).toHaveText([/Marta Bianchi/]);
  await expect(rows(page).first()).toHaveAttribute("aria-selected", "true");
  await expect(input(page)).toHaveAttribute("aria-activedescendant", "gsearch-opt-0");
  await page.keyboard.press("Enter");
  await expect(search(page)).toBeHidden();
  await expect(page.locator("#user-profile-modal")).toBeVisible();
  await expect(page.locator("#user-profile-modal")).toContainText("Marta Bianchi");

  await find(page, "balcony");
  await expect(group(page, "post")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(page.locator("#single-post-modal")).toBeVisible();
  await expect(page.locator("#single-post-body")).toContainText("basil grows on the balcony");
  // the post's own card carries Report and Hide author
  await expect(page.locator("#single-post-body .hide-user-btn")).toHaveCount(1);

  // the arrows move the selection, and wrap; the popup under the search gives way to what opens
  await find(page, "settings");
  await page.keyboard.press("ArrowUp");
  await expect(page.locator("#global-search-list .is-out")).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings-modal")).toBeVisible();
  await expect(page.locator("#single-post-modal")).toBeHidden();

  await find(page, "#herbs");
  await expect(group(page, "tag")).toHaveText([/#herbs/]);
  await page.keyboard.press("Enter");
  await expect(page.locator("#settings-modal")).toBeHidden();
  await expect(card(page, "basil grows")).toBeVisible();
  await expect(card(page, "the museum is open")).toBeHidden();
  await expect(page.locator("#post-caption")).toHaveValue("half a thought");
});

test("Escape, the same keys and a click outside close only the search, and give the focus back", async ({ page }) => {
  await signIn(page);
  await receive(page, "b", "Marta Bianchi", "basil grows on the balcony");
  await page.click("#post-caption");
  for (const close of [() => page.keyboard.press("Escape"), () => page.keyboard.press("Control+k"), () => page.mouse.click(3, 3)]) {
    await find(page, "mar");
    await close();
    await expect(search(page)).toBeHidden();
    await expect(page.locator("#post-caption")).toBeFocused();
    await expect(page.locator("[inert]")).toHaveCount(0);
  }

  // over the shortcuts window, which lists the keys
  await page.keyboard.press("Escape");
  await page.keyboard.press("?");
  await expect(page.locator("#shortcuts-modal")).toBeVisible();
  await expect(page.locator("#shortcuts-modal")).toContainText("Search everything");
  await find(page, "mar");
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();
  await expect(page.locator("#shortcuts-modal")).toBeVisible();
  await expectFocusIn(page, "#shortcuts-modal");
  await page.keyboard.press("Escape");
  await expect(page.locator("#shortcuts-modal")).toBeHidden();

  // over a post whose More menu is open
  await card(page, "basil grows").locator(".post-more summary").click();
  await card(page, "basil grows").locator(".open-single-post-btn").click();
  const detail = page.locator("#single-post-modal");
  await expect(detail.locator(".gram-card")).toBeVisible();
  await detail.locator(".post-more summary").click();
  await expect(detail.locator(".post-more[open]")).toHaveCount(1);
  await find(page, "mar");
  // opening the search is a click, which closes the menu: open it again, so that it is open when Escape comes
  await detail.locator(".post-more").evaluate((d: HTMLDetailsElement) => (d.open = true));
  await page.keyboard.press("Escape");
  await expect(search(page)).toBeHidden();
  await expect(detail).toBeVisible(); // the menu itself goes with any click, the search's own included
  await expectFocusIn(page, "#single-post-modal");
});

test("a person is found by @handle, and no more once hidden", async ({ page }) => {
  await signIn(page);
  await receive(page, "b", "Marta Bianchi", "basil grows on the balcony #herbs");
  await receive(page, "c", "Luca Rossi", "the museum is open on Sunday");
  await page.evaluate((author) => {
    const claim = { author, id: "claim1", ts: Date.now() - 5000, body: JSON.stringify({ type: "handle_claim", handle: "green_thumb" }), sig: "" };
    localStorage.setItem("freenet_log_handles", JSON.stringify({ [`${author}:claim1`]: claim }));
  }, "b".repeat(64));
  await find(page, "@green_thumb");
  await expect(group(page, "person")).toHaveText([/Marta Bianchi\s*@green_thumb/]);
  await expect(group(page, "post")).toHaveCount(1);
  await page.keyboard.press("Escape");

  // the feed's own box finds the author too
  await page.fill("#feed-search-input", "@green_thumb");
  await expect(card(page, "the museum is open")).toBeHidden();
  await expect(card(page, "basil grows")).toBeVisible();
  // and its text is carried over by the button beside it
  await page.click("#global-search-btn");
  await expect(input(page)).toHaveValue("@green_thumb");
  await expect(group(page, "person")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await page.fill("#feed-search-input", "");

  await card(page, "basil grows").locator(".post-more summary").click();
  await card(page, "basil grows").locator(".hide-user-btn").click();
  await page.locator("[data-dialog-ok]").click();
  await expect(page.locator("#posts-container .gram-card", { hasText: "basil grows" })).toHaveCount(0);
  for (const query of ["marta", "@green_thumb", "balcony", "#herbs", "b".repeat(64)]) {
    await find(page, query);
    await expect(page.locator("#global-search-status"), query).toHaveText("No results");
    await expect(rows(page), query).toHaveCount(0);
    await page.keyboard.press("Escape");
  }
  await find(page, "luca");
  await expect(group(page, "person")).toHaveCount(1); // the search itself still works
});

test("a room I am in opens; a listed one I am not in opens Rooms with its name, and joins nothing", async ({ page }) => {
  await signIn(page);
  await page.click("#open-chat-btn");
  await page.click('button[title="New chat, group or channel"]');
  await page.click("#rm-btn-create-room");
  await page.fill("#privroom-name-input", "Pottery circle");
  await page.click("#create-privroom-submit-btn");
  await expect(page.locator(".rm-conv-item", { hasText: "Pottery circle" }).first()).toBeVisible({ timeout: 20_000 });
  await page.click("#rail-home-btn");
  await expect(page.locator("#chat-modal")).toBeHidden();

  // two rooms made by someone else and shared in posts; the node's answer for their logs is the only thing faked
  const invites = await page.evaluate(async () => {
    const { person } = await import("/tests/legacyFixtures.ts");
    const { buildPrivateRoomInviteLink, createNativeRoomDescriptor } = await import("/src/nativeRooms.ts");
    const { freenet } = await import("/src/freenet.ts");
    const maker = person(7);
    const logs: Record<string, unknown[]> = {};
    const links: string[] = [];
    for (const [id, name] of [["privroom_kites", "Kite makers"], ["privroom_chess", "Chess corner"]]) {
      const { room, roomKey } = await createNativeRoomDescriptor(maker, name, id, maker.pubkey, {});
      logs[id] = [{ author: maker.pubkey, id: `d_${id}`, ts: 100, body: JSON.stringify({ type: "private_room", room }), sig: "", v: 2 }];
      links.push(buildPrivateRoomInviteLink(room, roomKey, name));
    }
    const w = window as unknown as { peeks: number };
    w.peeks = 0;
    Object.defineProperty(freenet, "isNodeOnline", { get: () => true });
    freenet.peekRoomLog = async (id: string) => (w.peeks++, (logs[id] ?? []) as never);
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts");
    for (const [i, link] of links.entries()) {
      const ts = Date.now() - 1000 * (i + 1);
      const id = postIdWithPow(ts, await solvePoW(maker.pubkey, ts, POST_POW_BITS));
      (freenet as unknown as { handlePeerEvent(d: unknown): void }).handlePeerEvent({ type: "post", post: { id, author: maker.pubkey, category: "thought", caption: `come in ${link}`, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} } });
    }
    return links;
  });
  expect(invites).toHaveLength(2);
  await expect(card(page, "come in")).toBeVisible({ timeout: 20_000 });
  const peeks = () => page.evaluate(() => (window as unknown as { peeks: number }).peeks);
  const myRooms = () => page.evaluate(async () => {
    const { getIdentity } = await import("/src/crypto.ts");
    const { freenet } = await import("/src/freenet.ts");
    return (await freenet.getPrivateRooms((await getIdentity())!)).map((r) => r.id);
  });
  const before = await myRooms();
  expect(before).toHaveLength(1);

  // not known before the Rooms page was opened, and the search does not go and ask
  await find(page, "kite");
  await expect(page.locator("#global-search-status")).toHaveText("No results");
  expect(await peeks()).toBe(0);
  await page.keyboard.press("Escape");

  await page.locator("#open-rooms-btn").evaluate((b: HTMLElement) => b.click());
  await expect(page.locator("#rooms-grid .rooms-card")).toHaveCount(2, { timeout: 20_000 });
  await page.click("#rooms-close-btn");
  const read = await peeks();

  await find(page, "kite");
  await expect(group(page, "room")).toHaveText([/Kite makers/]);
  expect(await page.locator("#global-search-list").innerHTML()).not.toMatch(/join_room|privroom_|key=/);
  await page.keyboard.press("Enter");
  await expect(page.locator("#rooms-modal")).toBeVisible();
  await expect(page.locator("#rooms-search-input")).toHaveValue("Kite makers");
  await expect(page.locator("#rooms-grid .rooms-card")).toHaveCount(1);
  await expect(page.locator("#rooms-grid [data-room-join]")).toHaveText("Join");
  await expect(page.locator("#chat-modal")).toBeHidden();
  expect(await myRooms()).toEqual(before);
  expect(await peeks()).toBe(read);

  await find(page, "pottery");
  await expect(group(page, "room")).toHaveText([/Pottery circle/]);
  await page.keyboard.press("Enter");
  await expect(page.locator("#chat-modal")).toBeVisible();
  await expect(page.locator("#rm-header-peer-trigger")).toContainText("Pottery circle");
});

test("a guest can search too", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#guest-banner")).toBeVisible();
  await receive(page, "b", "Marta Bianchi", "basil grows on the balcony");
  await find(page, "marta");
  await expect(group(page, "person")).toHaveCount(1);
  await expect(group(page, "post")).toHaveCount(1);
  await group(page, "post").click();
  await expect(page.locator("#single-post-body")).toContainText("basil grows on the balcony");
  await expect(page.locator("#identity-modal")).toBeHidden();
});

test("Messenger mode has no global search", async ({ page }) => {
  await signIn(page);
  await page.goto("/?app=messenger");
  await expect(page.locator("#chat-modal")).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeHidden();
  // the keys are heard: the shortcuts window opens, and does not list the search
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("?");
  await expect(page.locator("#shortcuts-modal")).toBeVisible();
  await expect(page.locator("#shortcuts-modal .shortcut-row", { hasText: "Search everything" })).toBeHidden();
  await page.keyboard.press("Control+k");
  await expect(search(page)).toBeHidden();
});

test("the button and the dialog fit from 320 to 1280px, in both themes", async ({ page }) => {
  await signIn(page);
  await receive(page, "b", "Marta Bianchi", "music while you work, a rather long line that has to be cut at every width of the screen, whatever it is");
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
    for (const width of [320, 390, 769, 1024, 1280]) {
      const at = `${theme} ${width}`;
      await page.setViewportSize({ width, height: 740 });
      await expect(page.locator("#global-search-btn"), at).toBeInViewport({ ratio: 1 });
      await page.click("#global-search-btn");
      await expect(group(page, "page").first()).toBeVisible();
      await page.keyboard.type("mus");
      await expect(group(page, "post")).toHaveCount(1);
      await expect(page.locator(".gsearch-card"), at).toBeInViewport({ ratio: 1 });
      const m = await page.evaluate(() => {
        const list = document.querySelector("#global-search-list")!;
        const rgb = (el: Element, prop: "color" | "backgroundColor") => getComputedStyle(el)[prop];
        return {
          pageOver: document.documentElement.scrollWidth - innerWidth,
          listOver: list.scrollWidth - list.clientWidth,
          rowMin: Math.min(...[...list.querySelectorAll(".gsearch-row")].map((r) => r.getBoundingClientRect().height)),
          font: parseFloat(getComputedStyle(document.querySelector("#global-search-input")!).fontSize),
          text: rgb(list.querySelector(".gsearch-label")!, "color"),
          card: rgb(document.querySelector(".gsearch-card")!, "backgroundColor"),
        };
      });
      expect(m.pageOver, at).toBeLessThanOrEqual(0);
      expect(m.listOver, at).toBeLessThanOrEqual(0);
      expect(m.rowMin, at).toBeGreaterThanOrEqual(44);
      expect(m.font, at).toBeGreaterThanOrEqual(16);
      expect(m.text, at).not.toBe(m.card);
      await page.keyboard.press("Escape");
      await expect(search(page)).toBeHidden();
    }
  }
});
