# TASK-148: WASM contract re-key security migration (FDA-R-02, FDA-R-03, FDA-R-05, FDA-R-06 / TASK-066, FDA-R-08, FDA-R-04 doc fix)

**Status:** 🟡 IN_PROGRESS (code, WASMs, and external `clover-extract`/`fedlink` pins ready; Phase 0 banner active, awaiting ≥ 3-day backup window before merge/deploy)

## Context & Goal
Following the 2026-12-26 `freenet-loophole` security audit (`docs/SECURITY_AUDIT_2026-12-26.md`) and the deferred `TASK-066` write-limit item, batch all contract-level security fixes into one coordinated `contract.wasm` + `log.wasm` re-key:
- **FDA-R-03** (`log-contract`): reject non-owner legacy v1 entries (restores mandatory 12-bit PoW on shared logs and non-owned writes), add per-author caps on owned/chat/shared logs so one key cannot freeze or dominate a log.
- **FDA-R-05** (`contract`, `ui/src/feedVerify.ts`): reject legacy (`v == None`) comments and likes (restores owner-binding and 12-bit PoW; stops cross-feed comment replay). Owner-signed legacy posts/profile/following/deletions remain accepted for carry-forward.
- **FDA-R-02** (`contract`, `log-contract`): keep `validate_state` clock-free (`TASK-062`), and prune existing non-owner entries dated `> now + MAX_SKEW_MS` in `merge` / `merge_at` and at the top of `update_state` so tainted first-PUT states heal on update and cannot lock per-post or log caps.
- **FDA-R-06 / TASK-066** (`log-contract`): enforce DM participant write ACL on `dm/<pkA>:<pkB>`, `dm/secret_<pkA>_<pkB>`, and `dm/<pkA>:<pkA>`; add per-author caps and fair within-author recency-rank eviction for `room/`, `community-chat/`, and non-owner entries in owned logs.
- **FDA-R-08** (`shared/handles.js`): add optional `now` parameter to `foldHandles` so clients filter future-dated claims consistently with `planHandleAttestations`.
- **FDA-R-04 & weak-key hardening**: fix stale `profile/v2` doc comment in `contract/src/lib.rs`, reject small-order delegated keys and use `verify_strict` on delegated signatures in both contracts.

Radica's web container address (`Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw`), `media.wasm`, `identity.wasm`, `ante-delegate.wasm`, `ghostkey.wasm`, `delegate/`, and `ui/src/whoiam.ts` MUST NOT change.

## Reality check (2026-12-26)
- `contract/` and `log-contract/` are standalone crates built with `rustc 1.100.0 (0ef1bc386 2026-11-09)`.
- Current hashes on `master`: feed `1de9075bc1c26691d00dccfc15bccb11a8a6aea13424d2eab1de835b6a581bce` (v4), log `8fcda219199793fe05925782cd973175af513834eb5b7d18f39dfe81b5508458` (v3).
- `ui/src/legacy.ts` `legacyFor` returned `[]` for `log:ftcomments/` and `log:people`, and sliced `log:notices/` up to v3 (`8fcda219...`). After rolling `log.wasm` to v4, all three were born under v3 and must probe `["8fcda219..."]`.
- `attester/src/main.js` lacked `"notices"` in `OWNED_LOGS` and only read `people` from the current code hash during sweep.
- `ui/testnet/fedlink/clover-pins.json` pins `contract.wasm` and `log.wasm` against external `clover-extract` / `fedlink`; `ui/tests/testnetFedlink.test.ts` intentionally stays red until `clover-extract` and `fedlink` are bumped externally.
- Neither `ui/src/network.ts` (`fromLegacy`) nor `attester/src/main.js` (`sweepPass`) sanitized legacy states before pushing to the new contract; adding `shared/legacyFilter.js` ensures carry-forward never stalls on stricter contract rules.

## Plan
1. Update `contract/src/lib.rs` (`FDA-R-04`, `FDA-R-05`, `FDA-R-02`, strict delegated sigs, fast tests).
2. Update `log-contract/src/lib.rs` (`FDA-R-03`, `FDA-R-06`/`TASK-066`, `FDA-R-02`, strict delegated sigs, fair eviction, fast tests).
3. Add `shared/legacyFilter.{js,d.ts}`, wire into `ui/src/network.ts` and `attester/src/main.js` (plus `notices` in `OWNED_LOGS` and legacy `people` lookup).
4. Align `ui/src/feedVerify.ts`, `attester/src/core.js`, and `shared/handles.js` (`FDA-R-08`).
5. Build `contract.wasm` and `log.wasm` with `--remap-path-prefix` (the command that reproduces the hashes is in `docs/MIGRATION_RUNBOOK.md` section 1), update `ui/src/legacy.ts`, `#guide-modal` (+ 5 locale guides), `ui/tests/fedlinkSetup.test.ts`, and `docs/SELF-HOSTING.md`.
6. Write `docs/MIGRATION_RUNBOOK.md`, update `ui/src/updates.ts`, `CHANGELOG.md`, `CONTEXT.md`, `docs/SECURITY_AUDIT_2026-12-26.md`, and run all test/build suites (keeping the `clover-pins.json` gate in `ui/tests/testnetFedlink.test.ts` honest).

## Tasks
- [x] [core] **core-1**: branch setup, `TASK-148` spec, `ISSUES.md` & `TASK-066` cross-reference.
- [x] [core] **core-2**: `contract/src/lib.rs` fixes (`FDA-R-04`, `FDA-R-05`, `FDA-R-02`, strict delegated verify) + unit tests.
- [x] [core] **core-3**: `log-contract/src/lib.rs` fixes (`FDA-R-03`, `FDA-R-06`/`TASK-066`, `FDA-R-02`, strict delegated verify, fair eviction) + fast unit tests.
- [x] [core] **core-4**: `shared/legacyFilter.{js,d.ts}` (including per-author cap trimming and UTF-8 size bounds) + wire into `ui/src/network.ts`, `attester/src/main.js`, `ui/src/logStore.ts`, and `ui/src/stateBackup.ts`; align `ui/src/feedVerify.ts`, `attester/src/core.js`, `shared/handles.js` (`FDA-R-08`) + `ui/src/freenet.ts`.
- [x] [core] **core-5**: build `contract.wasm` & `log.wasm`, roll `ui/src/legacy.ts` (`CURRENT`, `LEGACY`, `legacyFor` for `notices`/`ftcomments`/`people`).
- [x] [ui] **ui-1**: update `#guide-modal` hashes in `ui/index.html` and `ui/src/locales/{de,es,fr,it,pt}/guide.ts`; add `ui/src/updates.ts` entry.
- [x] [test] **test-1**: add `ui/tests/legacyFilter.test.ts`; update `legacy.test.ts`, `legacyCarry.test.ts`, `logStore.test.ts`, `archive.test.ts`, `feedVerify.test.ts`, `handles.test.ts`, `fedlinkSetup.test.ts`, `attester/src/core.test.js`.
- [x] [test] **test-2**: write `docs/MIGRATION_RUNBOOK.md`; update `docs/SELF-HOSTING.md`, `docs/SECURITY_AUDIT_2026-12-26.md`, `CHANGELOG.md`, `CONTEXT.md`; run contract, attester, UI tests (1899/1900 pass, only intentional `clover-pins.json` gate fails), `ui` build, `cli` build.
- [x] [ext] **ext-1**: external `clover-extract` & `fedlink` bump merged (`free-network/clover-search#3` `9662201c68bcb315b26769b1f409706dfe621f8f`, `free-network/fedlink#3` `e966aa957e4890829a2558e74dbeb3dd85d37aeb`); updated `flake.nix`, `flake.lock`, and `ui/testnet/fedlink/clover-pins.json`.
