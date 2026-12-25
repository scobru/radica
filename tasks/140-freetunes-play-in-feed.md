# TASK-140: Play a shared FreeTunes track from the feed

## Reality check (2026-12-25)
Reproduced in Chromium against the vite dev server: the whole app offline, posts handed in as peer events, a fake release and
real MP3 chunks. Nothing shipped yet, no product question open.
1. **Reposts have no player: confirmed**, in feed, single post, communities and profile → Reposts (0 play buttons in the quote).
2. **A redraw kills the player: confirmed** ("just now" → "2m ago" paused the track and showed a new ▶).
   **Wrong in this spec**: a track still loading does start. Its removed `<audio>` plays on, detached, while the card on
   screen shows ▶. No button stops it, and `pauseOtherFtAudio` cannot see it, so pressing ▶ gives **two tracks at once**.
3. **The raw route is unreadable: confirmed.**

Also checked:
- Play works with `preload="none"` + MediaSource. A live card put back in the same task (also after microtasks) keeps playing,
  with no `pause` event; one put back in a later task is paused. A loading card put back in the same task starts normally.
- Every filler runs right after its redraw, in the same task, so `fillFreetunes` can put the card back.
- "Same release and track" is not enough to choose the placeholder: the original and its repost are often both in the feed,
  and the original's placeholder is filled first, so the player would jump to the other post. The post must match too.
- `repostSeen` is a `Map` in memory of html strings, so an unfilled placeholder in it is safe. The card must be filled after
  both `innerHTML` writes of `fillReposts` (the cached one and the fresh one).
- Clicks: `bindPostCardListeners` (feed, single post) opens the original on anything but an `a`; `openProfilePost` (click and
  Enter) closes the profile on any click. Both need a guard. The feed's `keydown` acts only on the quote itself: fine.
- `communitiesRail.ts` needs **no change**: it fills reposts through `main.ts`'s `fillReposts`, and its click handler ignores
  the quote. So a click on a quote there opens nothing, today as before; not part of this task.
- `.repost-text` is cut at 8 lines, so the card goes after it, not inside. No CSS needed.

## Context & Goal
Scobru (2026-12-25): "when I re-share a FreeTunes track I have no play to play it in Radica's browse, from the post".
A post that shares a track (Music page → share: `🎵 Listening to **…**` + `#/r/<release>.<params>`) must be playable from
every place the feed shows it, and keep playing while the reader scrolls.

What reading the code shows (to be confirmed by the reality check):
1. **Reposts have no player.** `sharedPost` in `ui/src/main.ts` draws the shared post with `renderCaption` only, so a
   repost of a track shows its text and the raw route, never `freetunesCard`. A click inside `.repost-card` opens the original.
2. **A feed redraw kills the player.** `reconcileItems` replaces a card whose html changed ("just now" → "1m ago", a like,
   a comment). The new card holds an empty `.ft-card` placeholder, which `fillFreetunes` fills with a new `<audio>`; the old
   one leaves the document, so its track pauses, and a track still loading from Freenet never starts. On a new post this
   happens at least every minute.
3. **The raw route is unreadable.** `renderCaption` leaves a bare `#/r/<id>.<96+ hex>` as four lines of hex.

## Requirements
- A repost of a track shows the FreeTunes card under the quoted text; its controls (play, track rows, Open on FreeTunes) do
  their job and do not open the original post. Clicks elsewhere on the quote still open it. Moderation of the quoted post is unchanged.
- A playing or loading FreeTunes card survives a redraw of its post (feed, single post, communities, repost): same element,
  same position. Smallest way: `fillFreetunes` remembers the one card last started and, when it meets a placeholder of the
  same release and track while that card is out of the document, puts the live card back (synchronously: a media element
  moved within one task is not paused).
- Never two FreeTunes cards sounding at once, also when the live card is in another view.
- A bare FreeTunes route in any caption shows as a short link ("♪ release", "♪ track N", the labels `pathLabel` already uses)
  that opens the release on FreeTunes at the reader's node. Works in feed, single post, profile, repost and chat.
- No change to what is published: captions stay as they are, so posts already made are fixed too.

## Status
🟢 DONE (2026-12-25)

## Plan
A throwaway copy with this change passed the browser checks above in feed, single post, communities and profile.

No published data, signed message or contract changes; old posts are fixed because only drawing changes.

- `ui/src/freetunes.ts`: module variable `live` = the card last started and the post it was started in
  (`closest("[data-post-id], [data-msg-id]")`, its `postId ?? msgId`), set in `startTrack` (so it covers loading) and `onplay`.
  First thing for each `.ft-card:not([data-state])` in `fillFreetunes`: if `live.card` is not connected and post,
  `data-release` and `data-track` are equal, `card.replaceWith(live.card)` and return, synchronously.
  First line of `audio.onplay`: a card that is not connected pauses itself and returns (no ghost audio). With that guard
  `pauseOtherFtAudio`, `musicPage.ts` and `chatMedia.ts` need no change.
- `ui/src/caption.ts`: `RAW_URL_RE` also matches a bare `#/r/<id>.<96+ hex>`; `resolve` sends any url starting with `#/r/`
  (a Markdown link too) to `${nodeOrigin()}/v1/contract/web/${FREETUNES_SITE}/<route>`, label `customLabel ?? pathLabel(url)`.
  Feed, single post, profile, repost and chat all draw through `render`. `freetunes.ts` does not import `caption.ts`: no cycle.
- `ui/src/repost.ts`: only the comment on `mediaHtml` (now "the music card and the first picture").
- `ui/src/main.ts`: `sharedPost` puts `freetunesCard(caption)` before the picture in `mediaHtml`; `fillReposts` fills it after
  each write, same arguments as the feed's `fillFreetunes` call; the two click guards. An artist link in a quote gets its card too.
- Docs: `ui/src/updates.ts`, `#guide-modal`, `CHANGELOG.md`, `README.md`. `CONTEXT.md`: **Live FreeTunes card** (added).

**Moderation, 3 layers**
1. On-device: the quote's text goes through `renderCaption` as before; no new upload or text.
2. Curators, WoT, AI holds: `sharedPost` returns a note for a hidden author or reported/held post before any card is built,
   so no player. If that happens while it plays, the quote is replaced by the note and the player leaves the page: it stops.
3. Manual: Report and Hide author stay on the post's card and on the original.

**Left out**: a player for own posts in the profile's Posts tab (they open the post, which has one); opening the original from
a quote in communities; two cards still loading, where the slower one takes over when it arrives (as today, never both).

## Tasks
- [x] [core] core-1: `ui/src/freetunes.ts`: `live`, put the live card back in `fillFreetunes`, `onplay` guard for a detached card.
- [x] [core] core-2: `ui/src/caption.ts`: a bare FreeTunes route becomes a short link to FreeTunes; comment of `mediaHtml` in `ui/src/repost.ts`.
- [x] [ui] ui-1: `ui/src/main.ts`: `freetunesCard(caption)` in `sharedPost`'s `mediaHtml`; `fillFreetunes` after both writes in `fillReposts`.
- [x] [ui] ui-2: `ui/src/main.ts`: `.repost-card` branch of `bindPostCardListeners` skips `a, .ft-card`; `openProfilePost` returns early on `.ft-card, .ft-artist-card a`, before it closes the profile. after: ui-1
- [x] [ui] ui-3: `ui/src/updates.ts` entry (2026-12-25); `ui/index.html` `#guide-modal`: one sentence in "Linfa and reposts" (a reposted track plays in the quote) and in the FreeTunes line (keeps playing while the feed updates). after: ui-2
- [x] [test] test-1: `ui/tests/caption.test.ts`: bare route with and without `/2`, followed by a full stop, as a Markdown link, in `renderCaption` and `renderChatText`; full `freenet:` links and `#tags` unchanged. after: core-2
- [x] [test] test-2: new `ui/e2e/freetunes-feed.spec.ts` (`offline.ts`, posts through `handlePeerEvent`, `freenet.appContract` replaced by a fake; a chunk is 300 copies of a 417-byte frame `ff fb 90 00` + zeros, which Chromium plays, so no binary fixture). Original and repost both in the feed: play in the repost; it plays on in the same `<audio>` after a time redraw, not in the original; same while loading; a loading card removed for good stays silent; play, track row and Enter do not open the original, a click on the quote's head does; profile → Reposts plays without closing. after: core-1, ui-2
- [x] [test] test-3: `npm test`, `npm run build`, `npm run e2e`; `CHANGELOG.md`, `README.md` (reposts and FreeTunes lines); close the spec and its `ISSUES.md` row. after: test-1, test-2, ui-3
  > note: `npm test` 1828/1828, build ok, `npm run e2e` 88/89. The failure, `popup-focus.spec.ts:410` (newsletter panel, `inert`),
  > is flaky without this change too (4 of 5 runs on HEAD, 3 of 5 here).
  > After Hide author, a quote of that author (text and player) stays until its card is next redrawn: `reconcileItems` keeps an
  > unchanged card, and `fillReposts` checks moderation only when it fills one. Same for the quote's text before this task; not changed here.
  > Not tested: communities, single post and chat players in the browser, a real node, the desktop app.
