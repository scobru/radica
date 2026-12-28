# Security Audit Report & Remediation Plan (2026-12-26)

- **Source:** `freenet-loophole` audit bundle (`radica-reports.zip`, target commit `1f02a0d1`, audited 2026-12-26)
- **Live-node incident disclosure:** During the external audit, one `fdev execute put` omitted `--port` and published one inert, empty feed contract on live node `7509` (`CDgn8P42EvMqVnBaA96jDCknHmzS9qceGpLWa2nw1gap`, 0-byte state, random throwaway pubkey, no app path). No existing contract, user data, or identity was modified.

---

## 1. Fixed Now (Client & Attester JS/TS — No Contract Re-Key)

Implemented in `TASK-147`:

| ID | Severity | Summary | Fix |
|---|---|---|---|
| **FDA-R-07** | **Critical** | Private-room takeover via self-declared `private_room` / `room_invite` descriptor in `foldRoom` or `mergeRemotePrivateRooms` (allowing an attacker to replace `creator` and `keys_enc_pub` / `encrypted_keys` so members encrypt future messages to the attacker's key). | `shared/roomFold.js`: once `room` is established, ignore any subsequent `private_room`/`room_invite` from `author !== room.creator` (and honour `opts.expectedCreator`). `ui/src/privateRooms.ts`: reject foreign-creator overwrites in `mergeFoldedRoom` and `mergeRemotePrivateRooms`. |
| **FDA-R-01** | **High** | `@handle` oracle (`planHandleAttestations` in `shared/handles.js`) ordered unattested claims using self-reported `claim.ts` within `±MAX_LOG_SKEW_MS` (and `Math.min(action.ts, now)` at bootstrap) plus `owner+id` tie-breaking, allowing `ts = victim.ts - 1`, `ts = 1` at bootstrap, or pubkey-grind hijacks in the same poll. | `shared/handles.js`: always record `firstSeen = now` for newly observed claims (including at bootstrap); order unattested claims strictly by oracle observation time (`seenAt`), never `action.ts`; on a same-`seenAt` collision for the same handle, attest neither claim so an attacker cannot win by pubkey grinding. |
| **FDA-R-09** | **Low/Medium** | `inbox/<me>` `chat_delete` / `chat_burn` handler in `ui/src/freenet.ts` removed matching messages from `localStorage` (`freenet_chat_<roomId>`) without checking `e.author`. | `ui/src/freenet.ts`: only delete/burn a cached message if `e.author === this.me`, `e.author === m.sender`, or `e.author` is creator/moderator of `b.roomId`. |

---

## 2. WASM Contract Fixes — Implemented in TASK-148 (Pending Coordinated Rollout)

All findings below are now implemented in `contract.wasm` v5 (`b3a184f3…5b3ab121`) and `log.wasm` v4 (`84efb902…d7218e23`) on branch `feat/contract-rekey-security-migration` ([`TASK-148`](../tasks/148-contract-rekey-security-migration.md), batched alongside [`TASK-066`](../tasks/066-log-contract-write-acl.md)), with the external `clover-extract`/`fedlink` bump merged; awaiting the coordinated rollout (planned for 2026-12-30) documented in [`docs/MIGRATION_RUNBOOK.md`](MIGRATION_RUNBOOK.md).

### FDA-R-03 — Shared non-evicting logs accept free legacy v1 entries (DoS / freeze) — *Implemented in TASK-148*
- **Severity:** High
- **Target:** `log-contract/src/lib.rs` (`check`, `merge_at`, `kind`, `MAX_ENTRIES = 10_000`)
- **Problem:** Shared non-evicting logs (`handles`, `communities`, `reports`, `people`, `directory`, `supporters`, `supporter-claims`, `supporter-receipts`, `poh`, `ghostkeys`, `delegations`, `post-edits`, `greenhouse`) still accept legacy v1 entries (`v` omitted) with only an Ed25519 signature and **no 12-bit PoW**. Submitting 10,000 legacy entries (~1.4 s of signing) permanently fills the log so every subsequent `update_state` fails with `log is full`. On `handles`, this also forces clients into Tier-2 fallback where self-reported `ts = 1` wins.
- **Required fix on re-key:**
  1. Reject new legacy v1 (`v == None`) writes in `log-contract` (require v2 with 12-bit PoW for all non-owner writes; handle any historical migration in `fromLegacy` / client re-signing).
  2. Enforce a per-author entry cap on shared logs so a single key cannot exhaust `MAX_ENTRIES`.
  3. Consider reserved headroom or maintainer/oracle bypass for `handle_attest` / `reports`, or bounded eviction of oldest entries for logs where freezing is worse than aging out.
  4. Add regression test: 10,000 legacy entries rejected; single author capped below `MAX_ENTRIES`.

### FDA-R-05 — Legacy feed comments omit feed owner (cross-feed replay) & bypass PoW — *Implemented in TASK-148*
- **Severity:** Medium
- **Target:** `contract/src/lib.rs` (`comment_msg`, `Owner::signed`, `check_comment`); `ui/src/feedVerify.ts`
- **Problem:** Legacy comment signature format (`radica/comment/v2:<id>:<post_id>:<author>:<text>:<timestamp>`) omits the feed owner, allowing a signed legacy comment from feed A to be replayed onto any feed B with the same `post_id`. Legacy comments/likes (`v == None`) also bypass the 12-bit PoW check.
- **Required fix on re-key:**
  1. Reject legacy `v == None` comments/likes for new writes in `contract/src/lib.rs` (and mirror in `ui/src/feedVerify.ts` once migrated).
  2. Require 12-bit PoW and owner-bound v3 signatures (`radica/comment/v3`, `radica/like/v3`) on all non-owner interactions.
  3. Add cross-feed replay regression tests in `contract` and `ui/tests/feedVerify.test.ts`.

### FDA-R-02 — Clock-free first `PUT` accepts future-dated records; future v3 comments lock per-post cap — *Implemented in TASK-148*
- **Severity:** High (divergence accepted in `TASK-062`; per-post cap lock is a concrete escalation)
- **Target:** `contract/src/lib.rs` (`validate_state`, `update_state`, `merge`, `evict`); `log-contract/src/lib.rs` (`merge_at`)
- **Problem:** `validate_state` is clock-free (`now = u64::MAX / 2`), so a first `PUT` accepts others' comments/likes dated far in the future, whereas `update_state` drops them from deltas. Because eviction ranks newer timestamps first, 500 future-dated v3 comments permanently occupy `MAX_COMMENTS_PER_POST` and silently evict real comments on `update_state`.
- **Required fix on re-key:**
  1. Keep `validate_state` clock-free, but in `update_state` **prune existing** non-owner entries with `ts > now + MAX_SKEW_MS` from `cur` before/after merging (in both `contract` and `log-contract`).
  2. Clip eviction rank for future-dated entries or ensure present-dated real entries cannot be evicted by `ts > now + MAX_SKEW_MS`.
  3. Add tests proving tainted first-PUT states heal on the next `update_state` and cannot lock `MAX_COMMENTS_PER_POST`.

### FDA-R-06 — DM/room logs lack write ACL; eviction drops real messages at 10,000 entries — *Implemented in TASK-148*
- **Severity:** High (already tracked as [`TASK-066`](../tasks/066-log-contract-write-acl.md))
- **Target:** `log-contract/src/lib.rs` (`kind`, `merge_at`)
- **Problem:** `dm/<pkA>:<pkB>` and `room/<id>` have `owner = None` and `evicts = true`. Any third party can append 12-bit PoW entries (~40 s for 9,999 entries in Rust) and evict older real messages.
- **Required fix on re-key:** See [`TASK-066`](../tasks/066-log-contract-write-acl.md): restrict `dm/<pkA>:<pkB>` writes to `{pkA, pkB}`, add per-author caps / per-author eviction priority on `room/` and `community-chat/` logs, and filter legacy states in `fromLegacy`.

---

## 3. Hardening / Low-Priority & Negative Controls

- **FDA-R-08 (Low — Defense-in-depth):** `foldHandles` and `planHandleAttestations` in `shared/handles.js` do not verify entry signatures/PoW themselves (callers `LogStore.take`, `stateBackup.ts`, and `attester` `verifyLogEntry` do; no remote bypass found). Future hardening: pass a `verified` marker or verify inside the fold/planner. *Partial fix in `TASK-148`:* `foldHandles` now accepts optional `now` and filters future-dated claims (`> now + MAX_LOG_SKEW_MS`), matching `planHandleAttestations`.
- **FDA-R-04 (Disproven):** Deployed `contract.wasm` uses `radica/profile/v3` (which *does* sign `enc_pub`), not `profile/v2`. Stale doc comment at `contract/src/lib.rs:28` fixed in `TASK-148`.
- **Additional code leads from audit (low priority):**
  - `whoiam_delegation::verify` uses non-strict `VerifyingKey::verify` instead of `verify_strict` — *hardened in `TASK-148`:* both contracts reject weak/small-order delegated keys and call `verify_strict` directly.
  - `room_join` in `shared/roomFold.js` adds `room.members` without verifying `key_proof` (mitigated once `room/<id>` has a write ACL on re-key).
