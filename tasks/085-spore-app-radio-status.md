# TASK-085: Spore in Apps, and radio online/offline in profile Connections

## Reality check (2026-12-10)
No product decision blocks this.
- Bug confirmed: `recordSporeRadioHeartbeat` is called only by `ui/tests/sporeRadio.test.ts`, and `sporeRadioCard` has `isLive ?? true`. Every card says "LIVE NOW" with no station data. The 2026-11-11 `updates.ts` entry claims otherwise.
- Also in `sporeRadio.ts`: the cache lowercases the room id (the key derivation is case-sensitive) and goes stale at 60 s, not 90 s.
- Not shipped: no Spore entry in `ECOSYSTEM`, no radio card in the profile Connections column.
- Requirement 4 is in `D:/spore/src/components/RadioView.tsx` but **uncommitted** there. Until a Spore release carries it, a live station on the released app reads offline after 90 s.
- The radio contract is **unsigned**: anyone who knows the room id can write station text, `live` or a future `ts`. Treat the station as untrusted text; a `ts` more than 90 s away from now, either side, is offline.
- Requirement 5: the profile header has Hide Author and blocklist, but no Report (Report is per post card). No profile-level Report is added: station text is not a post.

## Context & Goal
Maintainer request, 2026-12-10: list Spore among the apps (link to its GitHub releases) and show a user's Spore
radio in their profile's Connections tab, marked online or offline.
Bug found on the way: `recordSporeRadioHeartbeat` (`ui/src/sporeRadio.ts`) is only called by tests, so the radio
card always says "LIVE NOW".

## Requirements
1. Apps entry "Spore" opening https://github.com/scobru/spore/releases.
2. A `spore:radio:<id>` link in a profile bio shows the radio card in Connections. No contract change, no new profile field.
3. Card status comes from spore's radio contract on the reader's node (`D:/spore/radio-contract/src/lib.rs`;
   key = `BLAKE3(code hash || room id)`, see `D:/spore/src/lib/freenetRadio.ts`, wasm in `D:/spore/src/wasm/`):
   online = `station.live` and `station.ts` newer than 90 s; offline otherwise; "unknown" if it cannot be read.
   Never "LIVE" by default. Same status on the cards in feed, chat and communities.
4. Spore refreshes `station.ts` every 30 s while broadcasting (done in `D:/spore/src/components/RadioView.tsx`).
5. Station text is user content: escaped, masked with the reader's `maskBadWords`; hidden authors show nothing.
   Report / Hide Author already exist on the profile.
6. Docs: `updates.ts`, `#guide-modal`, CHANGELOG, README, CONTEXT.

## Status
🟡 IN_PROGRESS (planned; code starts after TASK-084 phase A core lands: shared working tree)

## Plan
No contract, wire-format, signed-message or `freenet.ts` change, so no `legacy.ts` work and no wasm to copy.

**`ui/src/sporeRadio.ts`** (replaces `recordSporeRadioHeartbeat`, `isSporeRadioLive` and the heartbeat map)
- `RADIO_CODE_HASH = "7af8146c5a92e797d9cfd23e1ffd8f52d3a987a4f44b91201f1d7525ce7ca3c2"` (BLAKE3 of `D:/spore/src/wasm/radio_contract.wasm`). `radioInstance(roomId) = keyOf(RADIO_CODE_HASH, utf8(roomId)).encode()` (`contractKey.ts`), read with `freenet.appContract(instance)`. `shortcut:` pinned hash; a rebuilt radio contract makes cards "unknown" until it is bumped.
- Parse the JSON state `{station?: {station_name, genre, dj_name, now_playing, live, ts}}` with type checks; `ts` is milliseconds.
- Status: `online` = `live === true && Math.abs(now - ts) < 90_000`; `offline` = any other state that was read; `unknown` = not read yet, not found, error or bad JSON. `shortcut:` compares the broadcaster's clock with the reader's.
- `sporeRadioCard(caption)` keeps its signature (feed, chat, communities unchanged), renders from a cache keyed by the exact room id, defaults to "unknown" (reuses `.spore-radio-offline-badge`, no CSS).
- `fillSporeRadio(root, get)`: for each `.spore-radio-card[data-dj-key]`, read each room at most once per 30 s and patch badge, station name and now-playing with `textContent` / static markup.

**`ui/src/caption.ts`**: export `maskText(t)` from the existing `maskBadWords` flag (`escMd` uses it too); the card masks station name, DJ name, now-playing and the markdown label with it, then escapes.

**`ui/src/ecosystem.ts`**: one `ECOSYSTEM` entry: `Spore`, `launcherLabel: "Radio"`, `repo: "https://github.com/scobru/spore/releases"`, no `key`/`web` (the launcher already shows "Desktop / Repo"), `category: "affiliated"`, `group: "media"`, `icon: "radio"`, `author: "by @scobru"`.

**`ui/src/main.ts`**
- `openUserProfile`: append `sporeRadioCard(bio)` to `#uview-channel` after `renderProfileChannelCard`, empty when `isHiddenAuthor(pubkey)`; redraw on the Hide Author button.
- One `setInterval` (5 s, skipped when `document.hidden`) calling `fillSporeRadio(document, (id) => freenet.appContract(id))`. This covers feed, chat, communities and profile; no per-view wiring.

**Moderation (3 layers)**
1. On-device: `maskText` on all station text, respecting `maskBadWords`. No images.
2. Hidden/blocked authors: profile card empty; feed, chat and community cards live inside posts/messages already filtered (curator reports, AI holds).
3. Manual: Hide Author / blocklist on the profile; Report / Hide Author on the post card that carries a link.

**Docs**: `updates.ts`, `#guide-modal`, CHANGELOG, README; `CONTEXT.md` terms added (Spore radio room, Radio status).

**Unverified**: `appContract` does not subscribe. If a real node keeps serving a stale state, add a subscribing read (`net.watchByInstance`) as a follow-up in `freenet.ts`.

## Tasks
- [x] [core] core-1: `sporeRadio.ts` (instance, parse, status, cache, card, `fillSporeRadio`) and `maskText` in `caption.ts`.
- [x] [core] core-2: Spore entry in `ecosystem.ts`.
- [x] [ui] ui-1 (after: core-1): `main.ts` profile card, Hide Author redraw, 5 s refresh.
- [x] [ui] ui-2 (after: ui-1, core-2): `updates.ts` entry and `#guide-modal` section in `index.html` (TASK-084 also edits both).
- [x] [test] test-1 (after: core-1, core-2): rewrite the heartbeat tests in `tests/sporeRadio.test.ts` (default unknown; online; offline when `live: false`, old `ts`, future `ts`; bad JSON / missing / read error = unknown; instance = base58 of `BLAKE3(hash || room id)`, case-sensitive; masking and escaping); Spore entry in `tests/ecosystem.test.ts`.
  > note (builder): `recordSporeRadioHeartbeat` and `isSporeRadioLive` are gone, so `tests/sporeRadio.test.ts` fails to import until rewritten; `tests/ecosystem.test.ts` still asserts `!names.includes("Spore")`, flip it. New exports: `RADIO_CODE_HASH`, `radioInstance`, `parseRadioState`, `radioStatus`, `fillSporeRadio(root, get, clock?)`, `maskText` (caption.ts). The room cache is module-wide: use a distinct room id per test.
  > tester (2026-12-10): done, all pass. `RADIO_CODE_HASH` checked once against `D:/spore/src/wasm/radio_contract.wasm`: it matches.
- [ ] [test] test-2 (after: ui-2, test-1): `npm test`, `npm run build`, CHANGELOG, README; on a node with a Spore broadcast, check online -> offline (stop) -> online and a bio link in Connections; close the spec.
  > tester (2026-12-10): passed: `npm test` 972/972, `npm run build`, CHANGELOG, README. The profile card (empty for a hidden author, redrawn by Hide Author, in `main.ts`) was checked by reading the code only. NOT run: the live-node check; spec stays open.
  > manual, live radio (maintainer): 1) run Spore from source with the uncommitted `RadioView.tsx` heartbeat and start broadcasting; 2) in Radica on a node (`npm run dev` in ui/, or the published build) put `spore:radio:<room id>` in a profile bio; 3) open that profile > Connections: LIVE NOW within about 35 s, with station name and track; 4) stop the broadcast: OFFLINE within about 35 s; 5) start again: LIVE NOW (if it stays OFFLINE, the node is serving a stale state: add the subscribing read named under Unverified); 6) stay on air 3 minutes: still LIVE NOW; 7) Hide Author on that profile: the card disappears. Commit and release the Spore change.
