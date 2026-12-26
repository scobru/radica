# Contract Re-Key Migration Runbook (TASK-148)

Coordinated rollout procedure for Radica's **`contract.wasm` v5** and **`log.wasm` v4** security migration (`TASK-148`), bundling `TASK-066`, `FDA-R-02`, `FDA-R-03`, `FDA-R-05`, `FDA-R-06`, `FDA-R-08`, `FDA-R-04` doc fix, and strict delegated signature verification.

> **Do not change Radica's web container address.**
> Always publish updates to `Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw` via the `Publish to Freenet` workflow or `npm run freenet:update` — **never** `fdev website init` or `freenet:publish` on a new key.

---

## 1. Hashes & Contract IDs

Built with `rustc 1.100.0 (0ef1bc386 2026-11-09)` and `RUSTFLAGS="--remap-path-prefix /home/antigravity=/root" cargo build --locked --release --target wasm32-unknown-unknown`.

| Artifact | Status | Old (v4 / v3) | New (v5 / v4) | Size |
|---|---|---|---|---|
| `ui/src/wasm/contract.wasm` | **Re-keyed (v5)** | `1de9075bc1c26691d00dccfc15bccb11a8a6aea13424d2eab1de835b6a581bce` (`1de9075b…6a581bce`) | `b3a184f386cdb88fcb2ff2b021c807652a6c1ddaf05e72db34470d725b3ab121` (`b3a184f3…5b3ab121`) | 377,494 B |
| `ui/src/wasm/log.wasm` | **Re-keyed (v4)** | `8fcda219199793fe05925782cd973175af513834eb5b7d18f39dfe81b5508458` (`8fcda219…b5508458`) | `84efb902b685e88766d01113c6d734bf33a619a925ecc203f418f2dfd7218e23` (`84efb902…d7218e23`) | 285,499 B |
| `ui/src/wasm/media.wasm` | Unchanged | `393faa96c8109d08700643c3bc419266dce25a0f380db6e16ce4ee6a125d0762` | `393faa96c8109d08700643c3bc419266dce25a0f380db6e16ce4ee6a125d0762` | 137,471 B |
| `identity.wasm`, `ante-delegate.wasm`, `ghostkey.wasm` | Unchanged | — | — | — |

- **New production `directory` log contract ID** (`productionDirectoryId()`):
  - Old (`log.wasm` v3): `96nKb99ypu3A9qRF8r2DKhUzpMSpDsFaULZc2SUbMwCe`
  - New (`log.wasm` v4): **`C1YAvpMCrMzAwKYdzFyaVF5nZTuGF1Y2nt1kgXPGgUP2`**
- **Logs born under `log.wasm` v3** (`legacyFor` in `ui/src/legacy.ts`): `log:ftcomments/*`, `log:people`, and `log:notices/*` now probe `["8fcda219199793fe05925782cd973175af513834eb5b7d18f39dfe81b5508458"]` only.

---

## 2. What Changes in Validation Rules

- **Social contract (`contract.wasm` v5):**
  - Rejects legacy (`v != Some(3)`) comments and likes (`FDA-R-05`), restoring owner-bound signatures and mandatory 12-bit PoW (blocks cross-feed comment replay). Owner-signed legacy posts, profiles, follows, and deletions remain accepted for carry-forward.
  - Keeps `validate_state` clock-free (`TASK-062`), and prunes non-owner comments/likes dated `> now + MAX_SKEW_MS` in both `merge` and `update_state` (`FDA-R-02`).
  - Rejects small-order/weak delegated keys and uses `verify_strict` on delegated signatures.
- **Log contract (`log.wasm` v4):**
  - Rejects non-owner legacy v1 entries (`v == None`), enforcing 12-bit PoW (`FDA-R-03`).
  - Enforces participant write ACL on `dm/<pkA>:<pkB>`, `dm/secret_<pkA>_<pkB>`, and Notes `dm/<pkA>:<pkA>` (`FDA-R-06` / `TASK-066`).
  - Per-author caps: `2,000` (owned, `room/`, `community-chat/`), `5,000` (`handles`, `supporter-receipts`, `reports`), `500` (other shared logs). Global overflow refuses shared logs (`"log is full"`) and fairly evicts owned/chat logs by `(v.is_some(), Reverse(within_author_rank), ts, sig, key)`.
  - Keeps `validate_state` clock-free and prunes future-dated non-owner entries in `merge_at_with_caps` and `update_state` (`FDA-R-02`).
  - Rejects small-order/weak delegated keys and uses `verify_strict` on delegated signatures.
- **Client & attester carry-forward sanitizer (`shared/legacyFilter.js`):**
  - Strips disallowed legacy entries before pushing into the new contracts so carry-forward never stalls on a whole-state rejection. Empty sanitized logs skip the push.
- **Handle fold (`shared/handles.js`, `FDA-R-08`):**
  - `foldHandles` accepts optional `now` and filters claims dated `> now + MAX_LOG_SKEW_MS`.

---

## 3. Phase 0 — Pre-Migration Notice (≥ 3 Days Before Deploy)

Using the **current** published Radica while signed in as `RADICA_MAINTAINER`:

1. Open **Identity → Access & backup** (`#identity-state-backup-section`).
2. Click **Announce migration** (`#id-notice-announce-btn`) to publish a signed `migration_notice` on `notices/<RADICA_MAINTAINER>` (`TASK-067`).
3. Give users at least **3 days** to see the banner and click **Download backup** (exports a per-persona State Backup JSON).

---

## 4. Phase 1 — External Fediverse Bump (`clover-extract` & `fedlink`)

Until this phase lands, `ui/tests/testnetFedlink.test.ts` (`the committed clover-pins.json matches Radica's committed contract.wasm / log.wasm`) **intentionally fails** as an honest merge gate.

1. **Open a PR on `clover-extract`** (`src/radica.rs`):
   - Set `FEED_CODE_HASH` to `b3a184f386cdb88fcb2ff2b021c807652a6c1ddaf05e72db34470d725b3ab121`.
   - Include `1de9075bc1c26691d00dccfc15bccb11a8a6aea13424d2eab1de835b6a581bce` in `PREVIOUS_FEED`.
   - Set `LOG_CODE_HASH` to `84efb902b685e88766d01113c6d734bf33a619a925ecc203f418f2dfd7218e23`.
   - Note: `clover-extract` should also ignore/tolerate any legacy records already filtered out by `shared/legacyFilter.js`.
2. **Bump `clover-extract` in `free-network/fedlink`** and record the new `fedlink` commit SHA and `clover-extract` rev.
3. **Update pins in this repo** (on branch `feat/contract-rekey-security-migration`):
   - Update the `fedlink` flake input in `flake.nix` (and `flake.lock` if pinned).
   - Update `ui/testnet/fedlink/clover-pins.json`: `fedlinkRev`, `cloverRev`, `feed`, and `log`.
4. Confirm the gate passes:
   ```bash
   node --experimental-strip-types --test ui/tests/testnetFedlink.test.ts
   ```

---

## 5. Phase 2 — Pre-Publish Verification

Run all checks locally before merging the PR:

```bash
cargo test --manifest-path contract/Cargo.toml
cargo test --manifest-path log-contract/Cargo.toml
node --test attester/src/core.test.js attester/src/sweep.test.js attester/src/moderator.test.js attester/src/roomCrypto.test.js
npm --prefix ui test
npm --prefix ui run build
npm --prefix ui run cli:build
```

Verify the `fdev` website key before publishing (must match `Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw`):

```bash
fdev website list
# Expect: radica  Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw
```

Verify untouched invariants:

```bash
git diff origin/master --stat -- \
  ui/src/wasm/media.wasm ui/src/wasm/identity.wasm ui/src/wasm/ante-delegate.wasm ui/src/wasm/ghostkey.wasm \
  delegate/ ui/src/whoiam.ts package.json
# Must produce no output
```

---

## 6. Phase 3 — Deploy Day (Coordinated Rollout)

1. **Merge the PR** (`feat/contract-rekey-security-migration`) into `master` (only after Phase 1 and Phase 2 are all green).
2. **Publish Radica's web container** (same address `Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw`):
   - Recommended: trigger the **`Publish to Freenet`** GitHub Action (`.github/workflows/freenet-publish.yml`) on `master` or push a `v*` tag.
   - Or manually: `npm run freenet:update` (never `fdev website init`).
3. **Redeploy backend services** from the merged commit (so they pick up the new `ui/src/wasm/{contract,log}.wasm`, `ui/src/legacy.ts`, and `shared/legacyFilter.js`):
   - `attester` (now also includes `"notices"` in `OWNED_LOGS`, probes legacy `people` alongside `directory`, and sanitizes pushed legacy logs)
   - `bridge-matrix`
   - `bridge-telegram`
   - `archive`
4. **Deploy updated `fedlink` and re-point its Radica source** (see [`docs/SELF-HOSTING.md` §7](SELF-HOSTING.md#7-fedlink-mastodon-and-the-fediverse)):
   ```bash
   npm ci --prefix ui && npm run fedlink:setup
   # Adds/updates source "radica" -> C1YAvpMCrMzAwKYdzFyaVF5nZTuGF1Y2nt1kgXPGgUP2
   ```
5. **Monitor attester sweep logs** until public logs and known feeds have carried forward cleanly:
   - Watch `[sweep]` lines in `attester` logs for errors, unexpected rejections, or stalls.
6. **Release updated clients:**
   - Desktop (`Radica Desktop` / `Radica Messenger`)
   - Android APKs
   - Terminal chat (`ui/cli`)

---

## 7. Phase 4 — Post-Migration & Carry-Forward Notes

1. Once the rollout and sweep settle, sign in as `RADICA_MAINTAINER` on the new version, open **Identity → Access & backup**, and click **Clear banner** (`#id-notice-clear-btn`).
2. **User action:** ask users (already noted in `ui/src/updates.ts`) to **open their direct messages and rooms once** after updating so each conversation's legacy log carries forward into `log.wasm` v4.
3. **Expected filtered records:**
   - Pre-`2026-11-20` non-owner legacy v1 log entries (`v == None`) are dropped during carry-forward (`FDA-R-03`).
   - Legacy feed comments and likes without owner-binding/PoW (`v != 3`) are dropped during carry-forward (`FDA-R-05`).
   - Non-participant entries in `dm/*` logs are dropped (`FDA-R-06` / `TASK-066`).
   - Future-dated non-owner entries (`ts > now + MAX_SKEW_MS`) are pruned (`FDA-R-02`).
   - If a user's browser/app ever lost local state, they can restore their Phase 0 State Backup under **Identity → Access & backup → Restore backup**.
