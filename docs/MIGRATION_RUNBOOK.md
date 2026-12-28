# Contract Re-Key Migration Runbook (TASK-148)

Coordinated rollout procedure for Radica's **`contract.wasm` v5** and **`log.wasm` v4** security migration (`TASK-148`), bundling `TASK-066`, `FDA-R-02`, `FDA-R-03`, `FDA-R-05`, `FDA-R-06`, `FDA-R-08`, `FDA-R-04` doc fix, and strict delegated signature verification.

> **Do not change Radica's web container address.**
> Always publish updates to `Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw` via the `Publish to Freenet` workflow or `npm run freenet:update` — **never** `fdev website init` or `freenet:publish` on a new key.

---

## 1. Hashes & Contract IDs

Built with `rustc 1.100.0 (0ef1bc386 2026-11-09)`. The hashes depend on the path of cargo's home, which was `/opt/cargo`. To get the same files byte for byte from any machine (checked 2026-12-28):

```bash
rustup toolchain install 1.100.0 --profile minimal -t wasm32-unknown-unknown
for c in contract log-contract; do
  (cd $c && RUSTFLAGS="--remap-path-prefix ${CARGO_HOME:-$HOME/.cargo}=/opt/cargo" \
    cargo +1.100.0 build --locked --release --target wasm32-unknown-unknown)
done
cmp contract/target/wasm32-unknown-unknown/release/radica_contract.wasm ui/src/wasm/contract.wasm &&
  cmp log-contract/target/wasm32-unknown-unknown/release/radica_log_contract.wasm ui/src/wasm/log.wasm && echo identical
```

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

## 3. Phase 0 — Pre-Migration Notice (≥ 3 Days Before Deploy) — *Active (2026-12-27)*

Using the **current** published Radica while signed in as `RADICA_MAINTAINER`:

1. Open **Identity → Access & backup** (`#identity-state-backup-section`).
2. Click **Announce migration** (`#id-notice-announce-btn`) to publish a signed `migration_notice` on `notices/<RADICA_MAINTAINER>` (`TASK-067`).
3. Give users at least **3 days** to see the banner and click **Download backup** (exports a per-persona State Backup JSON).

---

## 4. Phase 1 — External Fediverse Bump (`clover-extract` & `fedlink`) — *Completed (2026-12-27)*

Completed via:
- `free-network/clover-search#3` merged at `9662201c68bcb315b26769b1f409706dfe621f8f` (base `feat/radica-app-path`: v5/v4 hashes, `directory` `C1YAvpMCrMzAwKYdzFyaVF5nZTuGF1Y2nt1kgXPGgUP2`, stable v3 `item_key_feed_id_in`).
- `free-network/fedlink#3` merged at `e966aa957e4890829a2558e74dbeb3dd85d37aeb` (pinned `clover-extract` to `9662201c68bcb315b26769b1f409706dfe621f8f`, `[v5, v4]` reads with v3 item keys, `extract_feed_edited_in(app_path, ...)`).
- Updated `flake.nix`, `flake.lock`, and `ui/testnet/fedlink/clover-pins.json` in `scobru/radica#594`.

Confirm the gate passes:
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
  delegate/ ui/src/whoiam.ts
# Must produce no output
git diff origin/master -- package.json
# Must show only the four added `legacy:*` scripts (section 5.1)
```

### 5.1 Capture the old public records (`TASK-154`) — *Completed (2026-12-28)*

> **Already done, nothing to repeat for the release.** The copy is published as `CKP3cxDoyngtJbWmpfdMmDkuwWTydM6tDrcPUCrcqeGB`, read back identical through the public gateway, and its key is in `ui/freenet-assets.json` and in Liliput's PR. The steps below record how it was made. From now on change it only with `npm run legacy:update` (section 7.4); `radica-legacy` exists, so there is no `fdev website init` to run.

v5 / v4 refuse old-format comments, likes and log entries. Radica and Liliput show the public ones from a fixed, read-only copy in a web container of its own, `radica-legacy`. Make it **before publishing** (and as late as possible), from a checkout of the PR, with your own node running (Node 22 or newer, also on Windows):

```bash
npm ci --ignore-scripts --prefix attester
npm ci --ignore-scripts --prefix ui
npm run legacy:snapshot
```

It only reads (GET requests), a few people at a time, and can take 15 minutes or more: a contract that does not answer is asked 3 times, 20 s each. `FREENET_WS` changes the node address.

1. Read the output. It prints totals only. `NOT REACHED` counts the feeds and reaction logs without an answer: what they hold is not in the copy. If it is much more than before, run it again; every run replaces the whole file. If a shared log or your blocklist does not answer, it stops and leaves the file as it was.
2. The file is `ui/legacy-snapshot.json`. **Never commit it** (git ignores it): the repository is public and its history is permanent. It holds people's comments, likes and signatures; a sign-in certificate in it can name the address of the node its owner used. Keep it: `--prune` starts from it.
3. Left out: everything by people you block (except the communities they created or moderate, or anyone could take their names), what you reported, edits of deleted posts, and private data (rooms, direct messages, inboxes, mail, devices are never read).
4. Publish it (a certificate that names a person's node is taken out first; the others stay, or nobody could check a Viso signature):
   ```bash
   fdev website init radica-legacy
   npm run legacy:publish   # prints the radica-legacy contract key
   ```
   Back up the `radica-legacy` key as you do the others: without it nobody can be taken out of the copy.
5. Put the contract key in `ui/freenet-assets.json` (`"legacyKey"`) in this PR and in `LEGACY_KEY` (`engine/legacy.js`, then `npm run build` in `engine/`) in Liliput's, commit both, and run the checks above again. Without it Radica is not released: the split script and, on a `v*` tag, the app builds stop.

Do not run the full capture again after publishing: use `--prune` (section 7.4).

---

## 6. Phase 3 — Deploy Day (Coordinated Rollout)

1. **Merge the PR** (`feat/contract-rekey-security-migration`) into `master` (only after Phase 1 and Phase 2 are all green).
2. The migration entry in `ui/src/updates.ts` is dated 2026-12-30: change it if you publish on another day. Then **publish Radica's web container** (same address `Ex88TLL48HQPA6CuYQuhc2zKFjcEdUeHbreNBrfVL2Sw`):
   - Recommended: GitHub → Actions → **Publish to Freenet** → **Run workflow** on `master` (`.github/workflows/freenet-publish.yml`).
   - Do not push a `v*` tag for this step: it also starts `desktop.yml`, which builds the desktop and Android apps and releases them, before steps 3 to 5 are done. Push the tag at step 6.
   - Or manually: `npm run freenet:update` (never `fdev website init`).
3. **Redeploy backend services** from the merged commit (so they pick up the new `ui/src/wasm/{contract,log}.wasm`, `ui/src/legacy.ts`, and `shared/legacyFilter.js`):
   - `attester` (now also includes `"notices"` in `OWNED_LOGS`, probes legacy `people` alongside `directory`, and sanitizes pushed legacy logs)
   - `bridge-matrix`
   - `bridge-telegram`
   - `archive`
4. **Deploy updated `fedlink`, then re-point its Radica source** (your own bridge: see [`docs/SELF-HOSTING.md` §7](SELF-HOSTING.md#7-fedlink-mastodon-and-the-fediverse)):
   ```bash
   npm ci --prefix ui && npm run fedlink:setup
   # Adds/updates source "radica" -> C1YAvpMCrMzAwKYdzFyaVF5nZTuGF1Y2nt1kgXPGgUP2
   ```
   The default bridge, `freenet-fedlink.com`, is updated by whoever has access to its server:
   - Follow "Update procedure" in fedlink's [`fedlink-update` skill](https://github.com/scobru/fedlink/blob/trunk/.agents/skills/fedlink-update/SKILL.md). Production is built from `free-network/fedlink` `trunk`, not from the `scobru/fedlink` fork; the merge of section 4 is there, but merging does not deploy it.
   - Its admin API listens on `127.0.0.1:9100`, not on the script's default 8081, and the script only talks to `127.0.0.1`. Run it where that port is reachable (on the server, or through a tunnel to it): `npm run fedlink:setup -- --admin-port 9100`.
5. **Monitor attester sweep logs** until public logs and known feeds have carried forward cleanly:
   - Watch `[sweep]` lines in `attester` logs for errors, unexpected rejections, or stalls.
6. **Release updated clients:**
   - Desktop (`Radica Desktop` / `Radica Messenger`) and Android APKs: push the `v*` tag (`v` plus the version in `package.json`). It also publishes the web app again, from the tagged commit.
   - Terminal chat (`ui/cli`)
   - Liliput: merge and release [`scobru/liliput#65`](https://github.com/scobru/liliput/pull/65) right after Radica is published, never before (it pins these contract hashes and ships the wasm files)

---

## 7. Phase 4 — Post-Migration & Carry-Forward Notes

1. Once the rollout and sweep settle, sign in as `RADICA_MAINTAINER` on the new version, open **Identity → Access & backup**, and click **Clear banner** (`#id-notice-clear-btn`).
2. **User action:** ask users (already noted in `ui/src/updates.ts`) to **open their direct messages and rooms once** after updating so each conversation's legacy log carries forward into `log.wasm` v4.
3. **Expected filtered records:**
   - Pre-`2026-11-20` non-owner legacy v1 log entries (`v == None`) are dropped during carry-forward (`FDA-R-03`), and so are legacy feed comments and likes without owner-binding/PoW (`v != 3`, `FDA-R-05`). Radica still shows the public ones from its copy (section 5.1), read only. Liliput shows the old comments and likes from the same container. The archive and the attester do not have it.
   - Old entries of **direct messages and rooms** (`v == None`, before 2026-11-20; the descriptor of an old room and its members' keys among them) are not in the copy and do not move. Radica reads them from the earlier contracts (`ui/src/oldChats.ts`), read only, for as long as nodes keep those. The Matrix and Telegram bridges do not: an old room whose creator never invited or changed anyone since then needs its creator to invite someone or add the bridge again, which writes the descriptor in the new format. Liliput's handling of them was not checked.
   - Non-participant entries in `dm/*` logs are dropped (`FDA-R-06` / `TASK-066`).
   - Future-dated non-owner entries (`ts > now + MAX_SKEW_MS`) are pruned (`FDA-R-02`).
   - Delegated (Viso `cert`) records with a small-order app key or signature R, the owner's own included, and records with a `nonce` or `cert.ts` over 2^53-1 are dropped (`TASK-153`): v5 / v4 would refuse the whole state for one of them. Normal clients never write these.
   - If a user's browser/app ever lost local state, they can restore their Phase 0 State Backup under **Identity → Access & backup → Restore backup**. A backup does not bring the dropped records above back to the network: the new contracts refuse them from there too.
4. **Removing people's old records from the copy (`TASK-154`).** Anyone can press **Remove my old public records** in **Identity → Access & backup**: every Radica then hides them at once. Now and then, and when someone asks you, take them out of the published copy too. It needs no release of Radica or Liliput:
   ```bash
   npm run legacy:snapshot -- --prune
   npm run legacy:update
   ```
   - Post edits and the running of communities (creation, moderators, bans, removals) stay. If someone asks you to remove those as well, add `--remove <64-hex public key>` (repeatable): it takes out everything of theirs.
   - `--remove` of a community's creator **frees its name**: anyone can create it again and own it. Of a moderator, it undoes their bans and removals; of anyone, their edited posts go back to the first text.
   - Someone who lost their key cannot press the button, and you have no proof that a request to you is really theirs.
   - Neither reaches copies that others already downloaded, and a node may keep the earlier version for a while.
   - If the new `post-edits` log cannot be read, `--prune` stops and changes nothing. Before publishing, use `npm run legacy:snapshot -- --remove <key>` instead (a full capture without that person).

---

## 8. If Something Goes Wrong

**Before the web container is published (section 6, step 2):** nothing has moved. Revert the merge on `master` and stop.

**After it is published, fix forward.** Do not publish the previous build again: it only knows feed v4 / log v3, so whatever people wrote since the migration (posts, messages, follows) would disappear from view. Nothing is lost at the old keys: the carry-forward copies, it never deletes, so a client fix can read them again for as long as nodes keep them.

Hold the next steps (backend services, `fedlink`, app releases) and fix first when:
- `[sweep]` in the attester logs reports ids `to retry` on pass after pass: after 3 failed tries an id is settled without being carried.
- the browser console shows `Could not carry … forward from an earlier contract` for a feed or log that worked before.
- new posts, comments or messages are refused by the node.

What to change:
- **UI, filter or attester bug:** fix it and publish the web container again at the same address, with the same wasm files. An id that failed in the UI is retried on the next read. For ids settled too early, bump `PROBED` in `ui/src/network.ts` and the `swept-r2-` file name in `attester/src/main.js`, so everything is looked up again.
- **Contract bug:** build new wasm files and treat it as one more generation: v5 / v4 move to the front of `LEGACY` in `ui/src/legacy.ts` and the data is carried forward again. The external pins (Fediverse, Liliput) need the new hashes as well.

**Going back to v4 / v3 for good** is the same work as a new generation, not a revert: the old wasm files become `CURRENT`, v5 / v4 go into `LEGACY`, the slices in `legacyFor` are adjusted, and `PROBED` and the sweep file name are bumped, because browsers and the attester already hold "done" marks for the old hashes. This path has not been tested.
