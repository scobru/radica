# TASK-190: The Modern layout's left sidebar can shrink to icons only

## Context & Goal
Asked by the maintainer: in the Modern layout, to gain more room, the left sidebar should optionally collapse to icons only. Today the
rail is always 228px (200px at 769-1120px) with a text label beside each icon.

## Requirements
1. Desktop (`min-width: 769px`), Modern layout only: a button in the rail's header row collapses the rail to icons (about 64px) and expands it again. Default: expanded.
   Classic, phones and the standalone Messenger do not change, and the button is not shown there.
2. The room gained goes to the feed: at standard width the feed column may grow past 660px, the page keeps its 1240px maximum; full width and 769-1120px gain it too.
3. The choice is remembered like the other display preferences (`safeStorage` durable key + copy on the node, as `setFullWidth`/`initFullWidth`) and applied without a visible jump where the local copy exists.
4. Collapsed, everything stays reachable: each icon keeps its tooltip and its accessible name (labels hidden visually, not `display: none`, or a badge
   number would become the name), unread badges sit on the icon's corner, **Plant post** is a round icon button, the account pill is the avatar alone.
5. The **More** menu and the account menu open readable beside the collapsed rail: the account menu is `position: absolute; width: 100%` and the rail's overflow clips it, so it must be placed like the More menu (`position: fixed`, set from the button's rectangle). Opening or resizing must not leave a menu in the wrong place: toggling the rail closes open menus.
6. The toggle has `aria-expanded`, a label and tooltip that say what it does next, in every interface language (also after a language change), and works by keyboard.
7. The collapsed and the expanded rail both fit without scrolling in a 674px high window (maintainer's window).

Out of scope: a control in Settings, a keyboard shortcut, a custom width, Classic (already narrow).

## Design notes (from reading the code)
- `html[data-rail="icons"]`, key `radica_ui_rail` (`"full" | "icons"`), node key `ui-rail`; apply/set/init functions beside the full-width ones in `ui/src/preferences.ts`; key in `ui/src/storageKeys.ts`.
- Button `#ml-rail-toggle-btn` (`ml-only messenger-hide`) after `#rail-home-btn` in `ui/index.html`; wired in `ui/src/modernLayoutUi.ts`. On the brand row when expanded, under the logo when collapsed.
- CSS in the desktop block of `ui/src/styles/20-modern-layout.css`; the collapsed rules must also win over the later 769-1120px block.
- Changing the column width must not lose the reader's place in the feed badly (check scroll position before/after).

## Status
🟢 DONE (2027-01-02)

## Reality check (2027-01-02)
Still true; nothing of it has shipped. Checked by reading the code and with a throwaway browser probe (CSS injected, 1280x674). Differences from the notes above:
- **Account menu needs no script**: collapsed, `position: fixed` with `left: auto` keeps its place in the rail, so a left margin and a `bottom` put it beside the avatar. Seen working at 100% and 150% text size. This replaces "set from the button's rectangle" in requirement 5. Expanded, it stays as it is.
- **Like More (TASK-186), the account menu needs the rail raised** to `z-index: 120` while it is open, now that it reaches the posts.
- **The reading place is lost**: the browser does not correct it. The probe's post moved 144px up on collapse, with `scrollY` unchanged. The toggle must restore it.
- **The More menu is already misplaced when the text size is not 100%**, in either rail: at 150% its bottom is at 989px in a 674px window. Its script mixes zoomed and unzoomed pixels. Fixed here, because requirement 5 depends on it.
- **Toggling already closes open menus**: the `document` click handler does it. A window resize does not.
- Both rails fit in 674px without the new button (`scrollHeight` = `clientHeight`); the e2e test checks it with the button.
- `main.ts` needs no change: `initUiLayout()` runs at boot in the same step that sets `data-ui`, so the rail is applied there. `main.ts`'s language hook returns early for guests, so the label is repainted from the hook in `preferences.ts`.

## Plan
**State**: `RAIL_KEY = "radica_ui_rail"` in `modernLayout.ts`, `"full" | "icons"`, anything else is `"full"`; node key `ui-rail`; durable, not sensitive, not per-device. `html[data-rail="icons"]` only when collapsed; harmless in Classic, since every rule also needs `data-ui="modern"`. No contract or wire change. Moderation: does not apply, no user content.

**`preferences.ts`**
- `applyRail(icons)`: sets or removes the attribute, and on `#ml-rail-toggle-btn` sets `aria-expanded`, `title` and `aria-label` (`t("Expand sidebar")` / `t("Collapse sidebar")`).
- `setRail(icons)`: apply, `safeStorage`, `nodePut`.
- Read at the start of `initUiLayout()`: local value, else `nodeGet("ui-rail")`, applied only if there is still no local value. Also in `reapplyDurablePreferences()` and the `onUiLang` hook beside `applyFullWidth`.

**`modernLayoutUi.ts`**
- Toggle click: take the first visible `.main-feed .gram-card` (`bottom > 0`) and its top, call `setRail`, then `window.scrollBy` by the difference. Skip at `scrollY <= 10`, as `findFeedScrollAnchor` does.
- More menu: divide the rectangle and `innerHeight` by `--ui-zoom` before placing it.
- Window `resize`: close the menus if `#ml-more-popover` is open.

**`index.html`**: after `#rail-home-btn`, `<button type="button" class="ml-rail-toggle-btn ml-only messenger-hide" id="ml-rail-toggle-btn" title="Collapse sidebar" aria-label="Collapse sidebar" aria-expanded="true">` with a sidebar SVG icon (`aria-hidden`). Not `.rail-btn`, whose row style it must not take.

**`20-modern-layout.css`**, desktop block; the extra `[data-rail="icons"]` makes the rules win over the 769-1120px block:
- Columns `64px minmax(0, 1fr) 300px`; in the 769-1120px block `64px minmax(0, 1fr) 250px`. The 1240px maximum stays.
- Toggle: expanded, `position: absolute` at the right of the brand row (the brand gets right padding); collapsed, static and centred under the logo. Same `order: 0` as the brand. Visible focus ring.
- Labels (`.rail-btn > span:not(.badge)`, `.ml-rail-compose-btn > span`, `.ml-rail-profile-meta`): hidden as `.sr-only` does. Wordmark and the pill's dots: `display: none`.
- Icons centred; badge `position: absolute` on the icon's corner, inside the button; Plant post a circle; pill the avatar alone.
- Account menu collapsed: `position: fixed; left: auto; margin-left: 62px; bottom: 14px; width: 200px`. Add `.ml-profile-menu:not([hidden])` to the `z-index: 120` `:has()` rule.
- More menu `max-height`: divide `100dvh` by `var(--ui-zoom, 1)`.

**Languages**: both labels go in `static.ts` of de, es, fr, it, pt; the Guide sentence is one new `<p>` with its key in the five `guide.ts`. `i18nBuild.test.ts` counts the keys: app 3561 to 3563, guide 316 to 317. `updates.ts` texts are not translated.

## Tasks
- [x] [core] core-1: key in `modernLayout.ts` and `storageKeys.ts`; `applyRail` / `setRail`, start, restore and language hook in `preferences.ts`.
- [x] [core] core-2 (after: core-1): `modernLayoutUi.ts`: toggle with the reading place kept, More menu placed right at any text size, menus closed on window resize.
  > fail: `rail-icons.spec.ts` "the post being read stays where it was": `collapsed, at once: Expected <= 4, Received 48`. The anchor is the first card with `bottom > 0`, here the previous post, hidden behind the sticky `.feed-scope-nav` (bottom 45px); its height change moves the post being read.
  > fixed: the anchor is the first post starting under the bar in the upper half of the window, else the long one crossing the bar. `rail-icons` 7/7.
- [x] [ui] ui-1: button in `index.html` and all the CSS above.
- [x] [ui] ui-2: `updates.ts` entry, Guide `<p>` in the Modern layout section, labels and Guide text in the five languages.
- [x] [test] test-1 (after: core-2, ui-2): `modernLayout.test.ts` (key rules, button in the page) and the two counts in `i18nBuild.test.ts`.
- [x] [test] test-2 (after: core-2, ui-1): `ui/e2e/rail-icons.spec.ts`, modelled on `more-menu.spec.ts`:
  - collapse by keyboard: rail about 64px, feed wider than 660px at 1280px, also narrower rail at 1000px; label and `aria-expanded` change; still collapsed after a reload; expand again;
  - Mail keeps its name with a badge, and the badge is inside the rail;
  - More and account menus are uncovered and inside the window, at 100% and 150% text size; toggling closes them;
  - no rail scroll at 674px high, both states; the post being read stays within a few px;
  - label follows a language change as a guest; button hidden in Classic, at 768px and in Messenger.
  > note: text size is tested at 130% (150% is not offered), the keyboard with Enter: Space is taken by the audio shortcut (`shortcuts.ts`) on the rail buttons tried, older ones too.
- [x] [test] test-3 (after: test-1, test-2): `npm test`, `npm run build`, e2e `rail-icons`, `more-menu` and `i18n`; `CHANGELOG.md`, `docs/FEATURES.md`; close this spec and its `ISSUES.md` row.
  > note: `npm run build` and `npm test` (2258) pass, e2e `more-menu` and `i18n` pass, CHANGELOG and FEATURES written. Rerun after the core-2 fix.
