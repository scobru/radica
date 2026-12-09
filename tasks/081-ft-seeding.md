# TASK-081: the attester seeds FreeTunes releases

## Context & Goal
The attester already reads the FreeTunes directory and every release state (`ftPass`, `attester/src/main.js`), but never the
audio: a release lists its MP3 slices (`meta.tracks[].chunks[].a`) and cover (`meta.cover.addr`) as separate chunk contracts.
Goal: with `FT_SEED=1` the attester's node also fetches those chunk contracts, so it holds the songs published in FreeTunes
(a backup copy, "seeding"). Not an availability guarantee: only the data on this node.

## Requirements
1. Off by default; `FT_SEED=1` turns it on (like `FT_CHECK`). Own pass, own poll (`FT_SEED_POLL_MS`), state in `data/ft-seed.json`.
2. Seeds only live releases (`liveReleases`: not removed, not blocked) and skips any release with an open `copyright` report
   in FreeTunes' `reports` contract.
3. A release is seeded once per version (`instance@ts`); a chunk that cannot be reached is retried on a later pass.
4. Disk ceiling: `FT_SEED_MAX_MB` (total) and `FT_SEED_PER_PASS` (releases per pass); stops cleanly at the ceiling.
5. The first step proves that the node keeps what the bot fetched (GET with `returnContractCode=false`, subscribe or not):
   if it does not, the pass uses the call that does. Result written in `## Reality check`.
6. Docs: `attester/README.md`, `CONTEXT.md`, `CHANGELOG.md`, `README.md`, `updates.ts` entry. No UI: no moderation layers
   (the bot creates no content and shows none).

## Reality check (2026-12-09)
Checked against `attester/src/main.js`, `attester/src/freetunes.js`, `ui/src/freetunes.ts`, `attester/node_modules/@freenetorg/freenet-stdlib` 0.4.0 and the local node (`freenet 0.2.174`).
- **Nothing shipped.** No `FT_SEED`, no `ft-seed.json`, no chunk reads in the attester. `ftPass` (`main.js` ~640) is the model: gated by `FT_CHECK`/`antSk`, called inline from the main loop on `FT_POLL_MS`, state in `data/freetunes.json`, per-release `mark = instance@ts`.
- **Layout is as the spec says.** A release state is `{ meta_json }`; `meta.tracks[].chunks[].a` and `meta.cover.addr` are chunk instance ids (`ui/src/freetunes.ts` `parseRelease`; ids are checked with `ID_RE`, base58 43-44 chars). `meta.deleted` is a tombstone. The UI also reads `meta.artist_avatar` (another chunk id): out of scope here (cover + audio only), noted. `trackTitles` (`freetunes.js`) cannot be reused: it keeps only titles, caps at `MAX_TRACKS` and drops untitled tracks, so seeding needs its own `releaseChunks`.
- **`getFt` is the right read** (`GetRequest(ContractKey.fromInstanceId(id), false, false)`; state is `r.state`, so sizes are free). It works without the code hash, which a chunk's id does not give us.
- **Copyright reports.** The `reports` contract state is `{ reports: { "<target>:<track>:<antPk>": { kind, ... } } }`, `target` = release instance (see `reportOf`/`reportDelta`). "Open" = any entry with `target === instance` and `kind === "copyright"`. The repo has no source for a dismissed/resolved flag in that contract (freetunes `reports/src/lib.rs` is not here), so a dismissed report may stay in the state: the pass then skips that release for good. Safe side, accepted. The bot's own `[AI]` MusicBrainz reports count too (FT_CHECK + FT_SEED together: matched songs are not seeded).
- **Req 5 cannot be settled from code.** `freenet-stdlib` (`GetRequest(key, fetchContract, subscribe, blockingSubscribe)`) is only the wire encoder, and freenet-core's source is not on this machine. What the evidence says: the node's `--help` describes a "unified hosting solver" that, **only once `--max-hosting-storage` is exceeded**, sheds "the lowest-value *unsubscribed* contracts" and reclaims their state. So (a) the node does host contract state, and (b) an unsubscribed one is the first to go under pressure; a subscription protects a copy. Whether a plain `GET(false, false)` makes the node host the contract at all (vs. only relaying and serving the answer) is not stated. Existing hints point the same way: `tasks/010` ("peers stop hosting state nobody requests" -> hosting follows requests), `tasks/030` (risk that a non-subscribed read is a cache), `CONTEXT.md` "My Circle Only" ("each fetched feed stays subscribed on the node", the UI reads with `subscribe=true`). Decision: ship with the call chosen by one probe (`[test]-1`, a manual script run on a real node); until it has run, the code defaults to the safe call `GetRequest(key, false, true)` (state returned, subscribed so it is kept), isolated in one constant so the probe result changes one line.
- **Not a UI feature, but it hosts content.** No Radica surface, so no layer 1/3. Layer 2 equivalent: only `liveReleases` (not removed, not blocked) and no open copyright report. Covers are not NSFW-scanned (the bot shows nothing; `imageScan.js` exists if wanted later): risk accepted, named in the README.
- **Loop hazard.** `ftPass` runs awaited inside the receipts loop (bounded by 300 lookups/day). A seed pass fetches hundreds of chunks (45 s timeout each), so it must run in the background like `sweepPass` (`void ...catch`, a `seeding` guard flag, stop when `api.closed`), never in the way of receipts.

## Plan
**Shape (follow `sweep.js` / `sweep()`: pure, injected `get`, tested without a node).**
- `attester/src/ftSeed.js` (new, [core]):
  - `releaseChunks(state)`: `{ cover?: id, chunks: id[] }` from the release state text (`meta_json`); `[]` for tombstone/garbage; every id checked against the same base58 43-44 rule as the UI; de-duplicated; no `MAX_TRACKS` cap beyond a sane total (e.g. 5000 ids).
  - `copyrightTargets(reportsText)`: `Set` of release instances with a `kind: "copyright"` entry (bad JSON -> empty set, but the caller treats a failed read as "do not seed this pass", never as "no reports").
  - `seedPass({ releases, reported, saved, limits, getState, getChunk, now })` -> `{ saved, fetched, bytes, stopped }`: walks `releases` (already newest first), skips `reported` and marks already in `saved.done`, at most `limits.perPass` releases attempted, `getChunk(id)` returns the byte size or throws; fetched chunks are recorded in `saved.chunks[id] = bytes` (so a retry or a chunk shared by two releases is not fetched or counted twice); a release enters `saved.done` only when all its chunks are in `saved.chunks`; stops cleanly (`stopped: "ceiling"`) before a fetch that would take `sum(saved.chunks)` over `limits.maxBytes`, then saves and returns. A failed chunk -> release left out of `done`, rest of its chunks still tried, retried next pass.
- `attester/src/main.js` (wiring only, [core], same owner as ftSeed.js): constants `FT_SEED`, `FT_SEED_POLL_MS` (default 60 min), `FT_SEED_MAX_MB` (default 2048), `FT_SEED_PER_PASS` (default 3); `ftSeedFile = data/ft-seed.json`; `seedChunk(api, id)` = `GetRequest(ContractKey.fromInstanceId(id), SEED_CODE, SEED_SUBSCRIBE)` through `withTimeout`, returns `r.state.length`; `ftSeedPass(api)`: read directory via `getFt`, `liveReleases`, read `FT_REPORTS` via `getFt` (failure: log and skip the pass), call `seedPass`, `writeJsonAtomic`. Called from the main loop as `if (FT_SEED && Date.now() >= seedNext && !seeding) void ftSeedPass(api).catch(...)`. Needs no `ante.key` (independent of `FT_CHECK`).
- `attester/src/freetunes.js`: untouched except exporting nothing new (keep `liveReleases`, `getFt` reuse). 

**Data / wire.** No signed message, no contract and no UI wire change; nothing for `legacy.ts`. New local file `data/ft-seed.json`: `{ done: ["<instance>@<ts>"], chunks: { "<id>": <bytes> } }`. Missing/corrupt file = start empty (re-GETs are harmless). An edited release (new `ts`) gets a new mark and only its new chunks are fetched.

**Ceiling.** `FT_SEED_MAX_MB` is the bot's tally of the state bytes it fetched (`chunks` sum), not the node's disk (which also holds feeds etc.); document that the node's own `--max-hosting-storage` / `--max-hosting-disk` must be at least that large, or the node sheds copies anyway.

**Moderation, 3 layers.** The bot creates and shows nothing, so layers 1 and 3 do not apply. Layer 2 equivalent = `liveReleases` + open copyright report skip, documented in `attester/README.md` with the cover-art caveat.

**CONTEXT.md.** Term **FreeTunes seeding** added to Moderation (done by the architect).

**Req 5 result handling.** `[test]-1` produces `attester/scripts/ft-seed-probe.js`: on a node with a data dir, for 4 GET shapes (code false/true x subscribe false/true) on 4 different chunk ids not yet held (taken from the live directory), it GETs the chunk, then lists the node's contract store (`--data-dir`) before/after and, after restarting the node cut off from the network (or with the chunk's peers unreachable), repeats a plain GET with a 10 s timeout: held = answers from disk. It prints a table; the maintainer runs it once (local node answers on 127.0.0.1:7509 here) and `[core]-3` sets `SEED_CODE` / `SEED_SUBSCRIBE` from it and writes the result under `## Reality check`.

## Tasks
- [ ] [core] core-1: `attester/src/ftSeed.js`: `releaseChunks`, `copyrightTargets`, `seedPass` as in Plan (pure, injected `getState`/`getChunk`, no `fs`, no `freenet-stdlib`).
- [ ] [core] core-2: `attester/src/main.js` wiring (after: core-1): env constants, `seedChunk` with `SEED_CODE = false`, `SEED_SUBSCRIBE = true` (one place, comment "decided by the ft-seed probe"), `ftSeedPass`, background call in the main loop with a `seeding` guard, `api.closed` check, `data/ft-seed.json` via `writeJsonAtomic`; startup log line `FreeTunes seeding on, up to N MB`.
- [ ] [core] core-3: `attester/README.md` section "FreeTunes seeding" (settings, what it is not: no availability guarantee, ceiling counts bot-fetched bytes, node hosting cap must be >= it, copyright skip, covers not scanned). After test-1: set `SEED_CODE` / `SEED_SUBSCRIBE` in `main.js` from the probe and record the result in the spec `## Reality check` (after: test-1).
- [x] [test] test-1: write `attester/scripts/ft-seed-probe.js` (manual, not in `npm test`): the 4-way GET probe described in Plan, prints which shapes leave the chunk on the node; the maintainer runs it against a real node and pastes the table under `## Reality check` (after: nothing, parallel to core).
  > done: three steps, `list` (read only) / `fetch --data-dir <dir>` / restart node offline / `verify` (see the script header). Only `list` was run (plain read-only GETs, 4 chunk ids printed); `fetch` and `verify` NOT run: they subscribe on the maintainer's node and need an offline restart. The `held offline` table is still to be produced by the maintainer.
- [ ] [test] test-2: `attester/src/ftSeed.test.js` (node:test, like `sweep.test.js`) (after: core-1): `releaseChunks` (cover + audio, dedupe, tombstone, bad ids, garbage); `copyrightTargets` (copyright only, other kinds ignored, garbage); `seedPass` with fakes: skips reported and done marks, honours `perPass`, stops at `maxBytes` without fetching past it and keeps what it fetched, a failing chunk leaves the release undone and the retry fetches only the missing chunks, a chunk shared by two releases is fetched and counted once, an edited release (new `ts`) fetches only new chunks.
- [ ] [ui] ui-1: `ui/src/updates.ts` entry on top, `2026-12-09`, plain words: Radica's helper node can keep a backup copy of the songs published in FreeTunes (opt-in for whoever runs the helper; not a guarantee they stay available). No `#guide-modal` section: no user-facing control (`index.html` untouched).
- [ ] [test] test-3: after core-1..3, ui-1, test-1/2: `CHANGELOG.md` entry, `README.md` (Ecosystem/Key Features: FreeTunes seeding by the attester), check `CONTEXT.md` term, run `cd attester && node --test src/` and `cd ui && npm test && npm run build`, confirm no `FT_SEED`-off behaviour change (default off: the loop never calls the pass), close the spec (`🟢 DONE`) and `ISSUES.md`.

## Status
🟡 IN_PROGRESS
