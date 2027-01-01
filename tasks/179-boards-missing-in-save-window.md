# TASK-179: Boards missing from the "Save to a board" window

## Reality check (2027-01-01)
Read in the code, then reproduced: the first three cases of `ui/e2e/boards.spec.ts` fail on the old `main.ts` and pass now. The three faults are real and nothing has shipped for them. Also found:
- `freenet.getFeed` returns the stored copy at once and refreshes in the background. With no stored feed it gives empty `posts`,
  not an error, so the window must also wait for `freenet.refresh(me, true)` (false when offline or failed).
- Edit and remove prefer the local copy even when a published one is newer, so they too must start from the merged board.
- After a save the window calls `drawUviewPosts("boards")`, which redraws the list captured when the profile opened (the new board is
  missing), and does so on another person's profile too.
- **Deleted boards**: delete removes only the snapshots known when the profile opened. One published since then, or from another
  client, would bring the board back through the merge. Deleted posts themselves leave `feed.posts`, so they need no filter.
- **Board turned private**: its old public posts stay in the feed. If a newer snapshot could replace a private local copy, the next
  save would publish it, private items included. So a locally private board always wins, whatever its `updatedAt` (exception to requirement 1).
- Limits left as they are: old public posts of a board turned private stay public, and a client without the private copy lists that
  old version; a board deleted on one client stays on another that has it locally (there is no board tombstone).

## Context & Goal
Reported by the maintainer: the save window sometimes says "No boards yet" although the boards exist and show on their own
profile. `openBoardPickerModal` (`ui/src/main.ts`) reads only `loadLocalBoards`, while the profile (`openUserProfile`) merges
local boards with the board posts in the person's feed. So on another client, after lost page storage, or before the durable
copy is back from the node, the window is empty.

Two nearby faults in the same flow, which the fix must not make worse:
- Saving before `durable.ready` writes the local key with only the new board. The page wins over the node's copy, so the
  private boards (which exist nowhere else) are lost.
- The profile's merge iterates posts newest first into a Map, so the OLDEST published snapshot of a board wins when there is no
  local copy. Editing or adding from it would publish stale items over newer ones.

## Requirements
1. One shared merge in `ui/src/boards.ts`, used by the profile and the save window: per board id the newest `updatedAt` wins, and
   the local copy wins ties. A published snapshot holds at most 24 items: a newer one at that limit must not drop the older local items.
2. Only boards in the person's own posts count as theirs (a caption's `owner` is free text).
3. The save window lists the merged boards, after `durable.ready`. Picking one that is not local adds it to local storage, then saves.
4. No board write (create, pick, edit, remove item, delete) happens before `durable.ready`.
5. If the feed cannot be read, the window still opens with the local boards. Opening must not feel dead while the feed loads,
   and "No boards yet" must not show before loading has finished.
6. A late answer must not paint over a window reopened for another post, or under another identity.

## Status
🟢 DONE (2027-01-01)

## Plan
No new module, string, storage key or wire change: old board posts stay readable as they are.
- `ui/src/boards.ts`: `mergeBoards(captions: string[], pubkey: string): CuratedBoard[]` parses the captions, sets `owner` to `pubkey`
  (the caption's own value is free text), merges with `loadLocalBoards(pubkey)`, sorts newest first. Per id: local private wins; else
  newest `updatedAt`, local on ties. A newer snapshot with 24 items or more also keeps the local items it lacks, by `author:postId`, after its own.
  Name the 24 as one constant shared with `serializeBoardPostCaption`. `upsertLocalBoard(pubkey, board)` replaces by id or puts first.
- `ui/src/main.ts`: the profile uses `mergeBoards` on its already moderated posts. Two small helpers serve every write:
  `myBoards(me)` (await `durable.ready`, then merge the captions of `getFeed(me.pubkey)`, edits applied; local boards only if the read fails)
  and `saveBoard(me, board)` (await `durable.ready`, `upsertLocalBoard`, publish when public).
- Moderation: no new content or view. Profile boards keep `isPostHidden` and `filterVisibleBoards`; the window shows only the person's own boards.
- Docs: `updates.ts` and `CHANGELOG.md`. The guide needs no change. `CONTEXT.md` has the new term "Board merge".

## Tasks
- [x] [core] core-1: `boards.ts`: add `mergeBoards` and `upsertLocalBoard` as planned.
- [x] [ui] ui-1 (after: core-1): `main.ts` profile: use `mergeBoards`; edit and remove start from `myBoards` and end in `saveBoard`. Delete awaits `durable.ready`, removes the local copy, awaits `freenet.refresh(me, true)`, then deletes every snapshot of that id in a fresh `getFeed` (edits applied).
- [x] [ui] ui-2 (after: ui-1): `main.ts` window: open at once with `t("Loading…")`; after `durable.ready` list `myBoards`, keeping "Loading…" if empty; after `freenet.refresh(me, true)` settles list again, and only then allow "No boards yet". An open counter plus the persona's key drops late answers, also after closing.
- [x] [ui] ui-3 (after: ui-2): `main.ts` pick and create: take persona, post, note and form values before the first await, block a second click while saving, use `myBoards` / `saveBoard`. Afterwards close the window only if it was not reopened, and reopen the profile's Boards tab only if the open profile is mine. Add the `updates.ts` entry.
- [x] [test] test-1 (after: core-1): `ui/tests/boards.test.ts`: board only in posts; oldest/newest snapshots in both orders; tie; newer snapshot with 24 items and with fewer; local private against a newer public one; forged `owner`; upsert keeps the other boards.
- [x] [test] test-2 (after: ui-3, test-1): check in a browser: cleared board key, slow `durable.ready`, no stored feed, offline, reopening for another post, delete after a save, double click. Run `npm test` and `npm run build`; write `CHANGELOG.md`, close the spec and its `ISSUES.md` row.
