# TASK-150: Persistent Activity notification read state and reliable Mark all read

## Context & Goal
Users report that individually read/opened Activity notifications reset to unread after reload (e.g. Firefox in Freenet's sandboxed shell, GH #470) and **Mark all read** does not reliably persist across reloads or devices (r/radica report by Ivvor & Rownumber420 after commit `53fed4be`).

Fix read-state and watermark persistence completely on the client side using durable storage keys and signed `inbox/<me>` entries, with zero WASM contract changes and clean compatibility with PR #594 (`TASK-148`).

## Reality check (2026-12-28)
1. `markNotificationRead` / `markNotificationsReadWhere` (`ui/src/freenet.ts:3601-3614`) only mutate `freenet_notifs_<me>`, which is neither `durable` nor `hashSafe` in `ui/src/storageKeys.ts`, never append a signed entry to `inbox/<me>` (unlike `notif_dismiss` from `TASK-019`), and never call `safeStorage.flush()` / `durable.flush()`.
2. `markNotificationsAsRead` (`ui/src/freenet.ts:3635-3639`) calls `logAppend("inbox/<me>", { type: "notif_read", upto })` without `{ flush: true }`, so `LogStore.appendMany` (`ui/src/logStore.ts:164-167`) returns before `push()` completes (despite `await written` in `ui/src/main.ts:8169-8177`), and has no `durable` local watermark fallback or immediate flush. Same gap in `clearNotifications` (`ui/src/freenet.ts:3625-3633`).
3. `getNotifications` (`ui/src/freenet.ts:3487-3508`) filters `dismissed` and `cleared` but never applies `readUpTo` or individual read IDs; `storeNotification` (`ui/src/freenet.ts:3560`) caches `this.readUpTo = 0` if called before `inbox/<me>` loads, and when cached `inbox/<me>` matches remote state `LogStore.take` (`ui/src/logStore.ts:281-285`) returns early without calling `applyLog`.
4. `applyLog` (`ui/src/freenet.ts:1854`) overwrites `this.readUpTo` instead of monotonic max with durable state and only prunes `clearUpTo` inside `if (dismissed.size > 0)`; `setIdentity` (`ui/src/freenet.ts:825-833`) never clears notification caches on account switch and does not reconcile notifications after `durable.start()` restores delegate keys.
5. `#notifs-mark-read-btn` (`ui/src/main.ts:8167-8180`) only marks mail read via `setMailReadStatus` for the first 15 `shownNotifs` rather than all mail notifications.

## Requirements
- Individual read marks (click **Mark as read**, opening a notification, reading a mail/chat/event notification) persist across browser reloads in Freenet's sandboxed shell and sync across devices via signed `notif_read_id` state-slot entries in `inbox/<me>`.
- **Mark all read** and **Clear all** persist locally via durable watermark keys (`freenet_notifs_read_upto_`, `freenet_notifs_clear_upto_`), flush `safeStorage` + `durable` immediately, wait for the signed inbox write (`{ flush: true }`), and self-heal if a durable watermark is ahead of the loaded inbox log.
- `getNotifications`, `storeNotification`, `applyLog("inbox/<me>")`, `onLoaded("inbox/<me>")`, and `durable.start()` all reconcile against the monotonic merged effective state (durable + `LogStore.memo`-folded inbox state), never caching stale `0` values across account switches or before inbox loads.
- `compactLog` prunes `notif_read_id` entries already covered by `dismissed`, `clearUpTo`, or `readUpTo`.
- `#notifs-mark-read-btn` marks all unread mail notifications read across the full notification list (not only the 15 `shownNotifs`), passes all timestamps to `markNotificationsAsRead`, updates UI immediately, and guards concurrent clicks.
- All 3 content moderation layers stay untouched (`isAuthorHidden` on non-mail notifications, Report/Hide Author flows intact).
- Update `ui/src/updates.ts`, `#guide-modal` in `ui/index.html`, all 5 `ui/src/locales/{de,es,fr,it,pt}/guide.ts` catalogues, `CONTEXT.md`, and `CHANGELOG.md`.

## Plan
- **Files touched**:
  - `[core]` `ui/src/storageKeys.ts` — register `freenet_notifs_read_ids_`, `freenet_notifs_read_upto_`, `freenet_notifs_clear_upto_` as `durable: true`.
  - `[core]` `ui/src/stateBackup.ts` — add `freenet_notifs_read_ids_` to `ARRAY_SETS` and `freenet_notifs_read_upto_` / `freenet_notifs_clear_upto_` to `MAX_MARKS` (do not touch PR #594 lines).
  - `[core]` `ui/src/logfold.ts` — add `STATE_SUBJECT.notif_read_id`, export `foldInboxUpTo` and `foldReadNotifs`, and prune redundant `notif_read_id` entries in `compactLog`.
  - `[core]` `ui/src/notifState.ts` (new pure module) — key helpers, safe ID-list and monotonic watermark storage helpers, `effectiveNotifState`, `isNotificationRead`, `applyNotifStateToList`, `computeNotifWatermark`.
  - `[core]` `ui/src/freenet.ts` — replace ad-hoc `readUpTo`/`clearUpTo`/`dismissedInInbox` caches with `LogStore.memo`-folded inbox state merged with durable keys; flush immediately and pass `{ flush: true }` for `notif_read` / `notif_clear`; reconcile on `onLoaded`, `durable.start()`, `applyLog`, `getNotifications`, `storeNotification`; self-heal inbox watermarks (do not touch `getHandlesFold`).
  - `[ui]` `ui/src/main.ts` — mark `n.read = true` in `openNotification`; update `#notifs-mark-read-btn` to mark all mail notifications read, pass all timestamps, update UI/badges immediately, and guard concurrent clicks.
  - `[ui]` `ui/src/updates.ts`, `ui/index.html`, `ui/src/locales/{de,es,fr,it,pt}/guide.ts` — add `2026-12-28` update entry and update `#guide-modal` Activity sentence + 5 translations.
  - `[test]` `ui/tests/notifState.test.ts` (new), `ui/tests/logfold.test.ts`, `ui/tests/stateBackup.test.ts` — unit tests for durable keys, monotonic merge, reload simulation, folding, `compactLog`, and backup export/import.
- **Data shape / signed message changes**:
  - New owner-authored state-slot entry in `inbox/<me>`: `{ type: "notif_read_id", id: string, ts?: number }` (`STATE_SUBJECT.notif_read_id: (b) => b.id`). Compatible with existing `log.wasm` v3 and v4 (no WASM changes).
  - Existing `notif_read` / `notif_clear` / `notif_dismiss` entries unchanged.
- **Moderation (all 3 layers)**:
  - Layer 1 & 2: unchanged (`isAuthorHidden` on non-mail notifications, Report/Hide Author preserved in Activity).
  - Layer 3: unchanged.
- **New `CONTEXT.md` term**:
  - **Persistent Notification Read State (`TASK-150`)**.

## Tasks
- [x] [core] core-1: Add durable notification read/clear keys in ui/src/storageKeys.ts and backup merge rules in ui/src/stateBackup.ts
- [x] [core] core-2: Add STATE_SUBJECT.notif_read_id, foldReadNotifs, foldInboxUpTo and compactLog pruning in ui/src/logfold.ts
- [x] [core] core-3: Create pure ui/src/notifState.ts for durable+inbox notification state merging, read checks, list reconciliation and watermark computation
- [x] [core] core-4: Wire durable + signed inbox read/clear persistence, LogStore.memo folding, flush:{true}, durable.start()/onLoaded reconciliation and self-healing sync in ui/src/freenet.ts (after: core-1, core-2, core-3)
- [x] [ui] ui-1: Update #notifs-mark-read-btn and openNotification in ui/src/main.ts to mark all mail notifications read, pass timestamps, update badge immediately and guard concurrent clicks (after: core-4)
- [x] [ui] ui-2: Update ui/src/updates.ts (2026-12-28 entry), #guide-modal in ui/index.html, and all 5 ui/src/locales/{de,es,fr,it,pt}/guide.ts catalogues (after: ui-1)
- [x] [test] test-1: Add ui/tests/notifState.test.ts and extend ui/tests/logfold.test.ts and ui/tests/stateBackup.test.ts (after: core-4, ui-2)
- [x] [test] test-2: Run npm test, npm run build, npm run cli:build, verify AGENTS.md rules, update CHANGELOG.md, and close TASK-150 in spec & ISSUES.md (after: test-1)

## Status
🟢 DONE (2026-12-28)
