# TASK-178: Living posts, kept alive by watering

## Context & Goal
Scobru (2027-01-01): an author can publish a post that withers after 7 days unless people water it. A like says "I like it", a watering says "this should stay". Scobru approved building it after reading the rules below; anything marked *(proposed)* was suggested in the same thread and not objected to.

Hard limit: **no change to `contract/`, `log-contract/` or their wasm.** A new contract moves every address. If the plan needs one, stop and say so.

## Requirements
1. **Choice at publishing.** The composer gets a "Living post" toggle (off by default) for thoughts, moments and polls, not for events. When on, a note says: it withers in 7 days; only watering gives it more time, likes do not; the author cannot water it; when it withers it disappears from Radica, but copies may remain on Freenet or the fediverse, so it is not for secrets. Normal posts are unchanged and never wither.
2. **Marker.** A living post is a non-event post whose signed `event_date` is exactly its `timestamp` + 7 days (ISO, UTC). The field is already signed, already accepted by the contract and by `isCanonicalPost`, and older clients show nothing for it on a non-event. An edit cannot add or remove it.
3. **Watering** is one signed entry in the log `reactions/<post author>` (as `post_dislike` is): `{type: "post_water", postId}`, in one slot per UTC day for its author (`stateSlotFor`), so the log itself keeps one per day there. The date that counts is the entry's signed `ts`, never one in the body.
4. **One a day in total.** A person waters one post per UTC day. The app enforces it. A reader also enforces it over every `reactions/*` log it holds: of several waterings by one person on one day, only the earliest counts. Not undoable in the app.
5. **Life (a pure fold, reader side).** It starts ending at `timestamp` + 7 days. Waterings in `ts` order: one dated before the post, in the future (`FUTURE_SLACK_MS`), by the post's author, or after the end reached so far does not count. Otherwise `end = max(end, min(end + weight * 1 day, ts + 7 days))`. So the reserve never passes 7 days and a withered post does not come back.
6. **Weight, by the reader's web of trust**: 1 for myself and people I follow (tier 1), 0.5 for tier 2, 0.1 for strangers, and strangers together give one post at most 1 day over its whole life, whatever their number. A stranger counts only with at least Seedling Linfa (`STAGES[1].at`) in what this node holds. Two readers can therefore see the same post more or less alive.
7. **To water**, I need Seedling Linfa myself; below it the button explains how to get there.
8. **Boost.** In the "Recent" order a watered living post rises, and sinks back by itself within 24 hours of its last watering. More different people lift it higher, people I follow count more, strangers do not lift at all. "Top" orders are unchanged.
9. **Withered = gone from Radica** for everyone but its author: feed, profiles, communities, Tube/Moments/Reels, search, tree, reposts of it, a direct link (which says it has withered). The author still finds it in "My posts" marked as withered, so they can delete it for real. Saved posts follow the same rule. Not before the reader has the log: while `reactions/<author>` has not loaded in this session, a post past its 7 days must not flash in or be declared withered for good.
10. **The logs must be there.** Today only the first 5 visible authors' `reactions/` logs are refreshed (`refreshVisibleReactions`): living posts need theirs, with a bound on requests.
11. **Card.** Seven leaves for the days left, "Lives 3 more days" / "Withers in 9 hours" (under 24 h: yellow leaf, dimmed), who watered it, a water button: Water / Watered / Tomorrow. Also in the single post view. The card cache signature (`cardSig`) must include all of it, and an open page must move on as time passes.
12. **Tree.** A living post's bud is a large leaf: green, yellow and drooping under 24 h, with a flower when watered in the last 24 h. The inspector shows the same life line and a Water button. Legend entries for both.
13. Interface text in all languages, Guide, Updates, CHANGELOG, FEATURES, CONTEXT. Moderation is unchanged: Report and Hide author stay on the card.

The approved look, drawn over the real interface: see the mock-up code path given to the agents; not in the repository.

## Known limits, accepted
- `ts` is chosen by the signer, and the contract only refuses dates in the future. Someone with a modified app can date a watering on an earlier day they had not used. It is worth what the reader's trust gives it, still one per day, and never fills more than 7 days.
- One a day across different authors is checked only over the logs the reader holds.
- Older clients show a living post as a normal one, for good.
- A feed read keeps its newest 60 posts (`PEER_POSTS`): an older living post of a very active author is not shown.

## Status
🟢 DONE (2027-01-01)

## Reality check (2027-01-01)
Nothing of this has shipped. **No contract change is needed**: feed v5 takes any `event_date` up to 4,000 bytes on any category, and `reactions/<key>` takes any body. Where this section differs from the Requirements above, this section wins.

**`event_date` on a non-event**
- Radica: every display is guarded by `category === "event"` (`events.ts:146` upcoming and reminders, `main.ts:3707`, `main.ts:4448`/`4455` the card's event details, `communitiesPage.ts:129`). Repost cards and search never read the field. `isCanonicalPost` and its worker copy (`feedlight.ts:33`/`65`) and `feedVerify.ts:204` accept `new Date(x).toISOString()`. Archive and attester copy feeds whole. `main.ts:3227` has it in the card signature already.
- **Wrong in the spec: "older clients show nothing for it".** Liliput does not check the category (`engine/cards.js:115`), and its Radica screen then prints `Event: <date>` (`Radica.kt:519`). One-line fix in the **liliput repository** (`p.category === "event" && p.event_date`), to release before this. Liliput also shows a withered post for good, like an older Radica.
- Publishing: `publishPost` (`freenet.ts:2412`) makes its own timestamp (the proof of work's, or now), so a caller cannot compute the marker. It takes a `living` flag and computes it there. An edit is a `post-edits` entry with a caption only: it cannot touch the marker.

**The log**
- `stateSlotFor` sees only the body, and `LogStore.appendMany` stamps `ts` after it. So the body carries `day` (UTC day number), used **only** to name the slot. The fold takes an entry only when `b.day === floor(e.ts / day)` **and** `e.id === stateSlot("post_water", b.day)`; anything else is ignored. A watering signed across midnight is ignored too and the button comes back: acceptable, the window is under a second.
- This also makes one-a-day inside one log structural. There the contract keeps the **newest** entry of a slot, so a modified app can move today's watering to another post of the same author; "the earliest counts" applies between logs. Still one a day.
- No allow-list of body types exists: `shared/legacyFilter.js`, `legacySnapshot.ts`, archive (`src/main.js:11`), attester (`src/main.js:130`) carry whole logs, `oldChats.ts` only reads `dm/` and `room/`. `compactLog` handles the new slot through `STATE_SUBJECT`.

**Trust**
- `WebOfTrust.trustTier` 1 is me, people I follow **and the curators I trust**; 2 also holds supporters, GhostKeys and Viso humans. Used as it is.
- Guest mode is not empty: the default curator is tier 1 and who they follow tier 2, as for the rest of the guest feed.

**Loading**
- `LogStore.hasLoaded` is per session, is never true offline, and a failed read leaves it false. `onLoaded` does **not** notify listeners when the read changed nothing: a post waiting for its log would stay hidden until some other event. Needs one notify on the first load of a `reactions/` log.
- `mergeTimeline` (`fediFeed.ts:793`) places fediverse cards by `post.timestamp`: an old watered post on top would pull every card above it. It needs the same order key.

**Fediverse**: the Fedlink bridge mirrors posts from the Radica feed. A mirrored living post does not wither there. Said in the Guide (and in the composer note, which speaks of copies).

### Every place a post can show, and what hides a withered one
Shared choke point: `ModerationPolicy.isPostHidden` (`moderationPolicy.ts:159`), which gains the reason `"withered"`. It is asked last for other people's posts and is the only reason that can apply to my own.

| Surface | Where | Through |
|---|---|---|
| Feed: all scopes, communities, saved | `main.ts:3828` | policy |
| Moments grid | `main.ts:4217` | policy |
| Single post, direct link | `main.ts:3567`; `showMyPost` toast `main.ts:8259` | policy, plus its message |
| Repost card | `main.ts:4649`-`4667`, cached HTML `repostSeen` `main.ts:4694` | policy, plus its message |
| Profile, all tabs, their comments and likes | `main.ts:7075`, `7111`, `7115` | policy |
| Communities page and counts | `communitiesRail.ts:258` | policy |
| Articles | `main.ts:8705`; reader by id `main.ts:8714` | policy; **hook** in `getPostById` |
| Search | `globalSearch.ts:73` | policy |
| Rooms shared in posts | `publicRooms.ts:65` | policy |
| Tube, Reels | `knownPosts()` `main.ts:9027` | **hook** |
| Tree, charts | `collectTreePosts` `livingTree.ts:65` | **hook** |
| Category counts, trending tags | `main.ts:2660`, `main.ts:8531` | **hook** |
| Sidebar community activity, Saved count | `communities.ts:262`, `main.ts:2848` | **hook** |
| Notification quotes | `aboutPost` `main.ts:8085` | **hook** (my own posts stay quoted) |
| Terminal `/feed` | `ui/cli/feed.ts:17` | **hook** |

Not changed on purpose: Linfa, milestones and root activity still count a withered post (it happened); the walls (`My posts`, someone's wall) and the Communities page keep plain time order.

## Plan

### Data
- Post: no new field. `event_date = new Date(timestamp + 7 days).toISOString()`. `isLivingPost(p)`: category not `event`, `event_date` a 24-character `...Z` string and `Date.parse(event_date) === timestamp + LIFE_MS` (never `toISOString` on a received timestamp: it throws on absurd ones).
- Log `reactions/<post author>`: `{type: "post_water", postId, day}` through `logAppend`; `STATE_SUBJECT.post_water = (b) => b.day`.
- Old records: unchanged and still readable. Posts without the marker are normal posts for ever; older clients ignore `post_water`.

### `ui/src/livingPosts.ts` (new, pure: no DOM, no texts)
- Constants, `isLivingPost`, `livingUntil(ts)`.
- `countWaterings(logs, now)`: drops future ones (`isFuture` slack), then one per (person, UTC day) over all logs, the earliest `ts` (ties: log owner, then post id), then groups by `<author>:<postId>`. Dedupe comes before every other check.
- `lifeOf(post, waterings, weight)`: the fold of requirement 5. The stranger budget is 1 day per post and is spent by every stranger counted, also when the reserve is full (10 strangers at most). Integer milliseconds, no fractions of a day.
- `orderKey(post, life, now)`, requirement 8. For each counted watering *i* by someone not a stranger and not the author, `W_i` = sum of the weights (1 or 0.5) of the different such people who watered in the 24 h up to `ts_i`, and `x_i = (now - ts_i) / 24 h`:

  `key = timestamp + max over i of max(0, ts_i - 3 h / W_i - timestamp) * max(0, 1 - x_i²)`

  One friend: as if published 3 h before the watering; two: 1.5 h; one friend of a friend: 6 h. It only falls between waterings, slowly at first (6% of the lift lost after 6 h, 25% after 12 h), and is exactly `timestamp` 24 h after the last one. A new watering never lowers it (hence the max). Strangers add nothing.
- `createLivingPosts(deps)`: the one holder of caches. Deps: held reaction logs and their version, `hasLoaded`, trust function, hidden authors, held posts, me, clock. Gives:
  - `life(post)`: null for a normal post, else `{state: "alive" | "withered" | "checking", end, left, waterers, wateredAt, mine}`. Past its end with the author's log not loaded this session: `checking`, hidden in lists like `withered` but never called withered.
  - `isGone(post)`: `life` not null and not `alive`. The single predicate for every row of the table.
  - `wateredToday()`, `orderKey(post)`, `logsToRefresh()`.
- Waterings by authors the reader hid or blocked neither count nor show.

**Cost.** A normal post costs one string check. A living one costs a map lookup: lives are kept in a `Map` and do not depend on `now` (only the comparison with `end` does). All of it is rebuilt when a `reactions/` log changes, when the web-of-trust object or me changes, and at most once a minute for what else moves (new posts, hidden list, a future entry that became due). A rebuild re-reads only changed logs (`logs.memo`), then is O(waterings log waterings).

**Strangers' Linfa.** Never `linfaOf` over all posts per stranger. One pass over the held posts builds person -> posts they appear in (author, commenter, liker, reposted); `linfaOf` then runs on that short list and gives the same total. Someone with no act costs a failed lookup, results are kept per person for the minute, nothing is computed without a stranger's watering, and it stops once the post's stranger budget is spent.

### Loading
`refreshVisibleReactions` keeps its first 5 authors and adds `logsToRefresh()`: authors of held living posts whose log has not loaded, at most **10 per pass**, least recently asked first, then closer in trust, then newest post. So a log that never answers cannot block the others. Loaded ones are re-asked under the existing 60 s / 10 min rule of `shouldFetch` (at most 50 authors). Opening a single post, a repost card or a profile with a living post asks for that one log at once and waits for it before saying "withered". Offline: a post still alive by what is stored shows; one past its end says it cannot be checked now.

### The feed must not jump
Each lift is taken when the feed is switched or the page is at the top (`scrollY <= 10`, as `findFeedScrollAnchor`); while reading further down, redraws reuse the last lifts. Otherwise watering a post deep in the feed would move it up and the scroll anchor would follow it. Applies to Recent in Explore, Following and an open community. Moments, Saved and the walls: no lift.

### Time passing
One 60 s timer, only while the page is visible and a held post is living: `scheduleRenderTimeline()` (it already waits for touch and scroll), which also redraws the single post view, and `refreshTreePageIfOpen()`. The card signature holds the life text, leaves, waterers, button state and "risen" mark, plus, for a repost, whether the shared post is gone.

### My own
A withered post of mine shows only in My posts and in its direct link, marked **Withered**, with Delete. Elsewhere it is gone for me too.

### Watering
`freenet.waterPost(author, postId)` refuses my own post, a second one today, and a call while one is under way. The page first checks identity (`requireIdentity`) and my Linfa, read as `showLinfa` does (Explore plus my own feed) so that it is the number on my profile. The day is UTC: the "Tomorrow" tooltip says when it starts in local time.

### Moderation
1. Local: nothing new is uploaded or written. The composer's image scan, text check and bad-word mask are unchanged; waterers' names go through `getAuthorDisplayName` and escaping as in the "liked by" line.
2. Lists and AI holds: existing reasons come first, so a blocked or reported post never turns into "withered". Hidden and blocked waterers are left out.
3. Report and Hide author stay on the card. The tree inspector keeps Open Post, which leads to them.

### Files
- `[core]`: `ui/src/livingPosts.ts` (new), `logfold.ts`, `freenet.ts`, `moderationPolicy.ts`, `fediFeed.ts`, `ui/cli/feed.ts`, `ui/cli/chat.ts`.
- `[ui]`: `ui/src/livingCard.ts` (new: HTML of strip, button, note, tree leaf; all texts), `main.ts`, `postActions.ts`, `livingTree.ts`, `treeGraph.ts`, `treePage.ts`, `communities.ts`, `ui/index.html`, `ui/src/styles/`, `ui/src/locales/*`, `updates.ts`.
- `[test]`: `ui/tests/`, `CHANGELOG.md`, `docs/`.

### Texts
English source strings through `t`/`tn`, and entries in all 5 catalogues (`de es fr it pt`; English is the source: 6 languages). Plurals are `"one|many"` keys, and `fr`/`pt` "one" keeps `{n}` when English does. Leaves: days left rounded up. Text: 48 h or more, days rounded ("Lives 3 more days"); 24 to 48 h, "Lives 1 more day and {n} hours"; under 24 h, "Withers in {n} hours"; under 1 h, "Withers in less than an hour". Leaves are `aria-hidden`, the text carries the meaning; yellow is never the only sign.

## Tasks
- [x] [core] core-1: `logfold.ts` `post_water` slot and `foldWaterings` (slot and day must agree with `e.ts`); `livingPosts.ts` pure part: `isLivingPost`, `livingUntil`, `countWaterings`, `lifeOf`, `orderKey`.
- [x] [core] core-2: `createLivingPosts(deps)` with caches, person -> posts index for strangers' Linfa, `checking`, `isGone`, `wateredToday`, `logsToRefresh`. (after: core-1)
- [x] [core] core-3: `freenet.ts`: `publishPost` last parameter `living`; `waterPost`; held `reactions/` logs (names from one storage scan, then from log events) with a version counter; notify once on the first load of a `reactions/` log. (after: core-1)
- [x] [core] core-4: `moderationPolicy.ts` optional `isWithered` and reason `"withered"` (last, also for my own posts); `fediFeed.ts` `mergeTimeline` optional order key. (after: core-1)
- [x] [core] core-5: terminal `/feed`: same predicate with a `WebOfTrust` built there, loading the living authors' logs within the same bound; my own withered posts only in `/feed me`. (after: core-2, core-3)
  > note (builder, 2027-01-01), where the code differs from the plan:
  > - `livingUntil(timestamp)` returns the ISO marker itself, for `publishPost` and the optimistic post alike.
  > - `lifeOf(post, waterings, trust, grown)` takes the tier and the strangers' Linfa check apart, so Linfa is not asked once the strangers' day is spent. Strangers past that point are not listed as waterers either.
  > - `waterPost` resolves to false when it refuses (own post, already watered today, one under way), with no text; it throws only when it cannot sign.
  > - Held logs are listed from storage at each rebuild, not kept from one scan plus events: another tab's new logs are then seen too.
  > - `logStore.ts` changed as well: `onLoaded(name, first)`.
  > - `logsToRefresh` does not ask again for a log that has not loaded within 60 s: `LogStore` retries a failed read after 5 s, and a log nobody wrote would hold the background queue.
  > - Open: a `reactions/` log nobody ever wrote can time out instead of answering "not found" (`network.ts` `getText`). Its post then stays `checking` (hidden, never called withered) for the session.
  > - Terminal: supporters, GhostKeys and Viso humans I do not follow weigh as strangers; their proofs are not checked there.
  > - `ui/tests/livingPosts.test.ts` holds the builder's self-check, for test-1 to extend.
- [x] [ui] ui-1: `livingCard.ts` and CSS: strip with 7 leaves, dry and risen states, water button (Water / Watered / Tomorrow), composer note, withered mark; light and dark themes, phone width.
- [x] [ui] ui-2: composer toggle and note in `index.html` and `main.ts`: hidden and off on the Event tab, off again after publishing, marker also on the optimistic post (its `now` is the proof's timestamp). (after: core-3, ui-1)
- [x] [ui] ui-3: `main.ts`: create the holder, pass `isWithered` in **both** `buildModerationPolicy` calls (`718`, `3148`), My posts and own single post exception, every **hook** row of the table, messages for withered and checking (single post, repost card without the cached flash, direct link), loading. (after: core-2, core-3, core-4)
- [x] [ui] ui-4: card: strip, waterers, button and its action (`postActions.ts`; Linfa explanation, guest, in-flight, failure undone), card signature, single post view, lifted order with the no-jump rule, 60 s timer. (after: ui-1, ui-3)
- [x] [ui] ui-5: tree: withered posts out of `getPosts` but still in `getPeers` (Linfa), leaf, flower and droop in `treeGraph.ts` (inside the `data-sim` node so the physics moves them), inspector life line and Water, two legend entries. (after: ui-1, ui-3)
- [x] [ui] ui-6: Guide section, `updates.ts` entry, the 5 catalogues. (after: ui-2, ui-4, ui-5)
  > note (ui, 2027-01-01), where the code differs from the plan:
  > - Styles are in `ui/src/styles/18-living.css`: `19-fediverse.css` must stay the last one.
  > - "Tomorrow" and "Watered" use `aria-disabled`, not `disabled`: pressing them says when the next watering is, on phones too.
  > - My Linfa is read with `linfaTotalOf` (copied as it is from PR 637): it reads my feed from the network first, so without a node watering says that it could not be read.
  > - "Back on top" shows only when the post rose by an hour or more.
  > - The strip is hidden while the Web of Trust cover hides the post, like its buttons.
  > - Open: a curated board keeps the short text of a post it holds, also after the post has withered (`CuratedBoard` items carry no date, so they cannot tell).
  > - Done early: `ui/tests/livingCard.test.ts` (texts, leaves, button) and the key counts in `i18nBuild.test.ts`.
- [x] [test] test-1: `ui/tests/livingPosts.test.ts`: marker (event, edit, absurd timestamp); slot and day mismatch ignored; one a day across logs; order of arrival does not matter; before the post, future, own, late; cap at 7 days; no return; 10 and 1,000 strangers give 1 day; stranger without Linfa; indexed Linfa equals `linfaOf`; hidden waterer; order key falls to `timestamp` at 24 h and never drops on a new watering; `checking` before the log loads, offline, then alive or withered; refresh bound and rotation. (after: core-5)
- [x] [test] test-2: extend `logfold`, `moderationPolicy` (order of reasons, own post), `fediFeed` (card order with a risen post), `cliFeed`, `treeGraph`, `cardSig` and i18n tests; a flood case (5,000 stranger waterings, 500 posts) with a counter on Linfa runs, not on time. (after: ui-6)
- [x] [test] test-3: `npm test`, `npm run build`, no diff under `contract/`, `log-contract/` or wasm; by hand in two browsers: publish, water, rise, sink, wither (shifted clock), direct link, phone width, dark theme; then `CHANGELOG.md`, `docs/FEATURES.md`, close the spec and `ISSUES.md`. (after: test-2)
  > note (tester, 2027-01-01): all checks pass (2171 unit tests, build, 142 browser tests, two identities on a local Freenet 0.2.177 node), the docs are written. The two failures found in core-2 and core-3 were fixed afterwards, with tests.

Outside this repository: the Liliput one-line fix above, released first.
