# TASK-179: Optional Modern Layout (Beta)

## Context & Goal
Scobru (2027-01-01): bring the 7 X-inspired UX improvements (tested in the graphical preview) into Radica **without replacing the current interface immediately**. Both layouts live in the same bundle: **Classic** remains the default (`radica_ui_layout` absent or `"classic"`), and users can opt in to **Modern (Beta)** live and switch back at any time.

Hard limit: **no change to `contract/`, `log-contract/`, `media-contract/`, or their wasm files.**

## Requirements
1. **Dual UI, Classic default.**
   - Stored per persona as durable non-secret key `radica_ui_layout` (`"classic" | "modern"`), mirrored via `delegate.ts` (`nodeGet`/`nodePut("ui-layout")`).
   - Users switch via **Settings → Interface Layout** (`Classic (default)` / `Modern (Beta)`) OR via a subtle dismissible feed pill (`Try the new layout (Beta)` / `✕`, persisted via `radica_ui_promo_dismissed`) and a 1-click `Classic layout` trigger inside Modern mode.
   - Standalone `body.messenger-mode` is unaffected and never activates Modern layout or shows the promo pill.
2. **Idea 1 — Sticky feed scope bar + compact filter popover.**
   - Single sticky translucent bar with `Explore | Following | Fediverse | +` (`Saved`, `My Posts`) and a `Sort · Category ▾` popover on the right.
   - Hides `.feed-head`, `.feed-sort-nav`, `.cat-filters`, and `#trending-tags` at the top of the feed column in Modern mode (with Classic keeping all of them intact).
3. **Idea 2 — Unified borderless composer + Quick Compose modal.**
   - Borderless auto-growing composer with bottom icon toolbar (`Photo/Video`, `Poll`, `Event`, `Living post`, `Draft translate`), compact destination pill, and `Plant post`.
   - Quick Compose modal (`#ml-compose-modal`) opened from the left rail CTA temporarily lifts the **real** `.composer-card` so all moderation, transcoding, polls, events, living posts, and PII checks stay 100% shared, returning it on close, publish, or Escape.
4. **Idea 3 — Focused desktop left rail (228px) with `Tree` always visible.**
   - Always visible in fixed rail: `Home`, `Explore`, `Activity`, `Chat`, `Mail`, `Communities`, **`Tree`**, `Profile`, `More`, plus persistent **`Plant post`** CTA and bottom mini-profile pill with quick menu (`Theme`, `Width`, `Saved`, `Classic layout`, `Identity`, `Settings`).
   - Grouped `More` popover covers all remaining modules in 3 sections: Media & Content (`Moments`, `Tube`, `Music`, `Radio`, `Articles`), Network & Ecosystem (`Rooms`, `Greenhouse`, `Apps`), Account & Radica (`Identity`, `Blocklists` with live badge, `Updates`, `Guide`, `Support`, `Settings`, `Debug` when enabled).
5. **Idea 4 — Discovery right sidebar.**
   - Hides giant `.profile-preview` and floating `.corner-btn` theme/width switches.
   - Top unified search (`Ctrl+K` hint; live filter + Enter/button opens `#global-search-modal` + Clover Search link), compact node status chip (opens Living Tree), Trending card, live Radio quick card, existing `Your roots` and `Communities` cards, and subtle micro-footer (`Updates · Guide · Support · Classic layout`).
6. **Idea 5 — Clean post card + 1-click Save.**
   - Synthesized badge pill (`🛡️ N`) opening popover with full trust/PoH/Ante breakdown (hides inline `.gram-author-badges`).
   - Top-right `⋯` menu (`details.post-more`, keeping `Open post`, `Board`, `Talk`, `Hide`, `Report`).
   - Desktop icon-only `.gram-actions` (preserving `title`/`aria-label`) plus 1-click Save (bookmark) button directly in `.gram-actions`.
7. **Idea 6 — Opt-in on-device Auto-Translation.**
   - `radica_auto_translate` (default off, durable, toggle in **Settings → Translate Posts Into**).
   - Throttled local Bergamot translation for visible posts in another language (`maxConcurrent = 1`, `maxPerBatch = 6`), never sending text to any external server.
   - In Modern mode renders a clean top inline bar (`Translated on your device from {lang} · Show original` / `Show translation`) above `.gram-caption`, swapping text inline.
8. **Idea 7 — Desktop collapsible Floating Chat Dock.**
   - Modern mode only; hidden on `<= 768px`, in `guest-mode`, in `messenger-mode`, or while full `#chat-modal` is open.
   - Bottom-right pill with live unread count; expands to recent E2EE DMs list & active DM quick-reply thread.
   - Full 3-layer moderation: Layer 1 `maskProfanity` respecting `maskBadWords`; Layer 2 drops self, hidden/blocked authors, removed peers, message requests, and hidden/reported/held messages while author still sees own; Layer 3 exposes **Report** and **Hide author** in the dock thread menu, plus `imeComposing(e)` on Enter and `okToPublish` PII check before sending via `freenet.sendChatMessage`.
9. **i18n & Docs.**
   - Every new English string translated in `de`, `es`, `fr`, `it`, `pt` (app + `guide.ts`).
   - Entry in `UPDATES` (`ui/src/updates.ts`), `<details>` section in `#guide-modal`, `CHANGELOG.md`, `docs/FEATURES.md`, `CONTEXT.md`.

## Status
🟢 DONE (2027-01-01)

## Reality check (2027-01-01)
- Nothing of this has shipped yet. Current layout uses `ui/src/style.css` importing `01-base.css` … `19-fediverse.css` (`19-fediverse.css` must remain the last `@import` for `fediDisabledStyle.test.ts`, so `20-modern-layout.css` slots in immediately before `19-fediverse.css`).
- `ui/src/preferences.ts` already manages `radica_theme`, `radica_accent`, `radica_fullwidth`, `radica_text_size`, `radica_ui_lang`, `radica_lang`, `radica_mask_bad_words` with `safeStorage` + `nodeGet`/`nodePut` + `reapplyDurablePreferences()`.
- `ui/src/storageKeys.ts` is the authoritative registry for durable keys (`radica_ui_layout`, `radica_ui_promo_dismissed`, `radica_auto_translate` fit cleanly under non-secret durable keys).
- `ui/src/chatGlue.ts` already exposes `updateChatBadge()`, `selectChatPeer()`, `openChatWithPeer()`, and owns `conversation`, `isHiddenAuthor`, `messageRequests`; exporting `getChatDockPeers()` and `onChatBadgeChange(cb)` avoids touching Messenger internals.
- `ui/src/main.ts` preserves Classic `applyDashboardSlots(ids)` untouched when `data-ui="modern"` is absent; `buildPostCardHtml` uses `cardSig(cheap, costly)` so `getUiLayout()` and `isAutoTranslateEnabled()` must enter `cheap`.
- `ui/tests/popupFocus.test.ts` asserts exact `.modal-overlay` + `.article-nl-panel` count (`15` → `16` with `#ml-compose-modal`). `#ml-chat-dock` must NOT use `.modal-overlay` or `.rail-page` so page/dialog invariants remain intact.
- `ui/tests/i18nBuild.test.ts` asserts exact `refAppKeys.length` and `refGuideKeys.length` across all 5 translated languages; `ui/tests/i18n.test.ts` enforces 100% key coverage, placeholder/tag parity, and forbids top-level `t()` calls.
- `ui/tests/guide.test.ts` forbids raw `<input>`, `**bold**`, and backticks inside `#guide-modal`.
- `ui/src/fediCard.ts` uses `.fedi-*` classes inside `article.gram-card`, so `20-modern-layout.css` can refine spacing in Modern mode without changing `fediCard.ts` HTML safety invariants.

## Plan
### Files
- `[core]` `ui/src/storageKeys.ts`: add `radica_ui_layout`, `radica_ui_promo_dismissed`, `radica_auto_translate` as durable non-secret keys.
- `[core]` `ui/src/modernLayout.ts` (new, pure): layout mode helpers, promo visibility, filter chip formatter, auto-translate scheduler, badge summary helper, chat dock conversation/message moderation filters & unread counter.
- `[core]` `ui/src/preferences.ts`: add `getUiLayout`, `applyUiLayout`, `setUiLayout`, `initUiLayout`, `isUiPromoDismissed`, `dismissUiPromo`, `isAutoTranslateEnabled`, `setAutoTranslateEnabled`, `initAutoTranslate`, extend `PreferencesDeps` with `onUiLayout?` / `onAutoTranslate?`, wire `#ui-layout-select` and `#auto-translate-toggle`.
- `[core]` `ui/src/chatGlue.ts`: export `getChatDockPeers()` and `onChatBadgeChange(cb)` (invoked from `updateChatBadge()`).
- `[ui]` `ui/index.html`: add Settings controls, `#modern-layout-promo`, `#ml-composer-anchor`, Modern rail/scope/composer/sidebar `.ml-only` markup, `#ml-compose-modal` (`role="dialog"`), `#ml-chat-dock`, and `#guide-modal` `<details>` section.
- `[ui]` `ui/src/styles/20-modern-layout.css` (new) + `ui/src/style.css`: default `.ml-only { display: none !important; }`, promo pill styles, all Modern overrides strictly scoped under `html[data-ui="modern"] body:not(.messenger-mode)`.
- `[ui]` `ui/src/modernLayoutUi.ts` (new) + `ui/src/main.ts`: wire promo pill, sticky scope/filter popovers, unified composer toolbar + Quick Compose modal lifting `.composer-card`, grouped `More` rail popover + bottom profile menu, discovery sidebar (unified search, node status, Trending, Radio, micro-footer), post card badge popover & inline auto-translate bar, Floating Chat Dock (with Layer 1/2/3 moderation, `imeComposing`, `okToPublish`).
- `[ui]` `ui/src/locales/{de,es,fr,it,pt}/{feed,guide,main,pages,static}.ts`: translate all new app and guide keys.
- `[ui]` `ui/src/updates.ts`: prepend release note entry for `2027-01-01`.
- `[test]` `ui/tests/modernLayout.test.ts` (new), `ui/tests/popupFocus.test.ts`, `ui/tests/i18nBuild.test.ts`.
- `[test]` `CHANGELOG.md`, `docs/FEATURES.md`, `CONTEXT.md`, `ISSUES.md`.

### Moderation (all 3 layers)
1. **Layer 1 (on-device)**: Quick Compose reuses the real `.composer-card` (`analyzeImageFile`, `analyzeTextContent`, fail-closed NSFW checks). Floating Chat Dock masks previews and message text with `maskProfanity` when `maskBadWords` is enabled.
2. **Layer 2 (WoT / curator / AI holds)**: Floating Chat Dock uses `selectDockConversations` & `filterDockMessages` to drop self, hidden/blocked authors, removed peers, pending message requests, and hidden/reported/AI-held messages (authors still see their own messages).
3. **Layer 3 (manual)**: Modern post cards keep `Report` and `Hide author` in top-right `⋯`. Floating Chat Dock exposes **Report** (`freenet.reportPost`) and **Hide author** (`hideAuthorWithToast`) in its thread header menu.

### New `CONTEXT.md` terms
- **Modern layout**, **Floating Chat Dock**, **Auto-translate**.

## Tasks
- [x] [core] core-1: Register `radica_ui_layout`, `radica_ui_promo_dismissed`, and `radica_auto_translate` in `ui/src/storageKeys.ts`
- [x] [core] core-2: Add pure helpers and moderation-aware selectors in `ui/src/modernLayout.ts`
- [x] [core] core-3: Add layout, promo, and auto-translate preference APIs and wiring in `ui/src/preferences.ts` (after: core-1, core-2)
- [x] [core] core-4: Export `getChatDockPeers()` and `onChatBadgeChange()` in `ui/src/chatGlue.ts`
- [x] [ui] ui-1: Add Classic-safe `.ml-only` markup, Settings controls, `#modern-layout-promo`, `#ml-compose-modal`, `#ml-chat-dock`, and `#guide-modal` section in `ui/index.html` (after: core-3)
- [x] [ui] ui-2: Create `ui/src/styles/20-modern-layout.css` and import it immediately before `19-fediverse.css` in `ui/src/style.css` (after: ui-1)
- [x] [ui] ui-3: Create `ui/src/modernLayoutUi.ts` and integrate with `ui/src/main.ts` (including auto-translate scheduler, `cardSig`, badge popover, top inline translate bar, Floating Chat Dock) (after: core-3, core-4, ui-2)
- [x] [ui] ui-4: Add all new English keys to `ui/src/locales/{de,es,fr,it,pt}/` and prepend `UPDATES` entry in `ui/src/updates.ts` (after: ui-3)
- [x] [test] test-1: Write `ui/tests/modernLayout.test.ts` and update exact counts in `ui/tests/popupFocus.test.ts` and `ui/tests/i18nBuild.test.ts` (after: ui-4)
- [x] [test] test-2: Run `npm run build` and `npm test` in `ui/`, update `CHANGELOG.md` and `docs/FEATURES.md`, close spec and `ISSUES.md` (after: test-1)

## Verification (2027-01-01)
- `npm run build` in `ui/`: passed (`exit 0`, `✓ built in 19.95s`, zero TypeScript/Vite errors).
- `npm test` in `ui/` (after `npm ci` in `attester/`): **2200 / 2201 passed**. All TASK-179, CSS/Fediverse (`fediDisabledStyle.test.ts`), i18n, `popupFocus`, `guide`, `a11yQuickFixes`, `storage`, and interop (`matrixE2e`, `roomCryptoInterop`, `sharedProtocol`) tests passed. The sole failure is the pre-existing wall-clock timing assertion in untouched `ui/tests/caption.test.ts:411` (`plainCaption("#[![@(".repeat(20_000))` took 3920 ms solo / 4458 ms under parallel load vs `< 3000` ms on this VM CPU).
