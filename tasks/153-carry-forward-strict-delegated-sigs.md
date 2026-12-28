# TASK-153: carry-forward keeps delegated records the new contracts refuse

**Status:** 🟢 DONE (2026-12-28) (stacked on PR #594 / TASK-148; must land before the migration is published)

## Context & Goal
Feed v5 and log v4 (TASK-148) check delegated (Viso `cert`) signatures with `verify_strict` and refuse weak app keys.
The live contracts (feed v4, log v3) use the plain `verify`, so they hold, or can be given, records the new ones refuse.
A contract refuses a pushed state whole, so one such record stops a whole feed or shared log (`handles`, `communities`…)
from carrying forward. `shared/legacyFilter.js` is meant to prevent exactly that and lets them through. The attester
marks the id done after 3 failed tries. Anyone can write such a comment or entry on someone else's feed or log.

Goal: carry-forward and re-push leave out only the records the new contracts refuse; everything else moves.

## Requirements
1. Leave out a delegated record when its app key (`wd1.<key>.<nonce>`) or its signature's R (first 32 bytes of `sig`) is
   a small-order point: what `verify_strict` refuses beyond `verify` in ed25519-dalek 2. R matters too: with a normal
   key anyone can sign with R = identity (`s = h·a`). Hex may be uppercase (`hex::decode` takes it).
2. `shared/` has no dependencies (the attester image has no `node_modules` there): compare the encodings, sign bit
   cleared, with the 7 known small-order y values (0, 1, the two order-8 values, p-1, p, p+1), as libsodium does.
3. Leave out others' records whose integers do not survive `JSON.parse` (`nonce`, `cert.ts`, `ts` over 2^53-1): the
   contracts take any u64, but a rounded number breaks the signature, so the re-serialized state is refused whole.
4. Same rule where cached records are pushed again: `ui/src/logStore.ts` `take` (one bad cached entry in `missing`
   blocks every later push of that log), `verifySigned` in `ui/src/feedVerify.ts`, and `verifyLogEntry` in
   `attester/src/core.js` (documented as matching the contract).
5. No contract, wasm, hash or pin changes.

## Reality check (2026-12-28)
Main claim **confirmed**. Checked with throwaway Rust tests on copies of both crates (`origin/master` against this branch, one target
dir each), then by passing the states the old contract calls valid through today's filter and into the new contract. Built from source;
the shipped wasm itself was not run.

| Record (log entry; comment and like) | Old | New | After today's filter |
|---|---|---|---|
| Delegated, normal keys; or app key with a torsion part but not weak (log only) | accepted | accepted | accepted |
| Delegated, small-order app key: all 14 encodings (7 y values, both sign bits) and uppercase hex on the log, one encoding on the feed | accepted | `weak delegated key` | kept, state refused |
| Delegated, normal app key, R = identity | accepted | `bad signature` | kept, state refused |
| Delegated, torsion app key, R = another small-order point (log only) | accepted | `bad signature` | kept, state refused |
| `cert.ts` = 2^53+1 | accepted | accepted | rounded by JSON, state refused |
| `nonce` over 2^53, odd | accepted | accepted | rounded by JSON, state refused |

- One such record beside a good one makes `merge` fail and `validate_state` return Invalid: the state is refused whole.
- **Correction to requirement 1**: "anyone can sign" means the holder of the app key, who is anyone with a persona of their own.
- **Nothing downstream isolates it.** `fromLegacy` pushes each generation whole, and on refusal leaves the id unmarked and pushes the
  same state again on later reads. `compactLog` drops only superseded state entries and inbox conversations. The attester's `put` sends
  one state; `sweep` settles the id after 3 failures.
- **`LogStore.take`, `verifySigned`, `verifyLogEntry`**: noble 2.3.0 accepts weak app keys, and small-order R other than identity, so
  the gap is real. It already refuses R = identity (`Point.toBytes` throws on zero).
- **Requirement 3** is real for `nonce` and `cert.ts`. Others' `ts` over 2^53 is already dropped as future-dated. A number over 2^53 that
  a double holds exactly (e.g. an even one just above) survives JSON; after `JSON.parse` it cannot be told apart, so it is dropped too.
  Tests must use an odd value. `verifySigned`'s callers and `verifyLogEntry` already refuse unsafe integers.
- **Other classes**: the owner's own feed records (post, profile, following, deletion) signed with R = identity are refused the same way
  and today's filter keeps them. Reading both `check`/`merge` diffs showed no further record class. Not record classes, left out: the
  owner's own `ts` over 2^53 (only they can write it), and a shared log whose union passes `MAX_ENTRIES` (`log is full`, same in v3).

## Plan
**Helper** in `shared/legacyFilter.js` (+ `.d.ts`), no dependency:
`survivesStrictVerify(rec: { sig?: unknown; cert?: unknown; nonce?: unknown }): boolean`
- false when `nonce` (if present) or `cert.ts` is not a safe integer;
- with a `cert`, false when the app key or the first 64 hex chars of `sig` is small-order: lowercase, clear the top bit of the last
  byte, look up in a `Set` of the 7 encodings (little-endian hex). Non-string fields: false;
- app key = `cert.challenge.split(".")[1]`, not the JS verifiers' regex: the contract takes any non-empty nonce there, not only hex;
- no `cert`: only the `nonce` check (direct signatures were already strict).

**Callers**
- `sanitizeLegacyLogEntries`: in the entry loop, before the per-author cap, so a refused entry never takes a good one's place. Covers
  `fromLegacy`, the attester's `put` and the backup's republish.
- `sanitizeLegacyFeedState`: comments, likes, posts, each `deleted` entry, `profile` (left out) and the following list (all five
  `following*` fields left out, checked as `{ sig: following_sig, cert: following_cert }`). Absent fields stay absent.
- `ui/src/logStore.ts` `take`: one more condition in `admissible`, which covers cached and remote entries.
- `ui/src/feedVerify.ts` `verifySigned`: before `verify`, with `{ sig, cert: certRaw }`.
- `attester/src/core.js` `verifyLogEntry`: before the signature check.

**Unchanged**: contracts, wasm, hashes, pins, wire format, signed messages. Old records stay readable in their generation (`legacy.ts`).
Moderation: no content is created or newly shown, so the 3 layers do not change. No guide or `updates.ts` change: the migration is
unpublished and its entry already covers it, so there is no `[ui]` task.

## Tasks
- [x] [core] **core-1**: `survivesStrictVerify` in `shared/legacyFilter.{js,d.ts}`, used in `sanitizeLegacyLogEntries` and `sanitizeLegacyFeedState`.
- [x] [core] **core-2** (after: core-1): use it in `ui/src/logStore.ts` `take`, `ui/src/feedVerify.ts` `verifySigned`, `attester/src/core.js` `verifyLogEntry`.
- [x] [test] **test-1** (after: core-1): `ui/tests/legacyFilter.test.ts`: the 7 encodings with both sign bits, in the app key and in R, one uppercase, a non-hex challenge nonce (`wd1.<key>.n1`); `nonce` and `cert.ts` at 2^53+1 after a JSON round trip; the owner's post, profile, following and deletion; a normal delegated record and a direct one are kept; a refused entry does not use up the per-author cap.
- [x] [test] **test-2** (after: core-2): `ui/tests/logStore.test.ts` (a bad cached entry is not in the push, the good one is), `ui/tests/feedVerify.test.ts`, `attester/src/core.test.js`. Real vector that passes today: app key `01` + 31 zero bytes, `sig` = `01` + 63 zero bytes, valid persona cert and PoW.
- [x] [test] **test-3** (after: test-1, test-2): `npm test` and `npm run build` in `ui/`, `npm test` in `attester/`; no diff in `contract/`, `log-contract/`, `ui/src/wasm/`, `ui/src/legacy.ts`; `CHANGELOG.md`, the expected-filtered list in `docs/MIGRATION_RUNBOOK.md` section 7, close the spec.

## Verification (2026-12-28)
- `ui/`: 1905/1905 tests, build passes. `attester/`: 73/74; "native scanner scores a generated image" cannot reach huggingface.co here.
  With the check removed from the log sanitizer, `take`, `verifySigned` and `verifyLogEntry` (scratch copy), the new tests fail.
- No diff in `contract/`, `log-contract/`, `ui/src/wasm/`, `ui/src/legacy.ts`.
- **End to end against this branch's contracts**, built from source as native Rust in copies outside the repo (the shipped wasm was not
  run): 59 signed states, each with good direct and delegated records, through `JSON.parse`, `shared/legacyFilter.js`, `JSON.stringify`,
  then `validate_state` and `update_state` (into an empty state).
  - Feed, 21 states: comment, like, post, deletion, profile and following, each with a weak app key, R = identity and `cert.ts` = 2^53+1;
    comment and like also with an odd `nonce` over 2^53; and all of them together.
  - Log, 38 states: `communities` and `inbox/<owner>`, each with the 14 small-order app keys, R = identity (a stranger's and the owner's),
    `nonce`, `cert.ts`; and all of them together.
  - Unfiltered, all 59 are refused. Filtered, all 59 are accepted and equal the good records exactly: nothing bad stays, nothing good goes.
- Not run: carry-forward through a real node.
