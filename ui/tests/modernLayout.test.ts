import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  AUTO_TRANSLATE_KEY,
  RAIL_KEY,
  UI_LAYOUT_KEY,
  UI_PROMO_DISMISSED_KEY,
  createAutoTranslateScheduler,
  dockUnreadTotal,
  filterDockMessages,
  formatFilterChipLabel,
  isModernLayoutActive,
  parseUiLayout,
  selectDockConversations,
  shouldShowLayoutPromo,
  summarizeAuthorBadges,
} from "../src/modernLayout.ts";
import {
  isDurableStorageKey,
  isHashSafeStorageKey,
  isPerDeviceStorageKey,
  isSensitiveStorageKey,
} from "../src/storageKeys.ts";
import { readStyleCss } from "./readStyleCss.ts";
import type { ChatMessage } from "../src/types.ts";

const read = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const ME = "a".repeat(64);
const BOB = "b".repeat(64);
const CAROL = "c".repeat(64);
const SPAM = "d".repeat(64);

test("modernLayout: parseUiLayout, messenger guard, and promo visibility", () => {
  assert.equal(parseUiLayout(null), "classic");
  assert.equal(parseUiLayout(undefined), "classic");
  assert.equal(parseUiLayout("unknown"), "classic");
  assert.equal(parseUiLayout("classic"), "classic");
  assert.equal(parseUiLayout("modern"), "modern");

  assert.equal(isModernLayoutActive("classic", false), false);
  assert.equal(isModernLayoutActive("modern", false), true);
  assert.equal(isModernLayoutActive("modern", true), false, "standalone Messenger never activates Modern layout");

  assert.equal(shouldShowLayoutPromo("classic", false, false), true);
  assert.equal(shouldShowLayoutPromo("classic", true, false), false);
  assert.equal(shouldShowLayoutPromo("modern", false, false), false);
  assert.equal(shouldShowLayoutPromo("classic", false, true), false);
});

test("modernLayout: formatFilterChipLabel marks filtered only when non-default", () => {
  const id = (k: string) => k;
  assert.deepEqual(formatFilterChipLabel("recent", "all", id), { label: "Recent · All", filtered: false });
  assert.deepEqual(formatFilterChipLabel("top24h", "all", id), { label: "Top 24h · All", filtered: true });
  assert.deepEqual(formatFilterChipLabel("recent", "poll", id), { label: "Recent · Polls", filtered: true });
  assert.deepEqual(formatFilterChipLabel("top7d", "moment", id), { label: "Top 7 days · Moments", filtered: true });
});

test("modernLayout: auto-translate scheduler throttles concurrency, skips reverted, failed, and same-language", () => {
  const s = createAutoTranslateScheduler({ maxConcurrent: 1, maxPerBatch: 4 });
  const cands = [
    { key: "p1", from: "en", hasTranslation: false },
    { key: "p2", from: "fr", hasTranslation: false },
    { key: "p3", from: "it", hasTranslation: false },
    { key: "p4", from: "de", hasTranslation: true },
    { key: "p5", from: null, hasTranslation: false },
  ];

  // p1 picked first (maxConcurrent = 1)
  const first = s.pickTargets(cands, "it");
  assert.deepEqual(first.map((c) => c.key), ["p1"]);
  s.markInFlight("p1");
  assert.equal(s.inFlightCount(), 1);
  assert.deepEqual(s.pickTargets(cands, "it"), [], "blocks while in flight");

  // mark p1 failed, p2 reverted -> nothing eligible left
  s.markFailed("p1");
  assert.equal(s.inFlightCount(), 0);
  s.setReverted("p2", true);
  assert.equal(s.isReverted("p2"), true);
  assert.deepEqual(s.pickTargets(cands, "it"), [], "skips failed, reverted, same-lang, translated, null");

  // un-revert p2 -> eligible again
  s.setReverted("p2", false);
  assert.deepEqual(s.pickTargets(cands, "it").map((c) => c.key), ["p2"]);
  s.markInFlight("p2");
  s.markDone("p2");
  assert.equal(s.inFlightCount(), 0);

  s.reset();
  assert.deepEqual(s.pickTargets(cands, "it").map((c) => c.key), ["p1"]);
});

test("modernLayout: summarizeAuthorBadges synthesizes proofs and skips Rooted when configured", () => {
  assert.deepEqual(
    summarizeAuthorBadges({ trustTier: 1, trustLabel: "Rooted", githubPoh: false, googlePoh: false, anteBits: 0, skipRooted: true }),
    { count: 0, items: [] },
  );
  const full = summarizeAuthorBadges({
    trustTier: 2,
    trustLabel: "Verified Human",
    githubPoh: true,
    googlePoh: true,
    anteBits: 24,
    skipRooted: true,
  });
  assert.equal(full.count, 4);
  assert.deepEqual(full.items.map((i) => i.kind), ["trust", "github", "google", "ante"]);
  assert.equal(full.items[3].label, "Veteran · 24b");
});

test("modernLayout: Floating Chat Dock enforces Layer 1 masking and Layer 2 filtering", () => {
  const hidden = new Set([SPAM]);
  const convs = selectDockConversations({
    me: ME,
    isHiddenAuthor: (pk) => hidden.has(pk),
    maskFn: (s) => s.replace(/badword/gi, "*******"),
    items: [
      { peer: ME, roomId: `${ME}:${ME}`, unread: 5, lastTs: 99, preview: "self", online: true },
      { peer: SPAM, roomId: "r-spam", unread: 9, lastTs: 98, preview: "buy now", online: false },
      { peer: BOB, roomId: "r-bob", unread: 2, lastTs: 50, preview: "hello badword", online: true },
      { peer: CAROL, roomId: "r-carol", unread: 0, lastTs: 80, preview: "clean msg", online: false },
      { peer: "e".repeat(64), roomId: "r-rem", unread: 4, lastTs: 95, preview: "removed", online: false, isRemoved: true },
      { peer: "f".repeat(64), roomId: "r-req", unread: 3, lastTs: 96, preview: "request", online: false, isRequest: true },
      { peer: "1".repeat(64), roomId: "r-hidprev", unread: 0, lastTs: 70, preview: "hidden prev", online: false, previewAuthor: SPAM },
    ],
  });
  assert.deepEqual(convs.map((c) => c.peer), [BOB, CAROL]);
  assert.equal(convs[0].preview, "hello *******");
  assert.equal(dockUnreadTotal(convs), 2);

  const msgs: ChatMessage[] = [
    { id: "m1", sender: ME, recipient: BOB, room_id: "r-bob", text: "my badword", timestamp: 1 },
    { id: "m2", sender: BOB, recipient: ME, room_id: "r-bob", text: "their badword", timestamp: 2 },
    { id: "m3", sender: SPAM, recipient: ME, room_id: "r-bob", text: "hidden msg", timestamp: 3 },
  ];
  const shown = filterDockMessages(
    msgs,
    ME,
    (m) => hidden.has(m.sender),
    (s) => s.replace(/badword/gi, "*******"),
  );
  assert.deepEqual(shown.map((m) => m.id), ["m1", "m2"]);
  assert.equal(shown[0].text, "my *******", "author still sees own messages, masked");
  assert.equal(shown[1].text, "their *******");
});

test("modernLayout: storage keys are durable, non-sensitive, and never hash-safe", () => {
  for (const key of [UI_LAYOUT_KEY, UI_PROMO_DISMISSED_KEY, AUTO_TRANSLATE_KEY, RAIL_KEY]) {
    assert.equal(isDurableStorageKey(key), true, key);
    assert.equal(isPerDeviceStorageKey(key), false, key);
    assert.equal(isSensitiveStorageKey(key), false, key);
    assert.equal(isHashSafeStorageKey(key), false, key);
  }
});

test("modernLayout: index.html, CSS scoping, and dock Layer 3 / IME wiring are in place", () => {
  const html = read("../index.html").replace(/<!--[\s\S]*?-->/g, "");
  for (const id of [
    "settings-ui-layout-section",
    "ui-layout-select",
    "auto-translate-toggle",
    "modern-layout-promo",
    "updates-layout-teaser",
    "updates-layout-try-btn",
    "ml-composer-anchor",
    "ml-compose-modal",
    "ml-chat-dock",
    "ml-dock-report-btn",
    "ml-dock-hide-btn",
    "ml-sidebar-search",
    "ml-sidebar-footer",
    "ml-more-popover",
    "ml-rail-compose-btn",
    "ml-rail-toggle-btn",
  ]) {
    assert.ok(html.includes(`id="${id}"`), `missing #${id} in index.html`);
  }
  assert.match(html, /id="ml-compose-modal"[^>]*role="dialog"[^>]*aria-modal="true"/);
  const toggle = html.match(/<button[^>]*id="ml-rail-toggle-btn"[^>]*>/)![0];
  assert.match(toggle, /class="[^"]*\bml-only messenger-hide\b/, "only in the Modern layout, never in the Messenger");
  assert.match(toggle, /aria-label="Collapse sidebar"/);
  assert.match(toggle, /aria-expanded="true"/);

  const css = readStyleCss();
  assert.match(css, /\.ml-only\s*\{\s*display:\s*none\s*!important;/);
  assert.match(css, /\.ml-beta-pill\s*\{/);
  assert.match(css, /html\[data-ui="modern"\] body:not\(\.messenger-mode\)/);

  const modernCss = read("../src/styles/20-modern-layout.css");
  assert.doesNotMatch(
    modernCss,
    /\.ml-only:not\(\[hidden\]\)\s*\{\s*display:\s*revert/,
    "blanket .ml-only revert leaks desktop elements onto mobile/guest views",
  );
  const desktopBlock = modernCss.match(/@media\s*\(min-width:\s*769px\)\s*\{[\s\S]*?\n\}/)?.[0] ?? "";
  assert.ok(
    desktopBlock.includes("#feed-view > .feed-head"),
    "mobile must keep .feed-head visible; hide it only inside @media (min-width: 769px)",
  );
  const strippedOutsideDesktop = modernCss.replace(/@media\s*\(min-width:\s*769px\)\s*\{[\s\S]*?\n\}/g, "");
  assert.ok(
    !strippedOutsideDesktop.includes("#feed-view > .feed-head"),
    "#feed-view > .feed-head must not be hidden globally outside desktop media query",
  );
  const mobileBlock = modernCss.slice(modernCss.lastIndexOf("@media (max-width: 768px)"));
  assert.match(mobileBlock, /\.feed-scope-nav\s*\{[^}]*flex-wrap:\s*wrap/);

  const uiSrc = read("../src/modernLayoutUi.ts");
  assert.match(uiSrc, /imeComposing\(e\)/);
  assert.match(uiSrc, /freenet\.reportPost\(/);
  assert.match(uiSrc, /hideAuthorWithToast\(/);
  assert.match(uiSrc, /okToPublish\(/);
});
