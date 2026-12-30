# TASK-157: A small box when someone I follow goes live on Spore radio

## Reality check (2026-12-30)
Nothing of this shipped yet; the spec holds. Checked in the code:
- **Bios are there without visiting a profile.** Home starts on Explore; `getExploreTimeline` reads every followed feed (`explorePeerKeys` puts `following` first, uncapped, also with My Circle Only) and `getTimeline` does the same for Following. `peerPosts` / `takeFeed` pass the verified profile to `onPeerProfile`, which fills `peerBios`: at once from the stored feed, else when the network read lands. No extra read needed. (`warmPeers` alone would not do: it stops at 30 people and skips known ones.)
- **A plain GET is enough.** `appContract` does not subscribe. In freenet-core (main, 1.0.2, `client_events.rs` `should_serve_local_copy`) a node with peers answers a GET from its own copy only while that copy receives updates, else it asks the network. Read in the source, not tried with a live Spore station; TASK-085 test-2 has the same check open.
- **`appContract` reads in the foreground queue with the 45 s timeout**, so it needs a background form.
- **`followingKeys` holds Radica public keys only**: fediverse follows live in `fediGlue.ts` (`account.following`). `peerBios` has only Radica personas, so no extra filter.
- **The card is behind the profile's Connections tab**, hidden by default on every width, so the button must open that tab.
- **Phone width**: `#toast-container` spans the screen less 12 px a side, `.toast` is `max-width: 100%`. The text must be able to shrink and wrap, and the row to wrap.

## Context & Goal
Requested by Scobru (2026-12-29, 2026-12-30): "if a person I follow goes online on their radio while I am online on Radica, show me something visible". A small box that slides in and goes away by itself is preferred over a notification.

How Radica can know (checked by the orchestrator on Spore `e359fd3`, 2026-12-30):
- Spore re-publishes its radio contract every 30 s while broadcasting (`RadioView.tsx`), `live: false` on stop. Both pinned hashes in `ui/src/sporeRadio.ts` match Spore's current wasm. Radica already reads this state: `radioInstance`, `parseRadioState`, `radioStatus` (90 s window).
- A Spore room id (`sp-<random>`) is kept per install, and Spore holds no Radica identity: `dj_name` and the lobby are unsigned. The only signed statement "this station is mine" is a `spore:radio:<id>` link in the person's own profile bio, already the documented way to show the card on a profile. `freenet.peerBios` holds the verified bios read this session.
- A link in a post does not say whose station it is (people share others' stations), so posts are not a source.

## Requirements
1. While Radica is open and visible, when a followed person whose bio links a station goes from not on air to on air, show one box: their name, the station name if any, and a button that opens their profile (it has the card with the listen buttons). It leaves by itself after about 10 s, but not while the pointer or keyboard focus is on it. It can be closed.
2. Someone already on air at the first read after opening Radica is announced once too. No repeat while the broadcast goes on; a short drop (under 5 minutes) is not a new broadcast; an unreadable state changes nothing.
3. Two or more followed people sharing one room id: one box at most.
4. Never for me, for people I do not follow, or for hidden/blocked authors. Station text is untrusted: masked (`maskText`), length-capped, set as text, never HTML.
5. Bounded, background reads: at most once a minute per station, at most 20 stations, on the background queue so that a missing station cannot stall pictures or chats. Nothing read while the page is hidden or offline, or in the Messenger app.
6. Reuse the toast container, styles and live region. All visible text through `t()` with entries in it, de, es, fr, pt.
7. No contract, storage key or wire format change.

Not asked, left out: an off switch in Settings, sound, system notifications, an Activity entry.

## Status
🟢 DONE (2026-12-30)

## Plan
**Files**: core `ui/src/{sporeRadio,network,freenet}.ts`; ui `ui/src/{dialogs,main,updates}.ts`, `ui/src/styles/08-social.css`, `ui/index.html`, `ui/src/locales/{it,de,es,fr,pt}/{main,guide}.ts`; test `ui/tests/sporeRadio.test.ts`, `ui/e2e/live-radio.spec.ts`, `CHANGELOG.md`, `docs/FEATURES.md`.

**Data / signed messages**: none. State is in memory, one `Map<room id, last time read online>`; a room in the map is on air.

**Core**
- `network.ts` `getByInstance(instance, fetchCode = false, urgent = true)`: not urgent = `getRawWithKey` on `bgGate` with `OPTIONAL_LOG_TIMEOUT_MS` (10 s). `freenet.ts` `appContract` forwards the third argument. Existing callers unchanged.
- `sporeRadio.ts`: move the "read a room at most every 30 s" block out of `fillSporeRadio` into `readRoom(id, get, clock)`, used by both, so a card on screen and the watch share one read.
- `createLiveRadioWatch()` returns
  `check(rooms: string[], get, active: () => boolean, clock = Date.now): Promise<{ room: string; station: RadioStation }[]>`.
  Rooms are deduplicated, first 20 kept, read **one after another** (missing stations then hold one background slot, not all eight). A call while one is running returns `[]`. `active()` false before or after a read ends the pass without touching the state.
  Per room: online -> report it if not in the map, then store the time; offline -> remove it if last online 5 min ago or more; unknown -> nothing.

**UI**
- `dialogs.ts`: `showToast(message, type, duration, action?: { label: string; run: () => void })`. With `action`: the message in a span (`textContent`), the action button, a `×` button with `aria-label` `t("Close")`; both buttons remove the toast. When the time is up and the toast matches `:hover, :focus-within`, look again 2 s later instead of leaving. Without `action` nothing changes.
- `main.ts`, next to the `fillSporeRadio` interval: every 60 s, if the page is visible, `freenet.isNodeOnline`, signed in and not `isMessengerMode()`: go through `followingKeys` (not me, not `isHiddenAuthor`), `sporeRadioLink(freenet.peerBios.get(pk)?.bio ?? "")?.djKey`, first person wins a room, the room in my own bio left out. Call `check` with `(id) => freenet.appContract(id, false, false)` and the same conditions as `active`. For each result check follow and hidden again, then `showToast(..., "info", 10_000, ...)`; the button opens the profile on **Connections** (add `"connections"` to `openUserProfile`'s `initialTab`).
- Text: `{name} is live on Spore radio` / `{name} is live on Spore radio: {station}`, button `Open profile`; name and station `slice(0, 80)`, station through `maskText`.
- CSS for toasts with an action only: `flex-wrap: wrap`; text `flex: 1 1 160px; min-width: 0; overflow-wrap: anywhere`; buttons do not shrink.

**Moderation**: 1. on device: `maskText` on the station name, no images. 2. curators / WoT: `isHiddenAuthor` covers my list and the lists I follow. 3. manual: Report and Hide Author are where the button leads (the profile); hiding the person stops the box.

**Known limits**: the first check is up to a minute after opening; a broadcast stopped and restarted entirely while the page was hidden is not announced again; several people live at once give one box each, stacked.

## Tasks
- [x] [core] core-1: `network.ts` + `freenet.ts`: background form of `getByInstance` / `appContract` (third argument, 10 s timeout).
- [x] [core] core-2: `sporeRadio.ts`: `readRoom` shared with `fillSporeRadio`, and `createLiveRadioWatch`.
- [x] [ui] ui-1: `dialogs.ts` + `08-social.css`: optional action on `showToast` (button, close, stays while hovered or focused, wraps on a phone).
- [x] [ui] ui-2 (after: core-1, core-2, ui-1): `main.ts`: the 60 s check, the box, `openUserProfile(pk, "connections")`; the 3 new strings in `locales/{it,de,es,fr,pt}/main.ts`.
- [x] [ui] ui-3: `updates.ts` entry; one new `<p>` in the guide's "Spore radio" section (`index.html`) with its key in the 5 `guide.ts` (a new paragraph, so existing keys stay valid). Say that the station link must be in the person's bio.
- [x] [test] test-1 (after: core-2): `tests/sporeRadio.test.ts`, distinct room ids per test (the room cache is module-wide): already online at first read reported once; no repeat; offline under 5 min then online: silent; 5 min or more: reported; unknown changes nothing; duplicate room once; cap of 20; reads one at a time; overlapping call returns `[]`; `active()` false during a read reports nothing and the next pass still reports.
- [x] [test] test-2 (after: ui-2): `e2e/live-radio.spec.ts`, modelled on `freetunes-feed.spec.ts`, with `page.clock.install` / `runFor`, `appContract` and `isNodeOnline` stubbed, a followed person and their `peerBios` entry: box appears once with the station name as text (use one with HTML in it), stays while hovered, leaves by itself, close works, the button opens the profile with the radio card visible; none for a hidden author. At 360 px in German and Italian with an 80-character name: no overflow, both buttons on screen.
- [x] [test] test-3 (after: all): `npm test`, `npm run build`, the new spec and `popup-focus.spec.ts`; CHANGELOG, `docs/FEATURES.md`; close the spec. Live check with a real Spore broadcast (off air when Radica opens, then on air) is manual: record it as not run if it was not.
  > Not run: the live check with a real Spore broadcast (off air when Radica opens, then on air). Stations in the tests are fake `appContract` answers.
