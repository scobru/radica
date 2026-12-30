# TASK-154: keep the old public records after the contract migration, read only

**Status:** 🟢 DONE (2026-12-28)

The copy is captured and its container is published (2026-12-28, `CKP3cxDoyngtJbWmpfdMmDkuwWTydM6tDrcPUCrcqeGB`; runbook, section 5.1).
Stacked on PR #594 / TASK-148 and ships with it, on 2026-12-30.

## Context & Goal
Feed v5 / log v4 (TASK-148) refuse old-format records: comments and likes with `v != 3`, and log entries with `v != 2` by anyone but
the log's owner. Counted on the maintainer's node on 2026-12-28: 1558 public records move, 966 do not (373 of 578 comments, 197 of 449
likes, 140 of 290 `communities` entries, 50 of 74 post edits, every supporter record). The effect is worse than missing comments:
- a community whose `community_create` is old disappears, and since its id is `c_<slug>` anyone can create it again and own it;
- old bans, moderators, community post removals and AI holds are undone; edited posts go back to their first text.

Goal: Radica ships a **fixed copy** of those public records and shows them where they were. The copy is never pushed to the new
contracts, and nobody can add to it. No contract, wasm, hash or pin change.

## Reality check (2026-12-28)
Nothing of this exists in `ui/src` yet. The approach holds: no contract, wasm or pin has to change. The requirements below are already
amended for these findings (marked "RC n").

1. **`LogStore.entries()` must stay split from storage.** Inside the class only `appendMany` and `take` read it and then save or push:
   with the copy in it, `appendMany` would store the old records and `take` would never see "nothing changed". `applyChange` uses
   `record()`, which is storage only and stays so. Outside, no caller of `logEntries()` saves or pushes what it gets for a log on the
   allow list: `backupOwnProfileExtras` and `privateRooms.ts` read other logs; `stateBackup.ts`, `moveLocalLogs` and
   `restoreOwnProfileExtras` read `freenet_log_*` directly, so they never see the copy; the inbox self-heal reads only the inbox.
2. **`getFeed` results reach storage in one place without a check**: `migrateOwnFeed` writes `JSON.stringify(feed)` itself and passes
   `p.likes` on unverified. `migrateOwnFeed` and `syncOwnFeed` must read the feed without the copy. Everything else goes through
   `saveFeed`, whose `sanitizeFeedState` drops every comment and like with `v !== 3`, from the feed and from the delta.
   `requeueLostDeletions`, `takeFeed` and the state backup read storage. Deleting, editing or un-liking an old record writes a v3 record
   under the same key (`signCommentHigher`, `toggleLike`), which feed v5 checks alone (it holds no older one), and which wins over the copy.
3. **`lightFeed` cuts posts (60 newest), never comments or likes**, so merging after it loses nothing.
4. **Acting on absence**: besides `createCommunity` and `checkJoined`, `setIdentity` publishes a `community_create` for every community
   of mine in `freenet_communities` that the fold lacks, and other tabs fill that key (`mergeRemoteCommunities`). It must wait too.
   All other community actions start from `getCommunity` -> `getCommunities`, which is already async: waiting there covers them.
   `restoreJoined` only reads. Without the wait `checkJoined` would also overwrite the node's `joined:` list with a shorter one.
5. **Removal would be undone by `checkJoined`**: it re-publishes a join the node remembers and the log lacks, in the new format.
6. **Filtering by author is not enough**: a supporter receipt is signed by the attester, the person is in `donor`; others' likes on a
   comment carry `<author>:<id>` in `commentKey`.
7. **`post-edits` is a sound place for `legacy_remove`**: every client loads it, shared logs never evict (only the author's own oldest go,
   past 500). `foldPostEdits` (also used by the attester's `postEdits`) needs `type: "edit"`; `compactLog` keeps unknown types; the archive
   looks for the post `<author>:undefined` and keeps the entry; fedlink reads feeds and `directory`, `ui/src/fedlink*.ts` never this log
   (its external `clover-extract` was not read).
8. **Moderation**: comments pass `isCommentHidden` (blocked, reported, AI-held) in the feed, communities page, terminal and
   notifications; greenhouse passes `isHidden`/`isReported` in `foldGreenhouse`; people from `directory` are skipped by `isHiddenAuthor`.
   Likes, dislikes and comment likes are only counted and are not filtered by blocked liker today: the copy does not change that.
   Bad-word masking happens when a card is drawn. No new filter is needed.
9. **A weak app key makes a signature anyone could forge**: the capture must also require `survivesStrictVerify`, or it would freeze a forgery.
10. **"The network also holds it in the new format"** cannot happen inside one state (one record per key), and readers prefer the network
    anyway: no code. **The published wasm from git is not needed** either: a contract key is made from the code hash, and `legacy.ts` has them all.
11. **`--prune` cannot take a record back from the public git history** of this repository. The dialog and the runbook must say it.
12. Build, tried in a scratch folder: `import("./x.json", { with: { type: "json" } })` works in Node, becomes its own chunk in Vite, and
    esbuild puts it inside the terminal chat's one file with no config. There is no single-file web build; the gateway build
    (`split-freenet-dist.mjs`) copies every chunk. So the terminal chat **does** carry the copy: leaving it out needs extra code, and
    then its `checkJoined` could not run safely. It obeys `legacy_remove` because it runs the same `FreenetClient`.
13. In Node `appPath()` is `RADICA_APP_PATH` unless `RADICA_WEB_URL` is set, so old log signatures verify as they are. In a testnet or dev
    build it is another path, and there the copy must stay off: it belongs to the published app's logs.

## Amendment (2026-12-28, maintainer's decision): the copy lives on Freenet, not in the repository
Wins over whatever below says that the file is committed, shipped with Radica or a chunk of it (requirements 2, 4 and 6, RC 11 and 12, the plan, core-1).
- The capture writes `ui/legacy-snapshot.json`, which git ignores. `--pack` makes `ui/dist-legacy/` from it: `legacy.json` (no `cert`: some
  name a private node address) and `liliput.json` (only what Liliput shows). `legacy:publish` / `legacy:update` publish it with the fdev key `radica-legacy`.
- Clients read the container over the node's WebSocket (`webContainer.ts`), key in `ui/freenet-assets.json` `legacyKey`. No fingerprint is
  pinned, so a removal needs no release. Signatures are checked at capture; after that the maintainer's signature on the container stands for them.
- `getCommunities` no longer waits for the copy (a slow container would hold every list): the old ones show when it arrives. `createCommunity`,
  `checkJoined`, `publishOwnCommunities` and `legacyRecordCount` still wait. A failed load is tried again after a minute.
- An empty `legacyKey` means no copy; `split-freenet-dist.mjs app` then stops, except on a pull request, and so do the app builds on a tag.
- Until the copy arrives, old bans, post removals and AI holds do not apply in communities that show without it (the built-in ones), and
  whoever edits one of those then may overwrite an older description. Accepted: a few seconds at start, or while the container is unreachable.
- When the copy loads after a failure, the client joins again and publishes its own communities, as it would have at start.
- Honest limit to state: copies that others already downloaded may remain.

## Requirements
1. **Capture script** `ui/scripts/legacy-snapshot.mjs`, run by the maintainer from a checkout, one command, against their own node. GET
   requests only: never signs, puts, updates or subscribes. Starting point: `/mnt/project-files/contract-migration/count-dropped.mjs`
   (works on the maintainer's Windows node; note `realpathSync` for the main guard). Contract keys come from `LEGACY` (RC 10).
   - Keeps only what `sanitizeLegacy*` drops **for its old format** (no `v`), with a valid signature (`verifyAuthorSignature` over the
     legacy messages) and `survivesStrictVerify` (RC 9), not dated in the future; `compactLog` runs on what passes (plus entries in the current format).
   - Logs (allow list, nothing else is ever read or written to the file): `communities`, `post-edits`, `directory`, `supporters`,
     `supporter-receipts` (only `receipt`, not `rejected`), `poh`, `ghostkeys`, `delegations`, `greenhouse`, `reports` (only entries by
     `AI_REPORTERS`), and `reactions/<pubkey>`. Comments and likes from feeds. **Never** `room/`, `dm/`, `inbox/`, `mailbox/`, `devices/`.
   - Leaves out: authors blocked by the maintainer (their running of communities stays, or the names would be free), comments under or equal to a target the maintainer reported, authors who asked for
     removal (requirement 4), and comments whose post id exists in more than one feed (old comment signatures do not name the feed).
     Also comments and likes whose post or comment id contains `:` (the old message joins fields with it), and edits of a post that its
     author's feed, once read, no longer holds (an edit quotes a deleted post). If the maintainer's blocklist cannot be read, it stops.
   - Retries what the node did not answer, looks for a missing feed or log under the earlier generations too, prints totals and exactly
     what it could not reach (counts, no names or texts), and writes `ui/src/legacySnapshot.json` deterministically (sorted keys).
   - `--prune`: no full capture; drops from the existing file the authors who asked for removal and any `--remove <pubkey>`.
2. **File** `ui/src/legacySnapshot.json`: `{ "v": 1, "made": <ms>, "logs": { "<name>": [entry…] }, "feeds": { "<owner>": { "<postId>":
   { "comments": { "<author>:<id>": … }, "likes": { "<liker>": … } } } } }`. Committed **empty** in this PR, filled once the maintainer runs
   the script. Loaded as its own lazy chunk, not in the main bundle.
3. **Reading** (`ui/src/legacySnapshot.ts` plus hooks in `LogStore` and `FeedStore`):
   - The copy is merged into what readers get (`LogStore.entries`/`memo`, `FeedStore.getFeed`/`peerPosts`), never into storage, backups,
     `take`, `appendMany`, `saveFeed` or any push. A record from the network under the same key always wins.
   - Object references stay stable while nothing changes (`sizedPosts`), and caches are cleared when the copy arrives.
   - Before the copy has loaded, nothing irreversible may be decided on its absence: `createCommunity` (name free?) and whatever prunes
     joined communities must wait for it, and so must the re-publishing in `setIdentity` (RC 4). If loading it fails, `createCommunity`
     must fail too, not hand out an old name.
   - Used only where `appPath()` is the published app's (RC 13).
   - All 3 moderation layers keep applying: the records go through the same folds and cards as before.
4. **Removal by the author.** An author signs `{ type: "legacy_remove" }` into the shared `post-edits` log (already loaded by every
   client). From then on every client hides that author's old comments, likes, reactions, greenhouse, directory, supporter and badge
   records and community joins, at once and without a new release; the next `--prune` takes them out of the file. Kept, and said in
   the dialog: post edits (hiding one would bring the first text back) and community administration (creation, moderators, bans,
   removals), or the community could be taken over. Those go only by asking the maintainer (`--remove`, which takes everything out).
   Records of a person: signed by them, a supporter receipt with them as `donor`, and in `--prune` / `--remove` also others' likes on
   their old comments (RC 6). A removed join is not published again (RC 5).
   Honest limit to state: whoever already has a copy of an earlier Radica release still has the file, and so does the history of
   Radica's public code repository (RC 11).
   - UI: Identity → Access & backup, a button "Remove my old public records", shown signed in only when the copy holds some of mine,
     with a confirm dialog. Not undoable.
5. Docs: runbook (capture before publishing, prune, removal requests, private rooms are **not** covered), correct the migration entry in
   `ui/src/updates.ts` (old records stay readable; old private-room entries do not move), guide section, CHANGELOG, CONTEXT.
6. A test reads the committed file: valid shape, only allow-listed names, every record old-format with a valid signature, no duplicates.

## Out of scope
Private rooms (a member re-signing their own entries is a separate task), the attester and archive (they do not show the
copy), new wasm. The terminal chat gets the copy with the shared client, with no work of its own (RC 12).

## Plan
**Wire format**: one new body in the shared `post-edits` log, `{ type: "legacy_remove" }`, an ordinary signed v2 entry. No contract
change. Old records keep their old signatures and stay in the file; nothing is re-signed.

**New `ui/src/legacySnapshot.ts`** (no DOM, no import from `freenet.ts`)
- `SnapshotFile` type (requirement 2) and `SNAPSHOT_LOGS`, the allow list, with `isSnapshotLog(name)` (also `reactions/<64 hex>`). The
  capture script and the file test import these.
- `foldLegacyRemoved(entries): Set<string>`: authors of `legacy_remove` entries. `belongsTo(name, entry, pk)`: author or receipt `donor`.
- `class LegacySnapshot({ load, removed, onReady })`; the default `load` is the dynamic JSON import.
  - `ready(): Promise<boolean>`: never rejects; false when loading failed, and the next call tries again. Off (RC 13): true, and empty.
  - `log(name): LogEntry[]` and `feed(owner)`: what readers get, minus removed authors, **the same reference until the set of removed
    authors really changes** (compare the sorted keys, `post-edits` changes at every edit). The first call for a name in the copy's
    scope starts the load. `post-edits` is never filtered, which also keeps `removed()` from calling itself. `communities` loses only
    `community_join` and `community_leave` of a removed author. `reports` is not filtered.
  - `raw(name)`: the unfiltered entries, for `checkJoined`. `countOf(pk)`: that person's records that removal would still hide.

**`ui/src/logStore.ts`**: new optional dep `frozen?: (name) => LogEntry[]`. Today's `entries()` becomes private `stored()`, used by
`appendMany` and `take`. Public `entries()` = `stored()` plus frozen entries whose key `record(name)` lacks, cached by both references;
`stored()` itself when there are none. `memo` compares the `entries()` reference instead of the raw text, so it needs no clearing.

**`ui/src/feedStore.ts`**: new optional dep `frozen?: (owner) => posts part of the file | undefined`. A private helper adds, for posts
the feed still holds, `{ ...old, ...post.comments }` and the same for likes, on copies, cached in a `WeakMap` by the original object
plus the frozen reference; with nothing to add it returns the original. Used at the end of `getFeed` and `peerPosts`. The body of
`getFeed` becomes a private method without the copy, which `syncOwnFeed` and `migrateOwnFeed` call.

**`ui/src/freenet.ts`**
- Build `LegacySnapshot`, pass `frozen` to both stores, `removed` = `logs.memo("post-edits", "legacy-removed", foldLegacyRemoved)`.
  `onReady`: `applyLog("directory")`, `notifyListeners()`.
- `getCommunities`: await `ready()`. `createCommunity`: throw a `t()` text when `ready()` is false. `setIdentity`: the
  `freenet_communities` loop runs after `ready()`, only when true and `me` has not changed.
- `checkJoined`: await `ready()`; false: return before `communitiesLoaded = true` and before the node's list is touched. `mine` also counts
  my entries in `raw("communities")`, and nothing is joined again when I am in the removed set.
- For the UI: `legacyRecordCount(): Promise<number>` (mine, after `ready()`) and `removeLegacyRecords(): Promise<void>` (append with
  `flush`, then `checkJoined()` so the node's list forgets the old joins, then `notifyListeners`).

**`ui/scripts/legacy-snapshot.mjs`**: pure functions (`captureLog`, `captureFeed`, `pruneFile`, `serialize`) and a guarded main.
- Imports by `pathToFileURL`, as `count-dropped.mjs`: `shared/legacyFilter.js`, and from `ui/src` `logfold.ts`, `crypto.ts`, `legacy.ts`,
  `whoiam.ts`, `legacySnapshot.ts` (all load under `--experimental-strip-types`). Stops if `appPath() !== RADICA_APP_PATH`.
- Reads through `attester/src/freenetLog.js`, which gets one more returned helper, `getAt(api, codeHashHex, params)`: raw bytes, and it
  throws, so "not found" and "no answer" stay apart. Order: `LEGACY[kind]`, newest first, 3 tries on no answer; an older generation only when
  the newer one has nothing.
- People: authors in `people`, `directory`, `handles` and every log on the allow list (more than the count used), then their feed and
  `reactions/<key>`.
- `--prune` reads `post-edits` under `CURRENT.log` and stops, file untouched, when it cannot. Output has sorted keys, indent 1.

**Moderation**: layer 1, texts are masked when drawn; layer 2, same folds and filters (RC 8), old AI holds and community rules come back;
layer 3, Report and Hide Author sit on the same cards. The capture leaves out what the maintainer already blocked or reported.

**Files**
- Core only: `ui/src/legacySnapshot.ts`, `ui/src/legacySnapshot.json`, `ui/src/logStore.ts`, `ui/src/feedStore.ts`, `ui/src/freenet.ts`,
  `ui/scripts/legacy-snapshot.mjs`, `attester/src/freenetLog.js`, `package.json` (one script line, `legacy:snapshot`), `docs/MIGRATION_RUNBOOK.md`.
- UI only: `ui/index.html`, `ui/src/identity.ts`, `ui/src/updates.ts`, `ui/src/locales/**`.
- Tester only: `ui/tests/`, `CHANGELOG.md`, `README.md`, closing this spec. `CONTEXT.md` is already updated.

**Left out**: a setting to turn the copy off, partial removal, undo, a list of what will be removed.

**Open risks**
- Publishing people's old comments in a public repository is permanent there, and they were not asked. Maintainer's decision.
- Anyone can still date a `community_create` before the old one and win the fold. True today as well; the copy does not make it worse.
- The archive does not have the copy, and Liliput only the comments and likes (scobru/liliput#65). In the archive an old community can look unowned, or owned by a moderator who edits it after the
  migration. Radica itself keeps the real owner.
- `--remove` of a community's creator frees its name. The runbook must say so.
- Someone who lost their key cannot sign a removal, and the maintainer has no proof that the request is theirs.
- Until the copy and `post-edits` have loaded, old records are missing or removed ones may show for a moment.

## Amendment (2026-12-28, after a review by Maciej)
- **Provenance:** without its certificate a Viso signature cannot be checked: 78 of the 940 published records could be. `publishable` now keeps certificates whose `base` is a loopback address (928 of 940 can be checked) and still drops those naming a person's node (12).
- **Last local copy:** the first load of a feed or log under the new rules rewrites the stored one without old-format records. `keepOwnOldRecords` first puts one's own aside under `radica_own_old_records_<pubkey>` (local only, never shown, pushed or in a State Backup), for a re-signing that is not built yet. Logs are not kept between runs by the apps, nor anything in a sandboxed browser page, so there it helps only within the session.

- **Old direct messages and rooms** (found by a rehearsal on a local node: data written by `master` in both formats, then updated to this branch): log v4 drops old-format entries of `dm/*` and `room/*`. Devices with their own storage still showed them, a browser did not, and on a node without the backup of the room list a room whose descriptor is old would not open. `OldChats` (`ui/src/oldChats.ts`) reads them from the earlier contracts through `LogStore`'s `frozen`, verified and never stored as a log or pushed. This replaces "Private rooms are not covered" above. After it, the rehearsal showed the same messages, members and room names in a browser, on the same device and with an empty store. Secret Chats and Viso accounts were not part of it.

## Tasks
- [x] [core] **core-1**: `ui/src/legacySnapshot.ts` and the empty `ui/src/legacySnapshot.json` (`{ "v": 1, "made": 0, "logs": {}, "feeds": {} }`).
- [x] [core] **core-2** (after: core-1): `frozen` in `ui/src/logStore.ts` and `ui/src/feedStore.ts`, as in the plan.
- [x] [core] **core-3** (after: core-2): `ui/src/freenet.ts`: wiring, the four waits, `checkJoined`, `legacyRecordCount`, `removeLegacyRecords`.
- [x] [core] **core-4** (after: core-1): `ui/scripts/legacy-snapshot.mjs`, `getAt` in `attester/src/freenetLog.js`, the `package.json` line.
- [x] [core] **core-5** (after: core-4): `docs/MIGRATION_RUNBOOK.md`: capture before publishing (what to run, read and commit), prune and `--remove` (freed names, git history, lost keys), private rooms not covered, section 7.3 corrected.
- [x] [ui] **ui-1** (the two methods named in the plan; build after: core-3): in `ui/index.html` Access & backup, a section hidden by default with "Remove my old public records"; in `ui/src/identity.ts` show it when signed in and `legacyRecordCount()` > 0 (ignore an answer for a previous identity), `confirmDialog` with what goes, what stays, that old community joins end, and the honest limits, then `removeLegacyRecords()`, toast, hide. Queued offline: say so (`hasUnsentLog("post-edits")`).
- [x] [ui] **ui-2**: migration entry in `ui/src/updates.ts` (old public records stay readable, read only, and how to remove yours; old private-room entries do not move), `#guide-modal`, and all 5 languages in `ui/src/locales/` for ui-1, the guide and core-3's `createCommunity` text: "Radica could not load its copy of the old communities, so it cannot tell whether this name is free. Reload and try again."
- [x] [test] **test-1** (after: core-2): `ui/tests/legacySnapshot.test.ts`, `logStore.test.ts`, `feedStore.test.ts`: the copy shows and never reaches storage, `take`'s push, `appendMany`, `saveFeed` or `migrateOwnFeed`; the network wins per key; delete, edit and un-like of an old record; stable references, and new ones when the copy arrives or an author is removed; receipts by `donor`; post edits and community administration stay; failed load, then retry; off for another app path.
- [x] [test] **test-2** (after: core-3): real `FreenetClient` with an injected copy (as `dmWakeup.test.ts`): an old community keeps its owner; `createCommunity` on its name fails, also when loading fails; `setIdentity` publishes nothing for it; `checkJoined` neither re-joins after a removal nor shortens the node's list when loading fails.
- [x] [test] **test-3** (after: core-4): capture and prune on fixtures: bad signature, weak key, `v: 3`, future date, `:` in an id, post id in two feeds, blocked, reported, removed, edit of a deleted post, receipt and comment likes in prune, same output twice, no name outside the allow list; `foldPostEdits`, `compactLog` and the archive ignore `legacy_remove`; the committed-file test (requirement 6; it passes on the empty file).
- [x] [test] **test-4** (after: all): `npm test`, `npm run build` (own chunk for the copy), `npm run cli:build` in `ui/`; `npm test` in `attester/`; no diff in `contract/`, `log-contract/`, `ui/src/wasm/`, `ui/src/legacy.ts`; `CHANGELOG.md`, `README.md`, close the spec. The run against a real node is the maintainer's.
  > note (test): `attester/` passes 73 of 74 here; `imageScan.native.test.js` could not download its model in this environment (it does not touch this change).
  > note (ui): 7 app and 3 guide strings were added, so the fixed counts in `ui/tests/i18nBuild.test.ts` must become 3329 and 277.
- [x] [core] **core-6** (after: core-4): the amendment.
- [x] [test] **test-5** (after: core-6): `publishable`, the load over a container, the whole suite, a run on a real local node.
