# TASK-147: Client & attester security audit fixes (FDA-R-07, FDA-R-01, FDA-R-09) + future WASM fix report

**Status:** 🟢 DONE (2026-12-26)

## Context & Goal
Following the 2026-12-26 `freenet-loophole` security audit (`radica-reports.zip`), apply all high-impact fixes that do not require a WASM contract re-key (`FDA-R-07`, `FDA-R-01`, `FDA-R-09`), and record the remaining contract-level findings (`FDA-R-03`, `FDA-R-05`, `FDA-R-02`, `FDA-R-06`/`TASK-066`) in `docs/SECURITY_AUDIT_2026-12-26.md` for the next contract migration.

## Requirements
- **FDA-R-07 (`shared/roomFold.js`, `ui/src/privateRooms.ts`)**:
  - Once `foldRoom` establishes `room` from the first valid `private_room` / `room_invite` descriptor, ignore any subsequent `private_room` / `room_invite` whose `e.author` is not `room.creator` (and honour `opts.expectedCreator` if provided).
  - In `PrivateRoomManager.mergeFoldedRoom` and `mergeRemotePrivateRooms`, never overwrite an existing room when the incoming descriptor has a different `creator`.
- **FDA-R-01 (`shared/handles.js`)**:
  - In `planHandleAttestations`, record `firstSeen = now` for newly seen claims even when `!bootstrapped` (never `Math.min(action.ts, now)`).
  - Order unattested claims strictly by oracle observation time (`seenAt`), never self-reported `action.ts`.
  - On a same-`seenAt` collision for the same handle, attest neither claim (prevents same-poll `ts = victim.ts - 1` and pubkey-grinding hijacks).
- **FDA-R-09 (`ui/src/freenet.ts`)**:
  - In the `inbox/<me>` `applyLog` handler for `chat_delete` / `chat_burn`, only remove a cached message `m` if `e.author === this.me`, `e.author === m.sender`, or `e.author` is creator/moderator of `b.roomId`.
- **Report**: `docs/SECURITY_AUDIT_2026-12-26.md` documents all findings, immediate fixes, and deferred WASM contract fixes.
- **Tests**: update `ui/tests/handles.test.ts` and add regression tests for `FDA-R-07`, `FDA-R-01`, and `FDA-R-09`; run `npm --prefix ui test` and `npm --prefix ui run build`.

## Tasks
- [x] [core] **core-1**: `docs/SECURITY_AUDIT_2026-12-26.md` report + `TASK-147` spec & `ISSUES.md`.
- [x] [core] **core-2**: Fix `FDA-R-07` in `shared/roomFold.js` and `ui/src/privateRooms.ts`.
- [x] [core] **core-3**: Fix `FDA-R-01` in `shared/handles.js` and `FDA-R-09` in `ui/src/freenet.ts`.
- [x] [test] **test-1**: Update `ui/tests/handles.test.ts` + add regression tests for `FDA-R-07` and `FDA-R-09`; update `CHANGELOG.md`; run `npm --prefix ui test` (1889/0) and `npm --prefix ui run build`.
