# TASK-088: Calls stay on "Calling…": signals reach the other side late or never

## Reality check (2026-12-10)
Nothing of this has shipped (`updates.ts`, `git log`: last call work is TASK-087, v1.3.0). No product decision needed.

**Cause 0, found here, confirmed, and the main one: `LogStore.take` drops a newer entry under a key it already holds.**
`ui/src/logStore.ts` `take` returns early when `missing` is empty and the *number* of keys is unchanged; it never compares
content. The log contract keeps the newest entry per key (`log-contract/src/lib.rs` `merge_at`), and `call_signal` is a
state slot (`logfold.ts` `STATE_SUBJECT.call_signal`: one key per author and peer). So from the second call between two
people, every invite, accept, decline and hangup replaces an entry this device already holds: the node has it, `take`
throws it away, `onChanged` never fires, `deliverCallSignals` never runs. Same for a notification (`applyChange` delta or
state) and for a forced GET. Only a page reload clears it: `freenet_log_*` is memory-only (`storage.ts`
`syncNativeBridge` skips it), so a reloaded page reads the whole inbox as new.
- Matches the report: the phone rings only after a re-entry that reloads the page (and only within 60 s, before the
  caller's hangup replaces the invite); its accept replaces Bob's previous entry in `inbox/<caller>` and is dropped the
  same way, so the desktop stays on "Calling…".
- Not call-only: every state slot replaced on the network was lost until a reload or until a new key arrived in the
  same read (`dm_ref`, `chat_read` from my other devices, `mail_item`, `handle_attest`, ...).
- Failing test (scratch, LogStore with `verify: async () => true`): `save("inbox/B", [A:call_signal:abc ts 100])`, then
  `take("inbox/B", { "A:call_signal:abc": ts 200 })` -> stored ts stays 100 (expected 200), `onChanged` not called.
  Same result through `applyChange("inbox/B", { delta: ... })`.
- Steps: desktop A and Android B, calls on, each has written to the other. A calls B once, any outcome. A calls B
  again: B does not ring. Reload B within 60 s: it rings. Accept: A stays on "Calling…".

**Cause 1 (no polling): confirmed, secondary.** `inbox/<me>` is read on connect (`freenet.ts` 639) and on reconnect
(`network.ts` `resubscribe`); the unforced `refreshLog` calls (`getChatPeers`, ...) are skipped by `shouldFetch` for 10
minutes while subscribed (`LIVE_RECHECK_MS`). Between those, only the node's notification delivers a signal.
- Will polling help? Partly. The node answers a GET of a contract it holds from its own copy (`network.ts` 184-196 relies
  on it), and a notification is that same copy's change forwarded on the socket. So a forced GET returns what a lost
  notification carried when the node applied the update but the socket lost it (half-open socket, Android WebView frozen
  in background, the gap between `drop` and `resubscribe`). It returns nothing newer when the node itself never got it
  (its network subscription broken, the update still travelling). And without the cause-0 fix, the newer state it
  returns is dropped by `take` anyway. Not checked against freenet-core source (not on this machine).
- Not reproduced as a test: it needs a real socket. Cause 0 alone explains the report; the first call between a pair
  (new key) can still miss a lost notification, which polling covers.

**Cause 2 (ring time eaten before the invite leaves): confirmed.** `calls.ts` `open` arms `RING_TIMEOUT_MS` at window
open; `onWindowEvent("offer")` re-arms only for libp2p. Before the invite is written: `getUserMedia`, ICE gathering (up to
4 s, `callMedia.ts`), sealing, PoW, and `network.push`'s blocking `get` of a peer inbox this node never fetched (up to 45 s).
- Failing test (scratch, mock timers): `start`, tick 4 s, `offer`, `send` held 20 s then resolved, tick
  `RING_TIMEOUT_MS - 1` -> host ops `["open", "end"]`, expected `["open"]`.
- The callee has the same cold `get` before its accept leaves (`inbox/<caller>`), while its connect timer runs.

**Cause 3 (no TURN): out of scope.** The guide already says so (`index.html` 1761: "There is no relay (TURN) server, so
some networks cannot connect").

**Other checks, nothing found that blocks a connect:**
- Offer/answer: `callWindow.ts` / `callMedia.ts` gather whole SDPs (no trickle); `answer` reaches the window on desktop
  (`call.rs` `from_page`) and Android (`CallRelay.fromPage` -> `TO_WINDOW`); `accept` checks transport and `invited`.
- Transport: a desktop set to `libp2p` gets `unsupported` from Android; that decline was itself lost to cause 0.
- Android relay: `CallRelay` checks `v`, size and call id; `dispatchNativeVoiceEvent` posts from the top window, which
  `readCallEvent` accepts as `win.parent`.
- Risk, not fixed here: `sendCallSignal` seals `accept` / `decline` with `mineFirst`, so when the body is over 64 KB the
  copies trimmed first are the **caller's** device keys. A caller whose reading key is not its profile's `enc_pub` (Viso,
  several devices) cannot read the accept. Only with 3+ device copies; local-seed users have no copies. One-token fix if
  it shows: seal call signals peer-first (`sealDirect(identity, peer, json, 4)`).
- Risk, not checked: Android WebView may put mDNS (`.local`) host candidates in its SDP; same-LAN calls then rely on the
  desktop resolving them, or on the STUN candidate.

## Context & Goal
Maintainer report, 2026-12-10, v1.3.0, desktop (Windows) <-> Android, webview backend, both with calls on:
- The caller stays on "Calling…"; the callee's phone does not ring.
- On Android, leaving and re-entering the app sometimes makes the call ring. Accept, but it never connects, and the
  desktop stays on "Calling…".
Goal: an invite rings within a few seconds while the callee has Radica open, and an accept reaches the caller.

## Suspected causes (orchestrator, from reading the code; to confirm)
1. **No polling.** `call_signal` entries in `inbox/<me>` are delivered only when the node pushes a change
   (`logChanged` -> `applyLog` -> `deliverCallSignals`). Nothing re-reads the inbox while a call waits. Re-entering
   the Android app reconnects and re-fetches it, which matches the report. The same holds for the caller waiting
   for `accept`.
2. **Ring time eaten before the invite leaves.** The caller's 60 s `RING_TIMEOUT_MS` is armed on `open`, but the
   invite leaves only after ICE gathering (up to 4 s), sealing, PoW and, for a peer whose inbox this node never
   fetched, a full `get` of that inbox in `network.push` before the update.
3. **No TURN.** With STUN only, a phone on mobile data (CGNAT) may never connect, even once signals arrive.
   Out of scope here; say it in the guide if not already.

## Requirements
1. While a call is not yet connected (caller waiting for an answer, callee after Accept), re-read `inbox/<me>`
   every few seconds. While calls are on and the page is visible, re-read it often enough to ring within ~10-15 s.
   Cost bounded: no polling with calls off, page hidden or no identity.
2. The caller's ring timeout counts from when the invite was written, not from window open.
3. Start fetching the peer's inbox when the call starts, so the invite's push does not wait for it later.
4. Tests for the new timing and polling logic (fake clock). `npm test`, `npm run build`.
5. Docs: CHANGELOG, `updates.ts` (fix entry). No contract change.

## Status
🟢 DONE (2026-12-10). The two-device run (task `manual` below) is the maintainer's and still pending.

## Plan
Fix the drop once in the shared log engine, then add the poll and the timer change on top. No contract, wire-format or
signed-message change: nothing for `legacy.ts`. Old entries read as before. A replaced slot now counts as a change, for
every log.

### Files and owners
- **[core]:** `ui/src/logStore.ts`, `ui/src/calls.ts`.
- **[ui]:** `ui/src/callGlue.ts` (page wiring, as in TASK-084), `ui/src/updates.ts`.
- **[test]:** `ui/tests/logStore.test.ts`, `ui/tests/calls.test.ts`, `CHANGELOG.md`.
- No `freenet.ts`, `network.ts` or `refresh.ts` change: `freenet.refreshLog(name, force, urgent)` is public, `getText`
  already dedups concurrent GETs, and a finished GET marks the contract `known`, so the later `push` skips its own GET.

### Cause 0: `LogStore.take`
The early "nothing changed" return also needs every remote entry to be the stored one under its key (same `sig`). With
`missing` empty and equal counts the key sets are equal, so this check is enough. A newer remote entry then goes through
the existing save path: stored, `onChanged` (`applyLog` -> `deliverCallSignals`), `onSynced`. An identical remote state
is still a no-op.

### Cause 2: the ring timer (`calls.ts`)
- `send` / `signal` return a promise that settles when the signal is written (failures still notify and close as today).
- `offer`: arm `RING_TIMEOUT_MS` for every transport, not only libp2p, so the time spent gathering does not count. When
  the invite is written, arm it again if the call is still `cur` and `ringing`. Open still arms the setup guard (60 s
  webrtc, `SETUP_TIMEOUT_MS` libp2p).
- `CallController.waiting(): boolean`: a call is on and not `connected` yet (caller ringing or connecting, callee ringing
  or after Accept).

### Cause 1: the poll (`calls.ts` policy, `callGlue.ts` timer)
- `calls.ts`: `CALL_POLL_MS = 2_000`, `IDLE_POLL_MS = 10_000`, and
  `inboxPollMs({ on, visible, waiting }): number | null`: `!on` -> null; `waiting` -> `CALL_POLL_MS`; `visible` ->
  `IDLE_POLL_MS`; else null.
- `callGlue.ts`: the existing 2 s `setInterval` also polls: with an identity, if `inboxPollMs({ on: getCallsEnabled(),
  visible: !document.hidden, waiting: calls()?.waiting() ?? false })` is a number and that much time has passed,
  `void freenet.refreshLog(\`inbox/${me}\`, true, true)`. `initCalls` already returns early without `canCall()`, so a
  browser never polls.
- A call that is not connected polls even while the page is hidden: on desktop the call window covers the main window,
  which can then count as hidden. This is bounded by the call's own timers (60 s per phase, 6 min libp2p setup).
  Otherwise the spec's rule holds: no poll with calls off, page hidden or no identity.
- Cost while idle: one local GET of `inbox/<me>` every 10 s while visible. `take` re-verifies only entries that changed.

### Requirement 3: warm the peer's inbox (`callGlue.ts`)
In the `host` callback, on `open` (caller and callee): `void freenet.refreshLog(\`inbox/${msg.peer.key}\`, false, true)`.
The caller's invite and the callee's accept then find the peer's inbox already `known`, or join its GET already in flight.

### Moderation (3 layers)
Unchanged; no new content. Layer 1 frame check, Layer 2 `canRingMe` (hidden, blocked, curator) and the 2 s hidden
check, Layer 3 Report / Hide in `call.html`. Delivering more signals does not skip `canRingMe`.

### Docs
`updates.ts` fix entry (calls ring and connect reliably, also on a second call; read marks and other synced state from
other devices update without a reload). `CHANGELOG.md`. No `#guide-modal` change: "no TURN" and "60 seconds" stay true.
No README change (a fix). `CONTEXT.md`: **Call inbox poll**, **Ring timeout**, and the decision "A replaced state slot
is a change" (added by the architect).

## Tasks
- [x] [core] core-1: `ui/src/logStore.ts` `take`: return early only when every remote entry has the stored entry's `sig` under its key. A newer remote entry under an existing key is saved and fires `onChanged`. Nothing else changes.
- [x] [core] core-2: `ui/src/calls.ts`: `send` / `signal` return the write promise; `offer` arms `RING_TIMEOUT_MS` for every transport and arms it again once the invite is written (still `cur` and `ringing`); `CallController.waiting()`; `CALL_POLL_MS`, `IDLE_POLL_MS`, `inboxPollMs({ on, visible, waiting })`.
- [x] [ui] ui-1 (after: core-2): `ui/src/callGlue.ts`: poll `freenet.refreshLog(\`inbox/${me}\`, true, true)` from the existing 2 s interval as `inboxPollMs` says (identity required); on `open` in `host`, `void freenet.refreshLog(\`inbox/${msg.peer.key}\`, false, true)`.
- [x] [ui] ui-2 (after: core-1, core-2): `ui/src/updates.ts`: fix entry dated 2026-12-10 (see Plan > Docs).
- [x] [test] test-1 (after: core-1): `ui/tests/logStore.test.ts`: a newer entry under an existing key replaces it and fires `onChanged`, through `take` and through `applyChange` delta (the reality-check cases); an identical remote stays a no-op; an older remote under the same key keeps the local one and pushes it.
- [x] [test] test-2 (after: core-2, ui-1): `ui/tests/calls.test.ts`: the caller rings `RING_TIMEOUT_MS` from the invite written (the reality-check case); a failed write still closes and does not arm again; `waiting()` across states; `inboxPollMs` table; `callGlue` polls `inbox/<me>` every 2 s while waiting, every 10 s idle and visible, never when hidden and idle, with calls off or without an identity; `open` warms `inbox/<peer>` for caller and callee. The existing timer tests still pass.
- [x] [test] test-3 (after: test-1, test-2, ui-2): `npm test`, `npm run build`, `CHANGELOG.md` entry, AGENTS.md checks, close the spec and its `ISSUES.md` row.
  > 2026-12-10: `npm test` 1004/1004, `npm run build` (tsc + vite) exit 0. On origin/master the new tests fail: logStore 3 (replaced slot via `take`, via `applyChange`, equal-ts tie), calls 5 (ring from the invite written, next call after a late write, `waiting()`, a second call rings and its accept arrives, the page poll; `inboxPollMs` does not exist there). No contract change, no `cargo test`. Moderation unchanged: signals still pass `canRingMe`. No `#guide-modal` or README change (60 s and "no TURN" still true; a fix). `onChanged` (only `freenet.ts`: `applyLog` + `notifyListeners`): no path writes back to a log on a replaced slot (`markRead` publishes only with something unread, `dm_ref` once per session, notifications dedup), so no loop; the re-check of local entries after a change hits `sigVerifyCache`.
- [ ] [manual] Two-device run (maintainer, not run). Desktop A (Windows, webview) and Android B, this build on both, calls on, each has written to the other; B with Radica on screen.
  > 1. A calls B: B rings within ~10-15 s. Let it ring out: A ends ~60 s after B started ringing, not earlier; B shows a missed call.
  > 2. A calls B again (the bug): B rings without a reload. B accepts: A leaves **Calling…** and the call connects both ways; hang up on either side ends both.
  > 3. A calls B a third time, B declines: A shows the decline at once.
  > 4. The same from B to A, twice: A rings both times, the accept connects.
  > 5. A freshly started (page reloaded) calls B: still rings the full 60 s.
  > 6. Cost: calls off, or the Android app in the background with no call: no GET of `inbox/<me>` every 10 s in the node log; calls on and Radica visible: one every 10 s.
