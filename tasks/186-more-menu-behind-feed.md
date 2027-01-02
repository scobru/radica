# TASK-186: The "More" menu is mixed with the posts (Modern layout)

## Context & Goal
Reported by the maintainer with a screenshot (Spanish interface, desktop, Modern layout, New Year effect on): press **More** in
the left rail and the posts' names, buttons, text and comment boxes are drawn on top of the menu, so neither can be read.

Cause, from the code: `#ml-more-popover` is `position: fixed; z-index: 200`, but it sits inside `.rail`, which is
`position: sticky` and so makes its own stacking context with `z-index: auto`. The 200 counts only inside the rail. The feed comes
later in the page, so every positioned part of it, and the seasonal effect (19), paints over the menu.

## Requirements
1. On desktop, Modern layout, the open More menu is above the posts, the sticky feed bar (30) and the seasonal effect (19).
2. Nothing else changes: with the menu closed the rail keeps its place under Reels (20), popups and modals. Classic layout and phones stay as they are.
3. CSS only, in `ui/src/styles/20-modern-layout.css`; proposed: raise `.rail` to 120 only while `.ml-more-popover:not([hidden])` is in it (`:has`).
4. An e2e test in a real browser fails without the fix.

## Status
🟢 DONE (2027-01-02)

## Reality check (2027-01-02)
Still true; nothing of it has shipped. Checked by reading the CSS and markup.
- **Reproduction**: `ui/e2e/more-menu.spec.ts` (new). From `ui/`: `npx playwright test more-menu --trace=off --project=desktop`. It fails
  today: post elements are hit on top of the menu.
- **Ancestors**: `html`, `body` and `.container` make no stacking context (no `z-index`, `transform`, `filter` or the like;
  `overflow-x: clip` and the page zoom make none). The rail is the only one in the way, so raising it is enough.
- **Why 120**: above an open post "⋯" menu's card (100), the chat dock (85), the feed bar (30), Reels (20) and the seasonal effect (19); below
  the fullscreen chat (500, which hides the rail anyway), popups (1000+) and the audio player (1150).
- **Account menu** (`#ml-profile-menu`): not the same fault. It is `position: absolute`, as wide as the rail, and the rail's
  `overflow-y: auto` clips it, so it never reaches the posts. Only the seasonal effect draws over it, as over the whole rail; left alone.

## Plan
One rule in `ui/src/styles/20-modern-layout.css`, in the desktop (`min-width: 769px`) block, after the `.ml-more-popover:not([hidden])` rule:

```css
/* the sticky rail is its own stacking context: the menu's z-index counts only inside it */
html[data-ui="modern"] body:not(.messenger-mode) .rail:has(.ml-more-popover:not([hidden])) { z-index: 120; }
```

- No simpler rule is as safe: a fixed `z-index` on the rail breaks requirement 2, and moving the menu out of the rail needs markup changes.
  `:has()` is already used in the app's CSS.
- No data, wire format, string, guide or `CONTEXT.md` change. Moderation: does not apply, no user content is added or shown.

## Tasks
- [x] [ui] ui-1: add the rule above; add the `ui/src/updates.ts` entry dated 2027-01-02 (fixed: the More menu in the Modern layout is readable over the posts).
- [x] [test] test-1 (after: ui-1): `more-menu` e2e passes; `npm test` and `npm run build` pass; `CHANGELOG.md` entry; close this spec and its `ISSUES.md` row.
