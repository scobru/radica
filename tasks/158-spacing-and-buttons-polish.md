# TASK-158: Spacing and buttons polish

## Context & Goal
Scobru (2026-12-30) asked whether borders, padding and margins were good enough, then asked for the fixes the review listed. Every point was reproduced on `master` (7b12e2d) in the running app, offline, 1275 x 674 px, Italian.

## Requirements
1. **Communities, right column**: the cards touch each other. `.reddit-sidebar-col` has the gap, but its only child is `#reddit-sidebar-content`, which holds the cards. Same 12px gap as the left column.
2. **Communities, top**: hide the scrollbar under the r/ pills and fade the right edge. A mouse without a horizontal wheel must still reach every pill: the vertical wheel scrolls the row, and the page once the row is at its end. "Create community" shows three times on r/all: keep the header's **New Community**, remove the hero's and the sidebar's (and their dead handlers). The "+ Create r/slug" pill of a search stays: it does something else.
3. **Rooms**: Report and Hide author wrap and make the card taller. Move them into a "⋯" menu, reusing `details.post-more` / `.post-more-menu` (main.ts already closes it on an outside click and Escape). Both stay one click away from the card (AGENTS.md moderation layer 3), with their current accessible names. Not on my own shares, as now.
4. **Feed**: the keyboard focus ring of a feed tab (`.scope-btn`, radius 0) is a sharp rectangle: round it, never remove it. In fediverse cards the actions start 11px right of the text, and the whole card is inset 16px while Radica posts are not: same columns as `.gram-card` (header at 0, text and actions at 54px; 0 on phones), no line above the actions.
5. **Buttons**: one rule. Buttons, tabs and filters are pills (`--radius-pill`); fields, cards and menu items keep rounded corners. Includes the in-app dialog buttons.
6. **Left rail**: its content is 971px high in a 638px space, so the last entry is cut in half. Fit logo, 15 entries and separators at 674px of window height by shrinking with the height (52px at most, 38px at least, labels kept). In a shorter window, or with More open, it still scrolls, with a fade instead of a hard cut.
7. **Fediverse counters**: `updateCategoryCounts` counts `timelinePosts`, empty in the Fediverse scope, so every pill says 0. Categories and order do nothing there by design (TASK-131, `fediInView`): hide `.cat-filters` and `.feed-sort-nav` in that scope. In Explore and Following, where the cards are merged, count them in All and Thoughts.

No new visible text, no contract or wire change. Phones (Pixel 7) must not regress.

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
Checked against `7b12e2d`: nothing here has shipped, nothing rests on removed code, no product decision open. What could break:

- **Pill rule**: the last `.btn-primary, .btn-secondary` radius is `05-flat-panels.css` (8px); no later rule on those classes sets one. Elements that also carry their own radius: `.pp-edit` (already 999px), `.asocial-play-btn` and `.comment-submit-btn` (20 / 18px, already look like pills), `#mail-tokens-btn` (inline 6px) and `.mail-close-btn` (icon buttons of the mail window: leave). Page filters are pills already. Still to change: `.btn-reveal-nsfw`, `.fedi-action`, `.app-dialog-actions button`. Chat and call windows have no radius rule on these classes, so only their `.btn-*` buttons follow. Underlined tabs (`.identity-tab`, `.gh-tab`, `.scope-btn`) and icon-only square buttons stay.
- **`[hidden]`**: `.main-feed .cat-filters` and `.feed-sort-nav` set `display: flex` and beat it. Needs an explicit `[hidden]` rule at least as specific and later.
- **i18n**: no test flags unused keys. "Create Community" is still the create dialog's Save button, so no locale key goes. "More actions", "Report" and "Hide author" are already translated.
- **Open menu**: `hasOpenInteractiveMenu` (main.ts) holds the timeline render while any `details.post-more` is open. The closing `toggle` flushes it, but a menu removed from the DOM fires no `toggle`. Rooms repaints its grid while rooms are still being checked, which would drop an open menu under the pointer. `bindPostCardListeners` closes a menu on a choice only in post cards, not in Rooms.
- **Escape**: `installModalDismiss` runs before `closePostMenus`, so Escape with the menu open would close the whole Rooms page (post menus in Single Post View and profiles have this too).
- **Tests**: `roomsPage.test.ts` clicks by `data-room-*` on a fake DOM without `querySelector` (only `querySelectorAll`), and its fake `closest` returns null for other selectors. `templateNesting.test.ts` requires the rail's exact `max-height: calc(calc(100dvh / var(--ui-zoom, 1)) - 36px)`, `overflow-y: auto` after it, and `flex-shrink: 0` in a `.rail-btn` rule (keep the base one). `app.spec.ts` pins the rail's left and top. No e2e uses the removed create buttons or Rooms' Report / Hide.
- **Zoom**: Text size sets `zoom` on `<html>`, and a `max-height` media query does not see it. Heights must use `100dvh / var(--ui-zoom, 1)`.

## Plan
No contract, wire, storage or `CONTEXT.md` change. Moderation: layers 1 and 2 untouched; layer 3 keeps Report and Hide author on each room card, behind "⋯".

1. **Communities** (`12-communities.css`, `communitiesRail.ts`): column and gap also on `#reddit-sidebar-content`. Pills: `scrollbar-width: none` plus the `::-webkit-scrollbar` rule, a constant right `mask-image` fade of 24px and `padding-right: 24px`, so the last pill is clear at the end of the row. Non-passive `wheel` listener on `commPagePills`: ignore `ctrlKey`, `shiftKey` and mostly horizontal moves; scale `deltaMode` lines (Firefox); `preventDefault` only if `scrollLeft` really changed. Remove the r/all hero's actions block, the sidebar button and the `new` / `data-rside-new` handlers.
2. **Rooms** (`roomsPage.ts`, `16-reels-boards.css`, `modals.ts`): `<details class="post-more">` with the summary as in main.ts ("More actions", `moreHorizontal`) and two `.action-btn` items keeping `data-room-*` and `aria-label`. On a choice, set `open = false` before calling `deps`. In `paint`, return before `shown = list` while `grid.querySelectorAll("details[open]").length`; a capturing `toggle` listener on the grid repaints on close. `modals.ts`: add `details.post-more[open]` to the "these close first" selector, which fixes Escape everywhere.
3. **Feed and fediverse** (`06`, `19`): `:focus-visible` radius on `.scope-btn` and `.sort-btn` only, so the active underline stays straight. Fediverse card: avatar 44px like posts, header, "in reply" and the rest as in `.gram-card`: header at 0; reply line, text, warning, media, replies and composer at 54px; actions at 54px minus the first button's 11px (10px padding + 1px border), no top border. Move the card's phone rules from 480px to 768px, where `.gram-card` goes to 0.
4. **Buttons** (`05`, `19`, `dialogs.css`): `var(--radius-pill)` on the rules named above.
5. **Left rail** (`07`, `main.ts`), desktop only: let flexbox shrink the buttons, no height formula: `flex: 0 1 52px; min-height: 38px` (`.rail-more-group` is `display: contents`, so its buttons are flex items of the rail), `.rail-utility-group { flex-shrink: 0 }`. 638px minus 15 x 38 leaves 68px for logo, separators and 17 gaps, so these shrink too, with one variable: `--rail-slack: clamp(0px, calc((100dvh / var(--ui-zoom, 1) - 674px) / 40), 4px)`; from about 1px gaps, 2px separator margins and a 28px logo up to today's sizes. Icon 18px and tight `line-height`, so icon and label fit 38px. Fade: a bottom mask under a class that `main.ts` toggles when content remains below (rail `scroll`, `ResizeObserver` on the rail, and `setRailMore`, since a rail already at its maximum height does not resize). At the end of the scroll the last entry is clear. Larger text sizes may scroll at 674px: expected.
6. **Counters** (`main.ts`, `07`): in `renderTimeline`, set `hidden` on `.cat-filters` and `.feed-sort-nav` for the Fediverse scope, move `fediVisible` above `updateCategoryCounts` and pass it `filterFediItems(fediVisible, { scope, category: "all", sort, community }).length`, added to All and Thoughts. No search or tag: post counts ignore them too.

## Tasks
No `[core]` work. One `[ui]` agent, in order: ui-2, ui-4 and ui-5 share files.

- [x] [ui] ui-1: Communities gap, pill row (scrollbar, fade, wheel), duplicate create buttons and handlers removed (`12-communities.css`, `communitiesRail.ts`).
- [x] [ui] ui-2: Rooms "⋯" menu, repaint held while open, Escape closes the menu first (`roomsPage.ts`, `16-reels-boards.css`, `modals.ts`).
- [x] [ui] ui-3: feed tab focus ring, fediverse card columns, pill rule (`05`, `06`, `19`, `dialogs.css`).
- [x] [ui] ui-4: left rail fit and fade (`07-radici-structure.css`, `main.ts`).
  > note: the phone theme entry (`.mobile-theme-btn`) also showed on desktop, a 16th entry that cannot fit at 38px: hidden there, as its base rule meant. The corner button and Settings switch the theme.
- [x] [ui] ui-5: Fediverse scope hides categories and order, with the `[hidden]` rule; merged cards counted (`main.ts`, `07`). After: ui-4.
- [x] [ui] ui-6: `updates.ts` entry; The Guide stays as is: "Every card has Report and Hide author" is still true, and editing it means five translations. After: ui-1..5.
- [x] [test] test-1: `roomsPage.test.ts`: Report and Hide are inside `details.post-more` with their names, absent on my own share; no repaint while a menu is open, repaint on close. After: ui-2.
- [x] [test] test-2: in the app at 1275 x 674 and on Pixel 7: every requirement; rail at 674px (last entry whole), shorter, More open, text size 115%; Rooms menu by keyboard, Escape keeps the page open; a feed update arrives after the menu closes; wheel at both ends of the pills. Then `npm test`, `npm run build`, the e2e for app, communities, mobile, moderation and popup-focus, and `CHANGELOG.md`. After: ui-6.
