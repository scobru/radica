# TASK-182: The people I follow (roots) must not disappear

## Context & Goal
GitHub issue #636: after closing the browser (Firefox ESR) the people I follow keep disappearing; every other setting is kept.

Page storage does not outlive a session in Freenet's sandboxed shell. Settings come back from the node's delegate (durable keys, `durable.ts`);
the following list does not: it exists only in the feed contract. Found by reading the code (to be confirmed with failing tests):

1. **Following before my feed was read wipes the list.** `FreenetClient.toggleFollow` (`freenet.ts`) starts from `getFeed`, which answers an empty
   feed when nothing is stored yet, then signs `[target]` as the whole list, dated now: the newest wins on the network. Same class of bug as TASK-145 (profile).
2. **A follow not pushed yet is lost when the page closes.** `FeedStore.pending` is in memory only. `requeueLostDeletions` keeps my posts and
   deletions when a network read lacks them, not the following list, so a stale read also puts the older list back.
3. **`FeedStore.migrateOwnFeed`** signs a v3 following list again, dated now, in every new browser session: a stale copy beats a newer one.
   TASK-145 fixed exactly this for the profile only.
4. `toggleFollow` is a toggle: if the page shows "Follow" because the list had not loaded, and the list then loads holding that person, the click unfollows.

## Requirements
- My signed following list is kept in a durable key (per persona), so it survives a restart. At sign-in the newest validly signed of the stored
  feed, the network's and the durable copy wins; when the network's is older, mine is pushed again.
- The durable key must not be written before `durable.start` restored it: the page's value would win over the node's and erase it.
- Following or unfollowing never publishes a list built on one that was not read. No list known: read the feed first; no answer: ask before
  publishing, as `ProfileUnreadError` does (a new user must still be able to follow). All call sites of `toggleFollow` handle it.
- A click does what the button said (follow or unfollow), whatever loaded in between.
- `migrateOwnFeed` leaves a v3 following list as it is.
- The list shown in the page follows the newest list, also when somebody was unfollowed on another device.
- No contract or wire change. Lists already overwritten on the network cannot be recovered by this task: say so in the update.

## Status
🟢 DONE (2027-01-01)

## Reality check (2027-01-01)
Found by reading the code, not yet reproduced: the tester's failing tests (test-1, test-2) are the proof. All four causes are in the code as described. Corrections and additions:
- **"No list known" is more than "no stored feed"**: `publishPost` before the first read stores a feed with my post and no list. The test is: no `following_sig` in what `getFeed` returns, and my feed not read this session (`FeedStore.hasRead`).
- **A stored list can be old too** (a client with its own storage, while I followed somebody on another device). So the first follow of a session waits for the read even when a stored list exists; without an answer it builds on the stored one.
- **Two quick clicks lose one**: both read the list, then both sign. Waiting for the network makes this likely (First steps), so follow changes run one after the other.
- **Clock**: the newest date wins, so a click on a device whose clock is behind would be lost. The new date is always later than the list it replaces.
- **Sign-in runs `setIdentity` twice** (`main.ts`, then `FreenetClient.syncOwnFeed`), so `durable.start` runs twice. If the first read of the node fails and we then wrote the page key, the second start would copy it over the newer one on the node. The copy is therefore written only after a start that returned `true`.
- **First read before the restore**: `connect()` can store an older network list before the durable copy is back. Harmless if the restore compares again when it ends (`followingRestored`).
- **Viso**: `following_cert` belongs to the signature and may name an earlier app key than this session's. It is verified with its own record, never compared with `identity.cert`, and always copied with the list.
- **Backup**: the default merge (`{...backup, ...local}`) would mix the fields of two signed lists and break the signature. The key needs its own branch.
- **256 KB**: a durable value over that size is skipped with a console warning, other keys are still saved. That is about 3,700 follows (the contract allows 5,000). Above it, things are as today.
- **e2e**: `ui/e2e/live-radio.spec.ts` follows people offline with a new identity, so the first follow will now show the question.

## Plan
No contract, signature or wire change: old lists (`v` absent) stay readable and are kept as they are. No user content, so no moderation change. `toggleFollow` is removed.

**Core**
- `ui/src/storageKeys.ts`: rule `{ prefix: "radica_following_", durable: true }`. Not `sensitive` (the list is public), not `hashSafe`.
- `ui/src/feedmerge.ts`: export its `newer` comparison.
- `ui/src/feedStore.ts`. Key `radica_following_<me>`, value JSON `{following, following_updated_at, following_sig, following_cert, following_v}` (the **kept follow list**).
  - New optional dep `mayKeepFollowing?: () => boolean`; absent or false: the key is never written (reading is always fine).
  - Private helper that returns the kept list if it is newer than a given feed's and passes `verifyFeedFollowing`; compare dates before verifying, and remember the verified copy by its raw text (`getFeed` runs on every sync pass). Unreadable or badly signed: as if absent.
  - `storedFeed(me)`: the newer of the stored and the kept list, with or without a stored feed (as `newestProfile`).
  - `takeFeed(me)`: after the pending deltas, take the newest of the read, the stored feed and the kept list. If the read was older, store the newest and push it directly with `net.push` as a delta holding only the list. **Not through `pending`**, and at most 3 times per signature per session: a list the contract refuses, or a node that keeps answering with an old state, can never loop. A read that answers "no such feed" does the same push.
  - `saveFeed(me)` and `takeFeed(me)`: write the kept list when the stored one is newer and `mayKeepFollowing()`.
  - `public async followingRestored(): Promise<void>`: called when the durable keys are back. Stored list newer: write the kept one. Kept newer: `onChanged()`, and if my feed was already read, `refresh(me, true)` so that it is stored and pushed.
  - `migrateOwnFeed`: signs the list only when `following_v !== 3`.
- `ui/src/freenet.ts`
  - `export class FollowingUnreadError extends Error {}`
  - `public async setFollow(identity: UserIdentity, targetPubkey: string, follow: boolean, force = false): Promise<boolean>` returns `follow`. Calls are chained one after the other (a failed one does not block the next). Each: `await this.secretReady`; if `!force` and my feed was not read, `await this.feeds.refresh(me, true, true)`; `getFeed`; if still not read, no `following_sig` and not `force`, throw `FollowingUnreadError` with nothing signed, stored or sent. Already in the wanted state: return, publish nothing. Otherwise sign with `Math.max(Date.now(), (following_updated_at ?? 0) + 1)`, save, `void durable.flush()`, and only then send the "follow" notification.
  - `setIdentity`: the `mayKeepFollowing` flag is cleared, then set for this persona in the existing `durable.start(...).then`, only for the current start and only if it returned `true`; then `feeds.followingRestored()`.
- `ui/src/stateBackup.ts`: in `merge`, `radica_following_<me>`: refuse a list that fails `verifyFeedFollowing`, keep the newer of the two whole. Export already includes the key.
- `ui/testnet/seedWorker.ts`: `setFollow(me, target, true)`.

**UI**
- `ui/src/main.ts`
  - `takeFollows(list: string[]): boolean` replaces `followingKeys` when the two sets differ (same set: keep the order shown). Used in `syncBody` instead of the "only add" merge, and once after `await durable.ready` at start, followed by `renderFollowingList()`.
  - `setFollow(pk: string, follow: boolean): Promise<boolean>`: calls `freenet.setFollow`, then `takeFollows((await freenet.getFeed(me)).following)`, and returns whether I now follow `pk`. On `FollowingUnreadError`: to follow, ask with `confirmDialog` and retry with `force`; to unfollow, only say so. Any other error: the existing "Could not do that: {error}" toast. Never throws.
  - The 6 call sites: First steps, the `.unfollow-btn` list (always `false`), Discover, the follow form (always `true`), the profile window, the Music page. Each passes what its button shows (a `data-` attribute or the variable it was drawn from, updated after the click), is disabled while waiting, and no longer edits `followingKeys` itself.
- `ui/src/musicPage.ts`: dep `toggleFollow(pubkey)` becomes `setFollow(pubkey: string, follow: boolean): Promise<boolean>`; `follow` is `!btn.classList.contains("is-following")`. Show the "Following {name}" toast only if the state changed.
- New strings (in `ui/src/locales/{de,es,fr,it,pt}/main.ts`):
  - "Radica could not read the list of people you follow. If you already follow people, following now replaces that list and they are lost. If you are new, you can follow."
  - "Follow anyway"
  - "Radica could not read the list of people you follow, so nothing was changed. Try again later."
- `ui/src/updates.ts`: what was fixed, and that a list already overwritten cannot come back: follow those people again. No `#guide-modal` change (no new capability).

**Known limits**: two clients with their own storage on one node share the durable package and the page's value wins there (as for every durable key), so a follow that reached neither the network nor that client can still be lost. A v2 list is still signed once with the time of now. If the node's package cannot be read, nothing is kept in that session.

New term in `CONTEXT.md`: **Kept follow list**.

## Tasks
- [x] [core] core-1: `storageKeys.ts`, `feedmerge.ts`, `feedStore.ts`, `stateBackup.ts`: kept follow list, bounded push, `followingRestored`, `migrateOwnFeed`, backup merge.
- [x] [core] core-2: `freenet.ts`, `testnet/seedWorker.ts`: `FollowingUnreadError`, `setFollow` (replaces `toggleFollow`), wiring of the restore. after: core-1
- [x] [ui] ui-1: `main.ts`, `musicPage.ts`: `takeFollows`, `setFollow`, the 6 call sites; 3 strings in 5 languages. (signatures above, can start in parallel with core)
- [x] [ui] ui-2: `updates.ts` entry. after: ui-1
- [x] [test] test-1: `feedStore.test.ts` / `feedStoreOwnSave.test.ts`: stale read keeps and re-pushes the newest list (also from the kept copy only, and on "no such feed"); at most 3 pushes when the network stays old or refuses; a newer network list with fewer people wins; nothing written while `mayKeepFollowing` is false, then `followingRestored` catches up both ways; badly signed copy ignored; list with an older `following_cert` accepted; v3 list byte-equal after `migrateOwnFeed`, v2 signed again. after: core-1
  > note (builder): `feedStore.test.ts` line 314 (`pushedDeltas.length, 1`) now gets 2. Its `getText` always answers the v1 list although the re-signed one was pushed, so the newest list is pushed again, as planned. Update the expected count or let the fake network keep what was pushed. Done: the fake network keeps it.
  > proof (tester): `setFollow.test.ts`, "issue 636": with the code of `a5fbd99` the published list holds only the last person followed, both when the read fails and when it is slow; now it holds all four.
- [x] [test] test-2: new `ui/tests/setFollow.test.ts` (set up as `updateProfile.test.ts`): unread and no answer throws and signs nothing; the read list is kept; `force`; `null` answer; stored list without an answer; no publish when already in the wanted state; two calls at once keep both; date later than a future-dated list. after: core-2
- [x] [test] test-3: `stateBackup.test.ts` (newer wins whole, unsigned refused), `durable.test.ts` (key restored; failed first start, then a good one, does not overwrite). after: core-1
- [x] [test] test-4: e2e: `live-radio.spec.ts` accepts the question on the first follow; one short test that the page drops a person unfollowed elsewhere. after: core-2, ui-1
- [x] [test] test-5: `npm test`, `npm run build`, the e2e specs touched; `CHANGELOG.md`, `docs/FEATURES.md` if it describes follows; close the spec and its `ISSUES.md` row. after: all
