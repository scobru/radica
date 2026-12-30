# TASK-166: Pressing Reply deletes the comment being written

## Context & Goal
Issue 612 (from the Greenhouse): start writing a comment, then press **Reply** on someone's comment, and the text disappears. It must stay, with the reply set to the new target.

(165 is left for the Linfa work, which runs in parallel.)

## Requirements
1. The text, the mentions picked in it and the caret survive **Reply** and **Cancel reply**, in the feed, the single post and **Communities**.
2. They also survive any other redraw of the card (folding a thread, translating, new data).
3. **Reply** focuses the box on the page where it was pressed.

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
Reproduced on `master` in a browser, feed and single post: the box is empty after **Reply** and after cancelling it.
- **Feed**: `redrawCard` (`ui/src/main.ts`) removes the card, then calls `renderTimeline`, whose code that keeps boxes in use no longer finds this one.
- **Single post**: `renderSinglePostContent` replaces `innerHTML` and keeps nothing.
- **Communities**: `setHtmlIfChanged` on the thread list keeps nothing either.
- **Focus**: after the redraw the pressed button's card is detached, so the handler fell back to the first card with that post in the document: the feed's, behind the open page.

## Plan
Move the keeping code from `renderTimeline` into `keepCommentBoxes(container)` (`ui/src/domPatch.ts`) and use it in all three places, and in `redrawCard` before the card is removed. No new text, moderation or contract change, no new `CONTEXT.md` term, the Guide stays as is.

## Tasks
Small change, done by one session in the role order (no separate agents).
- [x] [core] core-1: `keepCommentBoxes` and its four uses; focus in `ui/src/postActions.ts`.
- [x] [ui] ui-1: `updates.ts`.
- [x] [test] test-1: `ui/e2e/communities.spec.ts`, `npm test`, `npm run build`, `CHANGELOG.md`.

## Verification (2026-12-30)
- The new browser test fails on `master`'s code (already in **Communities**) and passes with the fix on all three pages; the kept text is then sent as a reply.
- `npm run build`; `npm test`: 2042 pass; e2e `app`, `communities`, `fedi-link`, `i18n`, `mobile`, `moderation`, `popup-focus`: all pass.
- Not run: a real node; picked mentions and translation have no test of their own.
