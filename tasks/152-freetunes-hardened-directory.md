# TASK-152: Switch FreeTunes directory reader to hardened contract

## Context & Goal
FreeTunes hardened its global `directory`, `labels`, and `reports` contracts in commit `17cf7b0` (FT-02/03/04). The release contract (`release.wasm`, code hash `0be267085ccf265ba82c0d5be27cf6c035b66a2cda6436375b13b7c6e5115ab7`) is unchanged, so existing audio and releases remain intact, while the public release directory moved to a new contract:

- **Old directory**: code hash `b743ada1ba4ca5d133781b227ec495bb5a2351f2e4c234d53f204aa03aaa1a2f`, 32-byte params `admin`, instance `EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr`
- **New directory**: code hash `bfac41f81231ffff06c43d52e23c00d88f94f5f08b094b1e3e5fcc9ae4caea03`, 64-byte params `admin || release_code_hash`, instance `HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw`

Update Radica's FreeTunes directory derivation and parser (`ui/src/freetunes.ts`, `attester/scripts/ft-seed-probe.js`) to read the hardened directory and honor `blocked.owners`.

## Requirements
- `ui/src/freetunes.ts` exports `FREETUNES_DIR_CODE_HASH = "bfac41f81231ffff06c43d52e23c00d88f94f5f08b094b1e3e5fcc9ae4caea03"` and `FREETUNES_RELEASE_CODE_HASH = "0be267085ccf265ba82c0d5be27cf6c035b66a2cda6436375b13b7c6e5115ab7"`.
- `freetunesDirKey()` derives the key from `FREETUNES_DIR_CODE_HASH` and 64-byte params `FREETUNES_DIR_ADMIN || FREETUNES_RELEASE_CODE_HASH`, producing instance ID `HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw`.
- `parseFreetunesDirectory(state)` drops releases whose owner persona (first 64 hex chars of `params`, case-insensitive) appears in `raw.blocked?.owners`.
- `attester/scripts/ft-seed-probe.js` defaults `DIRECTORY` to `"HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw"`.
- `#guide-modal` in `ui/index.html` already describes FreeTunes' release directory generically without hardcoding contract hashes, so no `#guide-modal` or `ui/src/locales/*/guide.ts` changes are required.
- Add a `"2026-12-28"` entry at the top of `UPDATES` in `ui/src/updates.ts` and update `CHANGELOG.md` and `CONTEXT.md`.
- Extend `ui/tests/freetunes.test.ts` to assert exact derived instance ID and `blocked.owners` filtering; run `npm test` and `npm run build` in `ui/`.

## Reality check (2026-12-28)
1. **Stale contract hash & 32-byte params confirmed**: `ui/src/freetunes.ts:16-17` still defines `FREETUNES_DIR_CODE_HASH = "b743ada1ba4ca5d133781b227ec495bb5a2351f2e4c234d53f204aa03aaa1a2f"` and has no `FREETUNES_RELEASE_CODE_HASH`; `freetunesDirKey()` (`ui/src/freetunes.ts:67-69`) passes only 32-byte `FREETUNES_DIR_ADMIN`, deriving `EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr`.
2. **Hardened hashes and derived ID verified against FreeTunes commit `17cf7b0`**:
   - `blake3(/home/antigravity/scobru/freetunes/ui/src/directory.wasm)` = `bfac41f81231ffff06c43d52e23c00d88f94f5f08b094b1e3e5fcc9ae4caea03` (matches).
   - `blake3(/home/antigravity/scobru/freetunes/ui/src/release.wasm)` = `0be267085ccf265ba82c0d5be27cf6c035b66a2cda6436375b13b7c6e5115ab7` (matches).
   - `keyOf(FREETUNES_DIR_CODE_HASH, [FREETUNES_DIR_ADMIN, FREETUNES_RELEASE_CODE_HASH]).encode()` = `HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw` (matches).
   - `freetunes/bot/src/main.js` in commit `17cf7b0` already switched `FT_DIRECTORY` to `HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw`.
3. **`blocked.owners` not yet filtered client-side**: `parseFreetunesDirectory(state)` (`ui/src/freetunes.ts:72-106`) only checks `raw.blocked?.list`, ignoring `raw.blocked?.owners` (introduced in FreeTunes `directory/src/lib.rs` under `ftb2`, where owners are 64-char hex pubkeys compared with `eq_ignore_ascii_case`).
4. **Probe script still defaults to old instance**: `attester/scripts/ft-seed-probe.js:23` still sets `DIRECTORY = env.FT_DIRECTORY || "EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr"`. (No other non-`graphify-out/` source or doc file references the old hash or instance ID.)
5. **Callers already reuse `freetunesDirKey()` / `parseFreetunesDirectory()`**: `ui/src/freenet.ts:1540-1550` (`freetunesDirectory()`) is the sole reader, feeding `freetunesArtist()` (`ui/src/freenet.ts:1572`), `ui/src/livingTree.ts:151`, `ui/src/main.ts:8603` (`musicPage.ts`), and `ui/src/freetunesRadio.ts:125` (via `filterFreetunesReleases` in `ui/src/audioPlayer.ts:116`). No caller changes are needed.
6. **`#guide-modal` and locales need no edit**: `ui/index.html:1996` (and translated `ui/src/locales/*/guide.ts`) already describe FreeTunes as "FreeTunes (release directory)" without contract hashes or instance IDs.
7. **Existing test gap**: `ui/tests/freetunes.test.ts:145-147` only checks `assert.ok(key.codePart())`, never asserting the derived instance ID or `blocked.owners` filtering.

## Plan
- **Reuse first**: extend existing `keyOf` (`ui/src/contractKey.ts`), `hexToBytes` (`ui/src/crypto.ts`), `FREETUNES_DIR_ADMIN`, `freetunesDirKey()`, and `parseFreetunesDirectory()` (`ui/src/freetunes.ts`). No caller changes in `ui/src/freenet.ts`, `ui/src/musicPage.ts`, `ui/src/freetunesRadio.ts`, `ui/src/audioPlayer.ts`, or `ui/src/livingTree.ts`.
- **Files touched** (disjoint ownership):
  - `[core]` `ui/src/freetunes.ts` — update `FREETUNES_DIR_CODE_HASH` to `bfac41f81231ffff06c43d52e23c00d88f94f5f08b094b1e3e5fcc9ae4caea03`, export `FREETUNES_RELEASE_CODE_HASH = "0be267085ccf265ba82c0d5be27cf6c035b66a2cda6436375b13b7c6e5115ab7"`, build 64-byte params `new Uint8Array([...hexToBytes(FREETUNES_DIR_ADMIN), ...hexToBytes(FREETUNES_RELEASE_CODE_HASH)])` in `freetunesDirKey()`, update the doc comment above `FREETUNES_DIR_ADMIN`, and drop releases whose `owner` (first 64 lowercase hex chars of `params`) matches any string in `raw.blocked?.owners` (lowercased) in `parseFreetunesDirectory(state)`.
  - `[core]` `attester/scripts/ft-seed-probe.js` — update default `DIRECTORY` on line 23 from `"EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr"` to `"HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw"`.
  - `[ui]` `ui/src/updates.ts` — add a `"2026-12-28"` entry at the top of `UPDATES` (user-facing: Radica now reads FreeTunes' hardened public release directory so Music, Radio, artist profiles, and the Living Tree stay current and honor blocked artist personas). Do **not** edit `ui/index.html` or `ui/src/locales/*/guide.ts`.
  - `[test]` `ui/tests/freetunes.test.ts` — assert `FREETUNES_DIR_CODE_HASH`, `FREETUNES_RELEASE_CODE_HASH`, `freetunesDirKey().encode() === "HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw"`, and `parseFreetunesDirectory` filtering `blocked.owners` (case-insensitive) alongside `blocked.list` while retaining non-blocked releases.
  - `[test]` `CHANGELOG.md` — add release entry under the current heading (leave `README.md` unchanged; FreeTunes integration is already documented generically).
  - `CONTEXT.md` (updated by architect) — add **FreeTunes release directory** entry under `## Moderation`.
- **Data shape / signed message changes**:
  - Read-only compatibility with FreeTunes' hardened `directory.wasm` (`HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw`, 64-byte params `admin || release_code_hash`).
  - `parseFreetunesDirectory` accepts optional `blocked.owners?: unknown[]` (contract signs `ftb2|<ts>|<list>|<owners>` in FreeTunes; Radica only reads the contract state and never signs/writes it).
  - No Radica contract, log, or `FtReleaseItem` shape changes.
- **Moderation (all 3 layers)**:
  1. **Layer 1 (local on-device)**: unchanged; FreeTunes track comments run `analyzeTextContent` / `maskProfanity` in `ui/src/musicPage.ts` respecting `maskBadWords`; directory entries are plain metadata (title/artist/cover contract ID).
  2. **Layer 2 (AI helper + trusted curator / WoT + contract blocklist)**: strengthened at directory parse time by enforcing `raw.blocked?.owners` (case-insensitive) alongside `raw.blocked?.list` and `e.removed === true`; existing `filterFreetunesReleases` (`ui/src/audioPlayer.ts:116`) continues dropping `hiddenAuthors` and `reportedTargets` (except own releases) for Music and FreeTunes Radio, and `ui/src/livingTree.ts:140` continues filtering `!isHiddenAuthor(r.owner)`.
  3. **Layer 3 (manual)**: unchanged; `ui/src/musicPage.ts` keeps **Report** (`reportRelease` / `reportComment`) and **Hide author** (`hideAuthor`).
- **New `CONTEXT.md` term**:
  - **FreeTunes release directory (`TASK-152`)** under `## Moderation`.

## Tasks
- [x] [core] core-1: In `ui/src/freetunes.ts`, update `FREETUNES_DIR_CODE_HASH` to `bfac41f81231ffff06c43d52e23c00d88f94f5f08b094b1e3e5fcc9ae4caea03`, export `FREETUNES_RELEASE_CODE_HASH = "0be267085ccf265ba82c0d5be27cf6c035b66a2cda6436375b13b7c6e5115ab7"`, derive `freetunesDirKey()` from 64-byte params `FREETUNES_DIR_ADMIN || FREETUNES_RELEASE_CODE_HASH`, and filter `raw.blocked?.owners` (case-insensitive) in `parseFreetunesDirectory`.
- [x] [core] core-2: In `attester/scripts/ft-seed-probe.js`, update default `DIRECTORY` to `"HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw"`.
- [x] [ui] ui-1: In `ui/src/updates.ts`, add a `"2026-12-28"` entry at the top of `UPDATES` covering the switch to FreeTunes' hardened public release directory and `blocked.owners` filtering (do not edit `ui/index.html` or `ui/src/locales/*/guide.ts`).
- [x] [test] test-1: In `ui/tests/freetunes.test.ts`, assert `FREETUNES_DIR_CODE_HASH`, `FREETUNES_RELEASE_CODE_HASH`, `freetunesDirKey().encode() === "HSd7J53cUMHhakraWyMhWgdPQo3wNhYb6Z4UNx67Bpw"`, and case-insensitive `blocked.owners` filtering in `parseFreetunesDirectory` alongside `blocked.list` (after: core-1).
- [x] [test] test-2: Run `npm test` and `npm run build` in `ui/`, verify no stale `EUaPiZR7q2yEbsi18Za8yUudza65G85HkVaQVBHQiRyr` / `b743ada1` refs remain outside `graphify-out/`, add `CHANGELOG.md` entry, verify `AGENTS.md` rules (`updates.ts`, generic `#guide-modal` left intact, `CONTEXT.md`, 3-layer moderation), and close `TASK-152` in spec and `ISSUES.md` (after: core-2, ui-1, test-1).

## Status
🟢 DONE (2026-12-28)
