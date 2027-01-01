# TASK-172: Online dot on direct messages

**Status:** 🟢 DONE · **Priority:** Medium · Requested by Scobru, 2026-12-31

## Reality check (2026-12-31)
Nothing of this exists yet (`updates.ts`, `git log`, grep `presence`). All requirements can be met without a contract change:
- **Signing with another key**: no precedent for a log entry. `LogStore.append` signs as the identity, stores the entry,
  queues it when unsent, and `take` pushes it again later: all three are wrong for a beat. So a beat does not go through
  `LogStore`: `presence.ts` signs `logMsg2Of(...)` itself and hands it to `net.push("log:presence/<K>", ...)`. The log
  contract takes it as is: the owner of `<name>/<key>` needs no proof of work, and one id keeps one entry.
- **Reading**: `net.get` already subscribes and changes arrive through `onChange`. `LogStore.verified(name, entries)`
  checks entries without storing them (used by `peekRoomLog`). A missing contract cannot be subscribed to (TASK-115), so
  it is asked again at most once a minute until it exists.
- **Legacy probing** happens inside `net.get` and `net.push` (`fromLegacy`), and each probed id is also added to a durable
  list. An empty `legacyFor` alone would still grow that list: `fromLegacy` must return early as well.
- **Old clients**: an inbox entry of unknown type falls through every branch of `applyLog`: no message, preview, unread
  or notification (same as `call_signal` before TASK-084).
- **"They follow me"**: `followingOf(peer)` returns `[]` both for "follows nobody" and "feed not read this session", and
  feeds are paused while the chat is on screen, always so in the Messenger app. A three-way answer and a forced read are
  needed. After one read the feed is subscribed, so a later unfollow arrives by itself.
- **Deliberate reading of requirement 1**: the switch is per device *and per persona*, so turning it on for one persona
  never exposes another one used on the same device.
- **Limit of requirement 4**: the beat carries nothing about the persona, but the same node sends both, and `presence_key`
  entries are visibly by the persona. An observer of node traffic could correlate them. The docs must say so, and must
  not say "anonymous" without that. The key is therefore kept and given once: giving it at each start would itself
  publish when I come online.
- **Known cost of "never to the wrong person"**: no key is given and no beat sent until my own `blocklist/<me>` was read.
  A person who never blocked anyone has no such log. "Missing contract" counts as read, but a node that only times out
  does not, and then the dot stays off until a later try answers. Kept strict on purpose; the e2e covers a persona
  without a blocklist.

## Context & Goal
Scobru wants to see at a glance who is online now. A mockup with a separate "Dal vivo" (live-only) chat was considered
and dropped: only the dot, optional, on normal direct messages.

## Requirements
1. **Off by default**, per device. One switch, "Show when I'm online", as a checkable item in the Messenger inbox `⋮`
   menu (`role="menuitemcheckbox"`, `aria-checked`), with a short explanation. Reciprocal: while it is off I send nothing
   and see no dots.
2. While on, a green dot on the avatar of a **plain DM** row in the inbox, and on the avatar in that DM's header (with
   accessible text "Online"). Not on Secret Chats, groups, channels or Notes. No strip, no counters, no "last seen"
   time, no change to how messages are delivered.
3. Only people who **follow each other**, have a DM conversation and do not block each other exchange presence.
4. **Nobody else can read it.** Log entries carry a clear author and `ts`, so sealing a body is not enough: a public
   entry signed by my persona and refreshed each minute would show anyone when I am online. Therefore:
   - each device makes a random Ed25519 **presence key**, not linked to the persona;
   - it is given once to each eligible peer, sealed like a direct message, as a state-slot entry (`presence_key`) in
     `inbox/<peer>`. It is not a chat message: no bubble, preview, unread or notification, also on older clients;
   - the heartbeat is a single state-slot entry in the owned log `presence/<presence public key>`, signed by the
     presence key. Nothing in it (body, id, cert) names the persona. One write per beat however many peers there are;
   - when someone stops being eligible (unfollow, block, removed chat) the key is replaced and the new one is given to
     the remaining peers. A peer that is no longer eligible on the reader's side is not shown or read either.
5. Beat about every 60 s while the app is open and connected, and not after 5 minutes hidden. Online means a beat
   less than 150 s old, and not dated in the future beyond a small skew. Turning the switch off sends a last "offline"
   beat (best effort on close; expiry covers the rest).
6. No change to any contract wasm. Heartbeats must not pile up in local storage or in the unsent queue, must not be
   replayed after reconnecting, and presence logs must not be probed in legacy contract generations.
7. Usual rules: all interface languages, `updates.ts`, guide, `CHANGELOG.md`, `docs/FEATURES.md`, `CONTEXT.md`, unit
   tests, an e2e check of the switch and the dot. State the known limits honestly in the docs: 1 to 2 minutes of delay,
   the inbox entry shows *that* one persona gave another a sealed item (as `dm_ref` already does), a node operator
   can see an anonymous key beating, and a peer who was given the key can pass it on.

## Plan
Reuse: `sealDirect` and the opening code of `deliverCallSignals`, `STATE_SUBJECT` slots, `LogStore.verified`,
`shouldFetch` (`refresh.ts`), the `perDevice` storage rule of `radica_secret_device_`, `logs.memo`. One new module.

### Data
- **Stored record** `radica_presence_<me>`: `{ on, seed, slot, given }`. `seed`: 32 random bytes hex (the presence key).
  `slot`: 16 random hex, stable for this device. `given`: peer -> `false` (maybe sent) or `true` (reached the network).
  Rule `{ prefix: "radica_presence_", sensitive, durable, perDevice }`, and blocked in `stateBackup.ts` (never in a file).
- **Key entry** in `inbox/<peer>`, signed by the persona: `{ type: "presence_key", slot, ...sealDirect(identity, peer,
  JSON.stringify({ key }), 4) }`, `key` = presence public key hex. `STATE_SUBJECT.presence_key = (b) => b.slot`: my devices do
  not overwrite each other, and a rotation replaces that device's old entry.
- **Beat** in `presence/<K>`: `{ author: K, id: stateSlot("presence", ""), ts, body: {"type":"presence","on":true}, sig, v: 2,
  nonce: 0 }`, no `cert`. `STATE_SUBJECT.presence = () => ""`. `on: false` is the offline beat.
- Old records: both types are new, so nothing to convert. `compactLog` carries `presence_key` slots to later generations.
  `legacyFor("log:presence/...")` is `[]`: beats are never carried.

### Who is eligible (`standing(peer)`: "yes" / "no" / "unknown")
- **no** (positively known): I blocked or hid them (`isBlocked`, `moderationPolicy().isAuthorHidden`),
  `isChatPeerRemoved`, I do not follow them, their feed was read this session and does not follow me, or
  `blockedBy(peer)` has me.
- **unknown**: not in `getChatPeers` (absence is not removal: the list may still be loading), or their feed not read yet.
- **yes**: everything else. Notes (`peer === me`) never.
- Their feed: `feeds.refresh(peer, true)` while unknown, at most once a minute each. Their `blocklist/<peer>`: read once
  per session; unread does not hold anything back (most people have none).
- **Settled gate**: before any rotation, key or beat, `secretReady` is done and `inbox/<me>`, `blocklist/<me>` and my own
  feed were read from the network this session. So what *I* decided is always applied before the first beat; what *they*
  decided is applied as soon as it is known.

### The tick (every 10 s while on; also right after switching on, on becoming visible and when my inbox changes; never two at once)
1. Drop expired dots. Stop here when not connected or not settled, or after 5 minutes hidden.
2. A peer in `given` is "no" -> new `seed`, empty `given`, saved **before** anything is sent.
3. Last beat 60 s ago or more -> push one. A failed push is forgotten; no second beat while one is in flight.
4. Beat reached the network -> for each "yes" peer not `true` in `given` (retry at most once a minute): save `false`, send the
   key, save `true` from `onPushed`. `false` counts as given for step 2, so a crash in between cannot hide a leak.
   Save `true` only if the stored seed is still the one sent (two windows can share the store).
5. For each "yes" peer: the newest `PRESENCE_KEYS_PER_PEER = 3` slots by entry `ts`, opened and cached by signature; read
   `presence/<K>` when `shouldFetch` says so. "no" and "unknown" peers are neither read nor shown.
- `MAX_PRESENCE_PEERS = 30` peers (as `warmPeers`), `shortcut:` comment. At most 90 small subscriptions.
- Online: newest entry with `author === K` and `on`, `now - ts < 150_000`, `ts <= now + 60_000`; any device is enough.
- Off: save `on: false`, offline beat, forget all dots. `pagehide`: offline beat, best effort. Persona change: memory cleared.
- Signing uses the synchronous `ed25519` of `@noble/curves`, so the beat on close has a chance to leave.
- Presence keys, own or theirs, never go to the console: the debug report copies it.

### Interface between [core] and [ui] (public methods of `freenet`, exactly these)
```ts
presenceOn(): boolean;                                // this persona on this device; false when signed out
setPresenceOn(on: boolean): Promise<void>;            // resolves once saved, does not wait for the network
isPeerOnline(peer: string): boolean;                  // sync and cheap; false when off, not eligible or unknown
onPresenceChange(cb: () => void): () => void;         // the switch or the set of online peers changed; returns unsubscribe
```
[ui] calls nothing else and needs no timer. `onPresenceChange` does not run the heavy `onSyncUpdate` pass.

### Files
- [core] `ui/src/presence.ts` (new), `freenet.ts`, `logfold.ts`, `feedStore.ts`, `logStore.ts`, `network.ts`, `legacy.ts`,
  `storageKeys.ts`, `stateBackup.ts`
- [ui] `ui/src/messengerShell.ts`, `messengerChat.ts`, `messengerInbox.ts`, `messengerChat.css`, `chatGlue.ts`, `updates.ts`,
  `ui/index.html`, `ui/src/locales/{de,es,fr,it,pt}/{messenger,guide}.ts`
- [test] `ui/tests/`, `ui/e2e/`, `ui/testnet/e2e/`, `ui/scripts/ci-e2e-lib.mjs`, `CHANGELOG.md`, `docs/FEATURES.md`

### Moderation
1. On-device analysis: not applicable, no user content is made or shown (a boolean and a time).
2. Hidden and blocked authors, trusted curators included: `standing` "no", so no key, no read, no dot.
3. Report / Hide: the existing actions of the DM apply; hiding or blocking also replaces the key.

### Not built
Last seen, "appear offline to X", a strip or counter, dots outside plain DMs, the terminal chat.

## Tasks
- [x] [core] core-1: `logfold.ts`: `STATE_SUBJECT` `presence_key` and `presence`, plus `foldPresenceKeys(entries, me)`: author -> newest 3 slots by `ts`, own entries skipped. `legacy.ts`: `legacyFor` gives `[]` for `log:presence/`. `network.ts`: `fromLegacy` returns null at once when `legacyFor(id)` is empty (no mark written), and `timeoutFor` gives `log:presence/` the 10 s timeout. `storageKeys.ts` rule; `stateBackup.ts` `BLOCKED`.
  > fixed: networkSubscribe.test.ts: `subscribeOnce` (`network.ts`) prints a refused Subscribe with `console.debug` past the `onErr` filter, naming the presence log when it is the session's first: `Subscribe not confirmed (...): Error: client error: subscribe failed for <presence log id>`.
- [x] [core] core-2: `feedStore.ts`: `followingKnown(owner): string[] | undefined` (undefined = not read this session; `followingOf` unchanged) and `hasRead(owner)`, set when `refresh` got and stored an answer. `logStore.ts` `applyChange`: mark the log loaded after `take`, as `refresh` does, so "loaded" never precedes the applied entries.
- [x] [core] core-3 (after: core-1): `ui/src/presence.ts`: `createPresence(deps)` with the record, tick, rotation, beat, read and expiry rules above. Everything injected (store, clock, hidden, connected, `settled`, `peers`, `standing`, `sendKey`, `keysOf`, `push`, `read`, `verified`), no DOM or `freenet` import, so it is tested without a node.
  > fixed: presence.test.ts "a second window does not sign with the key another window replaced": `goodbye()` signs with this window's `seed` but asks `compromised()` about the stored record, already replaced by the other window, so closing sends an offline beat with the old key to the person who is out. Only where windows share the store.
- [x] [core] core-4 (after: core-2, core-3): `freenet.ts` wiring: the four public methods; `openDirect(identity, e, b)` taken out of `deliverCallSignals` and used by both; `standing` and `settled`; key sent with `logAppend(..., { onPushed })`; `log:presence/` changes routed to the module **before** `logChanged` (no change = reconnect: read again if still followed, else ignore; never `logs.refresh`); timer (`unref`), `visibilitychange`, `pagehide`, `setIdentity`.
- [x] [ui] ui-1: `messengerShell.ts`, `messengerChat.ts`: "Show when I'm online" in `#rm-inbox-menu` (`id="rm-btn-presence"`, `role="menuitemcheckbox"`, `aria-checked`, visible check mark) with one line under it: only people who follow each other and have a chat see it, and you see theirs only while it is on. Click -> `setPresenceOn(!presenceOn())`.
- [x] [ui] ui-2: green dot (`.rm-online-dot`, `role="img"`, `aria-label="Online"`) top right of the avatar, clear of the lock badge: inbox rows with `type === "dm"` and not Notes (`messengerInbox.ts`), and the plain DM header, not Secret, Notes or blocked (`messengerChat.ts`, `messengerChat.css`). `messengerChat.refreshPresence()` updates switch, header dot and `refreshInbox(true)`; `chatGlue.ts` calls it from `freenet.onPresenceChange`.
- [x] [ui] ui-3: strings in the 5 locales, `updates.ts` entry, a short guide `<details>` (translated) with the limits: off by default, reciprocal, 1 to 2 minutes of delay, it can take a few minutes the first time, what others can see (see Reality check). Do not write "anonymous" or "nobody can tell" without the limit.
- [x] [test] test-1 (after: core-4): `ui/tests/presence.test.ts`: off sends and reads nothing; nothing before settled; unknown never rotates and never gets a key; each "no" reason rotates before the next beat and leaves that peer out; `false` in `given` counts; two devices give two slots and either one shows online, the 4th key is ignored; limits at 150 s and +60 s; entry by another author ignored; failed beat not resent; 5 minutes hidden; offline beat; the beat (body, id, cert) does not contain the persona key.
- [x] [test] test-2 (after: core-4): existing suites: `legacy`, `networkSubscribe` or `legacyCarry` (no probe, no mark), `logStore` (loaded after take), `feedStore`, `logfold` (slots, `compactLog`), `stateBackup` and `platformBridge` (key registry), and with real clients as in `calls.test.ts`: `presence_key` is sealed, leaves no chat, notification or unread, and no `freenet_log_presence/` key is ever stored.
- [x] [test] test-3 (after: ui-2): Playwright in `ui/e2e/`: switch off by default, `aria-checked`, survives reload, dot on DM row and header only (stub `freenet.isPeerOnline`). Testnet `ui/testnet/e2e/presence.mjs` and its step in `ci-e2e-lib.mjs`: A and B follow each other and have a DM, both switch on, dots appear; B switches off, its dot leaves A; B on again and A unfollows, A's dot leaves B within 150 s. Neither persona has a blocklist.
- [x] [test] test-4 (after: all): `i18nBuild.test.ts` key counts, `npm test`, `npm run build`, `CHANGELOG.md`, `docs/FEATURES.md` with the limits, `CONTEXT.md` still true, close the spec.
  > ui: counts are now 3417 app and 295 guide keys (in this branch).
  > test: counts confirmed in all 5 languages, build passes. core-1 and core-3 fixed, `CHANGELOG.md` and `docs/FEATURES.md` written.
