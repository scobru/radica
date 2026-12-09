# TASK-082: SoundCloud-style timed comments on the waveform (Radica only)

## Reality check (2026-12-09)

**Decision (maintainer): timed comments live only in Radica, in a Radica-own log.** No FreeTunes change, no contract or wasm change, nothing in `D:\freetunes`, no Radica app path in a FreeTunes contract. (An earlier draft of this spec recommended extending FreeTunes' `comments` contract; that plan, its FreeTunes tasks and the wasm copy are dropped.) **FreeTunes' own comments (its `comments` contract, `meta.comments`) are not shown in Radica, and Radica's timed comments are not shown in FreeTunes.** The two apps keep separate conversations on the same track.

What the code says:
1. **Radica waveform is fake and decorative.** `trackWaveformBars(seed, 24)` (`ui/src/audioPlayer.ts:82`) feeds `<div class="music-waveform" aria-hidden="true">` in each track row (`ui/src/musicPage.ts:334-346`, CSS `styles/15-music.css:127-171`). It does not seek; seeking exists only on the mini-player range `#gap-seek` (`musicPage.ts:481-502`).
2. **`peaks` never reaches Radica.** `parseRelease` (`ui/src/freetunes.ts:228`) builds `FtTrack = {title, chunks, ms}` and drops `track.peaks`. FreeTunes writes `peaks` (200 chars of base64url, level 0..63, `peaksOf`) only on releases published since its PR #6; older releases have none, so the pseudo-bars fallback stays.
3. **No Radica code reads or writes comments on a FreeTunes release.** Everything needed for a Radica-own store exists: the log contract (`log-contract/src/lib.rs`, unchanged), signed entries with proof of work (`logStore.ts` `append`, `crypto.ts` `logMsg2Of`), per-name logs read with `freenet.refreshLog(name)` and folded with `logfold.ts`, and `freenet.reportPost` / `isHiddenAuthor` / `aiHeldTargets` on top.
4. **The log contract already gives what a per-release comment log needs.** The signed message hashes the whole body (`entry_msg2`: parameters, author, id, ts, BLAKE3 of body, nonce), so a field inside the JSON body, such as `at`, is covered by the signature and a relay cannot move it. Entries from non-owners need 12 bits of BLAKE3 proof of work (`POW_BITS`). A log named `<name>/<64-hex key>` belongs to that key: its owner needs no PoW and is never evicted, and past `MAX_ENTRIES` (10,000) others' oldest entries make room instead of new ones being refused (`kind()`, `merge_at`). A plain shared log would instead refuse new entries when full, so a flood could block it.
5. **Release-owner removal is possible only through Radica.** The release owner is the first 64 hex of the release `params`, a whoiam persona. It can write to a Radica log only with a Radica session for the same persona (same Viso persona or same imported key): a FreeTunes session is refused, because the log contract checks the delegation against Radica's app path. So the owner can remove comments if they also use Radica with that persona; if they never open Radica, they cannot, and readers rely on Report, Hide Author and curators.
6. **A new log name would be probed under every old log generation.** `legacyFor` (`ui/src/legacy.ts`) returns all of `LEGACY.log` for an unknown log, and each probe is a `get` on a contract that cannot exist. The new `ftcomments/` logs were never written by an older build, so they need an exception like `notices/`.
7. **Reading a log that was never written times out** (see the `freenet.ts` comment "a get on a not-yet-created contract times out, push creates it"): comments must load lazily and the empty state must not look like an error.
8. Not done anywhere yet: seek on the Radica waveform, `at`, avatars under a wave, composer at the player.

## Context & Goal
Radica's Music page (`ui/src/musicPage.ts`, `trackWaveformBars` in `ui/src/audioPlayer.ts`) draws a fake, deterministic
waveform (24 bars seeded from the track name). FreeTunes already stores the real waveform per track (`peaks`, one base64url
char per slice, `peaksOf` in freetunes `ui/src/tags.ts`).
Goal, as on SoundCloud: in Radica the waveform is the real one, comments sit under it at the second they refer to, shown as
the author's avatar; hovering (and tapping) an avatar shows the comment in a tooltip; the listener can post a comment at the
current play position. Comments are Radica's own (a Radica log); FreeTunes is not touched.

## Requirements
1. Real waveform in Radica from the release's `peaks` (fallback: today's pseudo-bars when a release has none). Click/drag
   on it seeks (if it does not already).
2. A timed comment has a position `at` (ms into the track), covered by the entry's signature so a relay cannot move it. A
   comment without a valid `at` is untimed: it shows in the track's comment list, never as an avatar on the wave.
3. Under the waveform: one avatar per timed comment at its position (overlaps cluster, never hide each other); hover or
   focus or tap shows a tooltip (author, avatar, text, time `m:ss`); keyboard reachable; no layout shift.
4. Post: a field at the player ("comment at 1:23", the play position when typing began, editable); needs an identity; the
   log's proof of work and client-side caps limit spam.
5. Storage: a Radica-own log per release, built on the existing log contract and signed-entry machinery (no new contract,
   no new wasm). FreeTunes' own comments are not read or shown in Radica; Radica's comments do not appear in FreeTunes.
6. Moderation, all 3 layers (AGENTS.md): on-device `analyzeTextContent`/`maskProfanity` (respect `maskBadWords`); trusted
   curator/WoT filtering (hidden/blocked authors, reported, AI-held; authors still see their own); manual **Report** and
   **Hide Author** on each comment. Removal by the comment's author, and by the release owner when they use Radica with
   the release's persona (otherwise not possible, see Reality check 5).
7. Docs: `updates.ts`, `#guide-modal`, `CHANGELOG.md`, `README.md`, `CONTEXT.md`.

## Status
🟢 DONE (2026-12-09)

## Plan

### The log (reuses `log-contract/`, unchanged)
- **Log name** `ftcomments/<release id>/<owner persona hex>`: `<release id>` is the release's instance id as in the directory (`FtReleaseItem.id`), `<owner>` is `params.slice(0, 64)` lowercased and checked as 64 hex (the directory's `owner` is not trusted over `params`). Because the last segment is a 64-hex key, the contract treats it as **owned by the release owner**: the owner posts without proof of work and is never evicted, and when the log reaches 10,000 entries others' oldest entries drop instead of new ones being refused. One log per release, tracks told apart inside the body. Helper `trackCommentsLog(releaseId, params)` returns the name or null.
- **Entry bodies** (JSON in `Entry.body`, signed like every log entry: `logMsg2Of`, `v: 2`, BLAKE3 PoW 12 bits for non-owners, `ts` signed):
  - `{ "type": "ft_comment", "track": "<first chunk address of the track>", "at": <int ms, optional>, "text": "<1..500 chars>" }`
  - `{ "type": "ft_comment_remove", "target": "<comment author hex>:<comment entry id>" }`
  - `track` is the track's first chunk address (`FtTrack.chunks[0]`), not its index: FreeTunes lets the artist reorder tracks, an address survives that. A track whose audio is re-uploaded starts with no comments (accepted).
  - `at` sits in the body, so the body hash in the signed message covers it. The id is the usual random `<time base36><random>`; the comment's report/remove target is `<author>:<id>`, the same shape every other reported target has.
- **Fold** `foldTrackComments(entries, owner)` in `ui/src/logfold.ts` (where folds live), pure and deterministic whatever the arrival order. Accepts an entry only if its body parses and: `track` is a string of 1..100 chars; `text` trimmed is 1..500 chars with no control character except `\n`; `at`, when present, is an integer `0 <= at <= 21_600_000` (6 h), otherwise the comment is kept as **untimed** (it is not dropped: a bad `at` must not hide a comment). Removal: a `ft_comment_remove` takes effect when its signer is the target's author or `owner`; anyone else's is ignored. Limits so one key cannot drown a track: at most 30 live comments per author per track (the newest by `ts`, then key), at most 500 per track. Order: wave by `at`, then `ts`, then key; list by `ts`, then key. Output per track: `{ key, author, id, track, at?, text, ts }[]`.
- **Edits**: none (YAGNI). To change a comment, remove it and post again.
- **Compatibility**: new log names only, nothing existing is touched. The log contract and `CURRENT.log` do not change, so no generation migration. `legacy.ts` gets one rule so the new logs are not probed in every old generation (`legacyFor("log:ftcomments/...")` returns `[]`, like `notices/` does today) and `legacy.test.ts` gets a case. An old Radica build ignores the unknown entry types.

### Radica (`ui/src`)
- `waveform.ts` (new, pure): `isPeaks(s)` (`/^[A-Za-z0-9_-]{8,400}$/`), `wavePath(peaks)` (SVG path, viewBox `0 0 <n> 64`, same bar shape as FreeTunes' `wavePath`), `pseudoPeaks(seed)` (turns the `trackWaveformBars` output into a peaks string, so there is one render path), `fractionAt(x, left, width)` (clamped 0..1).
- `freetunes.ts` `parseRelease`: `FtTrack.peaks?` kept when `isPeaks`, else omitted.
- `waveComments.ts` (new, pure): `formatAt(ms)` (`m:ss`, reuses `formatAudioTime`), `parseAt("1:23" | "83") -> ms | null`, `clampAt(ms, durMs)`, `layoutAvatars(items, durMs, widthPx, sizePx)` -> clusters `{ leftPct, ids[] }` (sorted by `at`, greedy: join the last cluster while closer than 0.8 x size; edge-clamped). A cluster with n > 1 shows a count badge and one popover listing its comments.
- `freenet.ts` (core, small): `trackComments(releaseId, params)` = `logs.memo` of `foldTrackComments` over `ftcomments/...` (null name -> empty), `refreshTrackComments(releaseId, params)` (= `refreshLog`, non-urgent), `postTrackComment(releaseId, params, track, at, text)` and `removeTrackComment(releaseId, params, target)` via `logAppend` (flush: true, so the post is on the network or queued for retry like any entry). The first append creates the contract (push, not get).
- `musicPage.ts` (page wiring only): per track row a `.music-wave` (SVG path `all` + `done`, a pointer and keyboard seek layer with `role="slider"`), a fixed-height `.music-cmt-lane` (always rendered, so late comments never shift the layout), a `💬 n` toggle opening the list (untimed comments live only there), and in the active row the composer. `timeupdate` moves the `done` clip of the active row. Click or drag on the active track's wave seeks (clamped to `audioEl.seekable`, as `#gap-seek` does); on an inactive row a click starts that track (no deferred seek; YAGNI). Comments load lazily: when a track of the release first plays or `💬` is pressed, never at tracklist hydration; an empty or not-yet-existing log shows "No comments yet", not an error.
- Popover (`.music-cmt-pop`): opens on hover, focus and tap of an avatar, stays open while pointer or focus is inside, closes on `Esc` or outside click; shows avatar, name (`getAuthorDisplayName`), time `m:ss` (click seeks there), text (`maskProfanity` when `shouldMaskBadWords()`), and **Report**, **Hide Author**, **Remove** (author, or release owner). The same buttons are on each row of the list.
- Composer: "comment at" is a `m:ss` input set once to `audioEl.currentTime` on the first `input` event after focus (then user-editable; empty = untimed), a text box (`maxlength 500`) and Post. Needs an identity (`requireIdentity("comment")`; guests read only). Before posting: `analyzeTextContent(text)`; if flagged, confirm through the existing dialog like the other composers; a "posting…" state covers the proof of work (12 bits, a few thousand BLAKE3 hashes).
- Avatars: `getAuthorAvatarUrl(pk)` (passed as a dep) with `generateDefaultAvatar(pk)` as fallback, 22 px circle buttons.
- `main.ts` (`loadMusicPage` deps): `getIdentity`, `getAuthorName`, `getAuthorAvatar`, `getAiHeld: () => freenet.aiHeldTargets()`, `trackComments` / `refreshTrackComments` / `postTrackComment` / `removeTrackComment` from `freenet`, `reportComment: (author, id, label) => reportContentTarget(author, id, { label })`; hide author is the existing `hideAuthorWithToast`. `getReportedTargets` and `getHiddenAuthors` already exist.
- CSS only in `styles/15-music.css` (lane height, avatar, cluster badge, popover, composer; reduced motion respected; the popover is absolutely positioned inside the row so it cannot shift layout).

### Moderation, 3 layers
1. On device: the composer runs `analyzeTextContent`; display runs `maskProfanity` on text when `maskBadWords` is on. No image upload, so `analyzeImageFile` does not apply.
2. Trusted lists: before drawing, comments from hidden authors (`isHiddenAuthor` / `getHiddenAuthors`), with `<author>:<id>` in `reportedTargets` (curator reports and removals), or in `aiHeldTargets()` are dropped; my own comments always stay. The AI helper does not scan these comments today; it honours nothing new, but a hold on `<author>:<id>` works if one is ever filed.
3. Manual: Report (`freenet.reportPost(author, id, reason, null, true)` through `reportContentTarget`, lands on my blocklist and in the moderators' queue as for releases) and Hide Author on every avatar popover and list row; Remove for the author, and for the release owner when signed in to Radica as the release's persona.

### Limits of what is possible
- Release-owner removal needs the owner to be signed in to Radica as that persona (Reality check 5). A FreeTunes-only owner cannot remove, and nothing in Radica can change that without a FreeTunes change, which is out of scope.
- A flood by many keys can still push others' oldest comments out of a 10,000-entry log (the contract's eviction); the per-author and per-track fold caps and Hide Author limit what readers see.
- A release published under a different persona than the Radica one (Viso persona not the same key) is just not "owned" in Radica: the log still works, only the owner's no-PoW and removal rights belong to the persona in `params`.
- No live subscription UI beyond what `refreshLog` already gives; the list updates after a post and on the usual log refresh.

### New `CONTEXT.md` terms
**Timed comment**, **Track comments log**, **Wave lane** (written at the very end).

## Tasks
- [x] [core] core-1: `ui/src/waveform.ts` (new, pure): `isPeaks`, `wavePath`, `pseudoPeaks(seed)` (from `trackWaveformBars`), `fractionAt`.
  > core note: export const isPeaks(s: unknown): s is string; wavePath(peaks: string): string; pseudoPeaks(seed: string, count = 24): string; fractionAt(x: number, left: number, width: number): number (0 when width <= 0). Seed for pseudoPeaks: use the old `${id}:${idx}:${tr.title}`.
- [x] [core] core-2: `ui/src/freetunes.ts` `parseRelease` / `FtTrack`: keep `peaks` when `isPeaks`. (after: core-1)
  > core note: `FtTrack.peaks?: string` (only when isPeaks). `parseRelease` unchanged otherwise.
- [x] [core] core-3: `ui/src/waveComments.ts` (new, pure): `formatAt`, `parseAt`, `clampAt`, `layoutAvatars` clustering.
  > core note: MAX_AT_MS = 21_600_000; formatAt(ms: number): string; parseAt(s: string): number | null ("1:23" or "83" seconds, "" -> null, "1:75" -> null); clampAt(ms: number, durMs: number): number (whole ms, 0..durMs); layoutAvatars(items: {id: string; at: number}[], durMs: number, widthPx: number, sizePx: number): {leftPct: number; ids: string[]}[]. leftPct = cluster centre, edge-clamped. Returns [] when durMs, widthPx or sizePx is not > 0: call it again once the width and duration are known. Pass only timed comments (`at !== undefined`); ids keep the input order for equal `at`, so pass them in list (ts, key) order.
- [x] [core] core-4: `ui/src/logfold.ts`: `trackCommentsLog(releaseId, params)` and `foldTrackComments(entries, owner)` as in the Plan (validation, removal by author or owner, per-author and per-track caps, deterministic order).
  > core note: logfold.ts: trackCommentsLog(releaseId: string, params: string): string | null; foldTrackComments(entries: LogEntry[], owner: string): Map<string, TrackComment[]> (key = track = first chunk address; each list oldest first by ts then key); type TrackComment = {key: string; author: string; id: string; track: string; at?: number; text: string; ts: number} (key = `<author>:<id>` = the report/remove target); TRACK_COMMENT_MAX_AT. Removal target is `<author>:<id>`.
- [x] [core] core-5: `ui/src/freenet.ts`: `trackComments`, `refreshTrackComments`, `postTrackComment`, `removeTrackComment` (`logs.memo`, `logAppend` with `flush: true`). (after: core-4)
  > core note: freenet: trackComments(releaseId, params): Map<string, TrackComment[]>; refreshTrackComments(releaseId, params): Promise<void> (never rejects); postTrackComment(releaseId, params, track, at: number | null | undefined, text): Promise<void> (trims, throws on bad length/release; omits `at` when not an integer 0..6 h; pass ms from clampAt); removeTrackComment(releaseId, params, target): Promise<void>. Methods on the `freenet` instance; type TrackComment is exported from logfold.ts.
- [x] [core] core-6: `ui/src/legacy.ts`: `legacyFor` returns `[]` for `log:ftcomments/`.
  > core note: legacyFor("log:ftcomments/...") returns [].
- [x] [ui] ui-1: `ui/src/styles/15-music.css`: `.music-wave` (svg `all`/`done`), `.music-cmt-lane` (fixed height), avatar, cluster badge, `.music-cmt-pop`, composer, list rows; keep `.music-waveform` for the fallback until removed.
- [x] [ui] ui-2: `ui/src/musicPage.ts`: wave + lane + `💬` toggle + composer per track row; seek on the active wave (pointer drag, arrow keys, `role="slider"`); `done` clip on `timeupdate`; lazy comment load; popover (hover, focus, tap, `Esc`, outside click); Report / Hide Author / Remove; masked text; post flow with identity check and `analyzeTextContent`; `MusicPageDeps` additions. (after: core-1, core-2, core-3, core-4, core-5, ui-1)
- [x] [ui] ui-3: `ui/src/main.ts` `loadMusicPage` deps (identity, name, avatar, AI holds, comments API, `reportComment`). (after: core-5, ui-2's `MusicPageDeps`)
- [x] [ui] ui-4: `ui/src/updates.ts` entry (2026-12-09), `ui/index.html` `#guide-modal` Music section (`<details>` at line 1571: real waveform, comment at the play position, avatars, Report/Hide; say FreeTunes' own comments are not shown here). (after: ui-2)
  > ui note (radica-ui): coded against Plan names, not yet type-checked against core. Assumptions for core to match or reply:
  > - `freenet.trackComments(id, params)` may return `Map<track, c[]>`, `Record<track, c[]>` or a flat array (musicPage normalizes all three); comment shape `{key, author, id, track, at?, text, ts}`.
  > - `layoutAvatars(items: {id, at}[], durMs, widthPx, sizePx)` -> `{leftPct, ids[]}[]`, `ids` are comment `key`s; `leftPct` already edge-clamped (CSS only centres with translateX(-50%)).
  > - `postTrackComment(id, params, track, at: number | undefined, text)`; `clampAt(ms, durMs)`; `parseAt(str)` -> ms | null; `FtTrack.peaks?: string`.
  > - deps `requireIdentity(action)` added in place of the Plan's `getIdentity`. Lane needs `ms` in the release (or the active track's audio duration): without a duration no avatars are drawn (list only).
  > - No change event from `refreshLog`: the lane/list re-render after the lazy load and after post/remove/report/hide only. `.music-waveform`/`.music-track-info` CSS is now unused (left for removal).
- [x] [test] test-1: `ui/tests/waveform.test.ts` (peaks validation, path shape, pseudo fallback, `fractionAt` clamps) and extend `ui/tests/freetunes.test.ts` (`parseRelease` keeps good `peaks`, drops hostile ones). (after: core-1, core-2)
- [x] [test] test-2: `ui/tests/waveComments.test.ts` (`parseAt`/`formatAt` round trip, clamp, clusters: same second, edges, ordering, no overlap beyond tolerance). (after: core-3)
- [x] [test] test-3: `ui/tests/trackComments.test.ts`: log name from params (bad owner -> null); fold: valid comment, bad text/track dropped, bad `at` -> untimed, removal by author and by owner honoured and by a stranger ignored, per-author and per-track caps, same result in any entry order; the signed message (`logMsg2`) changes when `at` in the body changes; owner-scoped log needs no PoW in `LogStore.append` (fake deps) while a non-owner does. (after: core-4, core-5)
- [x] [test] test-4: `ui/tests/legacy.test.ts`: `legacyFor("log:ftcomments/x/y")` is `[]`, others unchanged. (after: core-6)
- [x] [test] test-5: `npm test`, `npm run build` (0 errors); check the 3 moderation layers on the avatar popover and the list, `updates.ts`, `#guide-modal`, `CHANGELOG.md` (entry under 5.8.0), `README.md` (Key Features: timed comments on the Music waveform, Radica-only), `CONTEXT.md` terms; check no file under `log-contract/` or `D:\freetunes` changed; close the spec. (after: all)
  > tester note: `npm run build` 0 errors; `npm test` 930/932 pass, the 2 failures (`roomCryptoInterop`, `sharedProtocol`) are `Cannot find package '@noble/ed25519'` from `attester/src/roomCrypto.js`: the worktree has no `attester/node_modules`, not this feature. Not run in a browser: seek, drag, popover (hover/focus/tap/Esc/outside), cluster layout and posting are unverified visually.
