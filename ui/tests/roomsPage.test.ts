// TASK-156: the Rooms page (cards, filters, moderation, actions, states). Whether a share is listed at all: publicRooms.test.ts.
import { test } from "node:test";
import assert from "node:assert/strict";
import { setMaskBadWords } from "../src/caption.ts";
import type { LogEntry } from "../src/logfold.ts";
import { buildPrivateRoomInviteLink, createNativeRoomDescriptor } from "../src/nativeRooms.ts";
import type { RoomShareSources } from "../src/publicRooms.ts";
import type { Community, Post } from "../src/types.ts";
import { person } from "./legacyFixtures.ts";

// just enough DOM for createRoomsPage (as in tubePage.test.ts)
const makeEl = () => ({
  innerHTML: "", textContent: "", hidden: false, value: "", dataset: {} as Record<string, string>,
  listeners: {} as Record<string, ((e: unknown) => void)[]>,
  addEventListener(type: string, f: (e: unknown) => void) { (this.listeners[type] ??= []).push(f); },
  openMenus: [] as { open: boolean }[], // the grid's `details[open]`
  querySelectorAll(sel: string) { return sel === "details[open]" ? this.openMenus.filter((d) => d.open) : []; },
});
let els = new Map<string, ReturnType<typeof makeEl>>();
const el = (id: string) => els.get(id) ?? els.set(id, makeEl()).get(id)!;
(globalThis as { document?: unknown }).document = { getElementById: el };
const { createRoomsPage } = await import("../src/roomsPage.ts");

const settle = () => new Promise((r) => setTimeout(r, 40));
/** A click inside the element carrying `attr="value"`; `closest` finds it once, so `withBusy` runs without a button. */
const click = (id: string, attr: string, value: string) => {
  let found = false;
  const closest = (sel: string) => (sel === `[${attr}]` && !found ? ((found = true), { getAttribute: () => value, dataset: { roomsTab: value } }) : null);
  el(id).listeners.click.forEach((f) => f({ target: { closest } }));
};

const alice = person(1);
const bob = person(2);
const post = (author: string, caption: string, id: string, timestamp = 1): Post => ({ id, author, caption, category: "thought", timestamp, sig: "", likes: {}, comments: {} });
async function makeRoom(by: typeof alice, name: string, id: string, is_channel = false) {
  const { room, roomKey } = await createNativeRoomDescriptor(by, name, id, by.pubkey, { is_channel });
  const made: LogEntry = { author: by.pubkey, id: `d_${id}`, ts: 100, body: JSON.stringify({ type: "private_room", room }), sig: "", v: 2 };
  return { id, link: buildPrivateRoomInviteLink(room, roomKey, name), made, keyHex: Buffer.from(roomKey).toString("hex") };
}
const garden = await makeRoom(alice, "Garden <b>talk</b>", "privroom_garden");
const news = await makeRoom(bob, "shit news", "privroom_news", true);

function setup(over: Partial<{ posts: Post[]; bios: RoomShareSources["bios"]; communities: Community[]; me: string }> = {}) {
  els = new Map();
  const s = {
    open: true, node: "online" as "connecting" | "online" | "offline", identity: true,
    posts: over.posts ?? [post(alice.pubkey, garden.link, "p1", 1), post(bob.pubkey, news.link, "p2", 2)],
    hidden: new Set<string>(), reported: new Set<string>(), hiddenPosts: new Set<string>(), members: new Set<string>(),
    logs: new Map([garden, news].map((r) => [r.id, [r.made]])), fail: false,
  };
  const calls: string[] = [];
  const log = (what: string) => (...a: unknown[]) => void calls.push([what, ...a].join(" "));
  const page = createRoomsPage({
    isOpen: () => s.open,
    nodeState: () => s.node,
    getSources: () => ({
      posts: s.posts, captionOf: (p) => p.caption, bios: over.bios ?? [],
      policy: {
        me: over.me ?? "", isAuthorHidden: (pk) => s.hidden.has(pk), isTargetReported: (t) => s.reported.has(t),
        isPostHidden: (p) => (s.hiddenPosts.has(p.id) ? "reported" : null) as never, hiddenCommunities: new Map(),
      },
    }),
    getCommunities: async () => over.communities ?? [],
    peekRoomLog: async (id) => {
      calls.push(`peek ${id}`);
      if (s.fail) throw new Error("timeout");
      return s.logs.get(id) ?? [];
    },
    isMember: (id) => s.members.has(id),
    getAuthorName: (pk) => (pk === alice.pubkey ? "Alice" : "Bob"),
    getAuthorAvatar: () => "avatar:x",
    requireIdentity: (action) => (calls.push(`identity ${action}`), s.identity),
    join: async (link) => void calls.push(`join ${link}`),
    openRoom: log("room"), openAuthor: log("author"), openPost: log("post"), openCommunity: log("community"),
    report: async (...a) => void calls.push(["report", ...a].join(" ")),
    hideAuthor: log("hide"),
  });
  return { page, s, calls };
}
const html = () => el("rooms-grid").innerHTML;
const titles = () => [...html().matchAll(/<h4 class="tube-title">(.*?)<\/h4>/g)].map((m) => m[1]);
const state = () => el("rooms-status").dataset.state;

test("cards: newest first, names escaped and masked, kind from the log, no link or key in the markup", async () => {
  const { page, calls } = setup();
  page.open();
  assert.equal(state(), "checking");
  await settle();
  assert.equal(state(), "done");
  assert.deepEqual(titles(), ["**** news", "Garden &#60;b&#62;talk&#60;/b&#62;"]);
  assert.match(html(), /rooms-kind">Channel<[\s\S]*rooms-kind">Group</);
  assert.equal(el("rooms-count-pill").textContent, "2 rooms");
  assert.equal(el("rooms-empty").hidden, true);
  const painted = JSON.stringify([...els.values()].map((e) => [e.innerHTML, e.textContent, e.dataset]));
  for (const r of [garden, news]) for (const secret of [r.keyHex, r.link, r.id, "join_room"]) assert.ok(!painted.includes(secret), secret.slice(0, 12));
  assert.ok(!/ title=/.test(html()));
  assert.deepEqual(calls.sort(), [`peek ${garden.id}`, `peek ${news.id}`], "looking only reads");
  setMaskBadWords(false);
  try {
    page.render();
    await settle();
    assert.equal(titles()[0], "shit news");
  } finally {
    setMaskBadWords(true);
  }
});

test("search and tabs narrow the list; no match and no rooms say different things", async () => {
  const { page, s } = setup();
  page.open();
  await settle();
  click("rooms-filter-tabs", "data-rooms-tab", "channels");
  assert.deepEqual(titles(), ["**** news"]);
  click("rooms-filter-tabs", "data-rooms-tab", "groups");
  assert.equal(titles().length, 1);
  assert.match(titles()[0], /Garden/);
  click("rooms-filter-tabs", "data-rooms-tab", "all");
  el("rooms-search-input").value = "  GARDEN ";
  el("rooms-search-input").listeners.input[0]({});
  assert.equal(titles().length, 1);
  el("rooms-search-input").value = "zzz";
  el("rooms-search-input").listeners.input[0]({});
  assert.equal(titles().length, 0);
  assert.equal(el("rooms-empty").hidden, false);
  assert.match(el("rooms-empty").textContent, /No rooms match/);
  s.posts = [];
  page.render();
  await settle();
  assert.match(el("rooms-empty").textContent, /No shared rooms yet/);
});

test("removing the link, hiding the author, or a report takes the room off; my own share stays, without Report", async () => {
  const { page, s } = setup();
  page.open();
  await settle();
  const step = async (change: () => void, left: number) => {
    change();
    page.render();
    await settle();
    assert.equal(titles().length, left);
  };
  await step(() => s.hidden.add(bob.pubkey), 1);
  await step(() => s.hidden.clear(), 2);
  await step(() => s.reported.add(`${bob.pubkey}:${news.id}`), 1);
  await step(() => s.reported.clear(), 2);
  await step(() => s.hiddenPosts.add("p2"), 1); // reported or held post
  await step(() => s.hiddenPosts.clear(), 2);
  await step(() => (s.posts = [s.posts[0], post(bob.pubkey, "link removed", "p2", 2)]), 1);
  await step(() => (s.posts = []), 0);

  const mine = setup({ me: bob.pubkey, posts: [post(bob.pubkey, news.link, "p2")] });
  mine.s.hidden.add(bob.pubkey);
  mine.s.reported.add(`${bob.pubkey}:${news.id}`);
  mine.s.hiddenPosts.add("p2");
  mine.page.open();
  await settle();
  assert.equal(titles().length, 1);
  assert.ok(!/data-room-(report|hide)/.test(html()));
});

test("card actions reach the right room, author and source", async () => {
  const c = { id: "c_x", slug: "x", name: "X", description: garden.link, creator_description: garden.link, creator: alice.pubkey, created_at: 5, moderators: [], members: [], deleted_post_ids: [] } as unknown as Community;
  const { page, calls } = setup({ posts: [post(bob.pubkey, news.link, "p2", 9)], communities: [c] });
  page.open();
  await settle();
  calls.length = 0;
  assert.match(html(), /Shared in r\/x/);
  for (const [act, i] of [["source", "0"], ["source", "1"], ["author", "1"], ["report", "0"], ["hide", "0"], ["join", "7"]]) click("rooms-grid", `data-room-${act}`, i);
  assert.deepEqual(calls, [`post p2 ${bob.pubkey}`, "community c_x", `author ${alice.pubkey}`, `report ${bob.pubkey} ${news.id} **** news`, `hide ${bob.pubkey}`]);

  const bio = setup({ posts: [], bios: [[alice.pubkey, { bio: `Hi ${garden.link}`, ts: 1 }]] });
  bio.page.open();
  await settle();
  bio.calls.length = 0;
  assert.match(html(), /Shared on a profile/);
  click("rooms-grid", "data-room-source", "0");
  assert.deepEqual(bio.calls, [`author ${alice.pubkey}`]);
});

test("Join: a guest is asked for an identity, then the link is used; a member gets Open", async () => {
  const { page, s, calls } = setup({ posts: [post(alice.pubkey, garden.link, "p1")] });
  s.identity = false;
  page.open();
  await settle();
  calls.length = 0;
  click("rooms-grid", "data-room-join", "0");
  assert.deepEqual(calls, ["identity join rooms"]);
  s.identity = true;
  click("rooms-grid", "data-room-join", "0");
  assert.equal(calls.at(-1), `join ${garden.link.slice(garden.link.indexOf("#"))}`);
  s.members.add(garden.id);
  page.render();
  await settle();
  assert.ok(!html().includes("data-room-join"));
  click("rooms-grid", "data-room-open", "0");
  assert.equal(calls.at(-1), `room ${garden.id}`);
});

test("reads: none while closed or offline, one per room per opening, a failed one is said and retried on reopening", async () => {
  const { page, s, calls } = setup({ posts: [post(alice.pubkey, garden.link, "p1")] });
  s.open = false;
  page.open();
  await settle();
  assert.deepEqual(calls, []);
  s.open = true;
  s.node = "offline";
  page.open();
  await settle();
  assert.equal(state(), "offline");
  assert.deepEqual(calls, []);
  s.node = "online";
  s.fail = true;
  page.render();
  await settle();
  page.render();
  await settle();
  assert.equal(state(), "unread");
  assert.match(el("rooms-status").textContent, /^1 room could not be checked/);
  assert.equal(el("rooms-empty").hidden, true, "unread is not empty");
  assert.equal(calls.length, 1);
  s.fail = false;
  page.open();
  await settle();
  assert.equal(titles().length, 1);
  page.open();
  await settle();
  assert.equal(calls.length, 2, "a good answer is reused");
});

test("Report and Hide author sit in the card's ⋯ menu with their full names; my own share has no menu", async () => {
  const { page } = setup();
  page.open();
  await settle();
  const menus = [...html().matchAll(/<details class="post-more">([\s\S]*?)<\/details>/g)].map((m) => m[1]);
  assert.equal(menus.length, 2);
  assert.match(menus[0], /<summary class="action-btn" aria-label="More actions">/);
  assert.match(menus[0], /data-room-report="0" aria-label="Report room \*\*\*\* news"/);
  assert.match(menus[0], /data-room-hide="0" aria-label="Hide author Bob"/);
  assert.match(menus[1], /aria-label="Report room Garden &#60;b&#62;talk&#60;\/b&#62;"/);
  assert.ok(!/data-room-(report|hide)/.test(html().replace(/<details[\s\S]*?<\/details>/g, "")), "only in the menu");

  const mine = setup({ me: bob.pubkey });
  mine.page.open();
  await settle();
  assert.equal(titles().length, 2);
  assert.equal(html().match(/<details/g)?.length, 1);
  assert.ok(!html().includes("Hide author Bob"));
});

test("an open menu holds the repaint: its actions still reach the card shown, and closing it shows the new list", async () => {
  const { page, s, calls } = setup();
  page.open();
  await settle();
  const before = html();
  const menu = { open: true };
  el("rooms-grid").openMenus = [menu];
  s.posts = [s.posts[0]]; // Bob's room, the first card, goes away
  page.render();
  await settle();
  assert.equal(html(), before);
  calls.length = 0;
  // a choice in the menu: it closes first, then acts on the card under it
  const button = { getAttribute: () => "0" };
  const closest = (sel: string) => (sel === "details.post-more" ? menu : [".post-more-menu button", "[data-room-hide]"].includes(sel) ? button : null);
  el("rooms-grid").listeners.click.forEach((f) => f({ target: { closest } }));
  assert.equal(menu.open, false);
  assert.deepEqual(calls, [`hide ${bob.pubkey}`]);
  el("rooms-grid").listeners.toggle.forEach((f) => f({}));
  assert.equal(titles().length, 1);
  assert.match(titles()[0], /Garden/);
});

test("typing in the search closes a menu left open, so results are not held back", async () => {
  const { page } = setup();
  page.open();
  await settle();
  const menu = { open: true };
  el("rooms-grid").openMenus = [menu];
  el("rooms-search-input").value = "garden";
  el("rooms-search-input").listeners.input[0]({});
  assert.equal(menu.open, false);
  assert.equal(titles().length, 1);
});

test("listed(): only what this page already verified, with no read, under the moderation of now, never the link or key", async () => {
  const { page, s, calls } = setup();
  assert.deepEqual(await page.listed([]), []);
  assert.deepEqual(calls, [], "before the first opening nothing is known, and nothing is asked");
  page.open();
  await settle();
  const reads = calls.length;
  s.open = false;
  assert.deepEqual((await page.listed([])).map((r) => r.name), ["**** news", "Garden <b>talk</b>"]);
  s.hidden.add(bob.pubkey);
  assert.deepEqual(await page.listed([]), [{ id: garden.id, name: "Garden <b>talk</b>", is_channel: false }]);
  assert.equal(calls.length, reads);
});

test("open(query): the rooms of that name, in every tab; a plain open keeps the reader's own search", async () => {
  const { page } = setup();
  page.open();
  await settle();
  click("rooms-filter-tabs", "data-rooms-tab", "channels");
  page.open("Garden");
  await settle();
  assert.equal(el("rooms-search-input").value, "Garden");
  assert.equal(titles().length, 1);
  assert.match(titles()[0], /Garden/);
  page.open();
  await settle();
  assert.equal(el("rooms-search-input").value, "Garden");
});
