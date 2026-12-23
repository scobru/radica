# TASK-133: one app list shared with Liliput

## Context & Goal
Maintainer request (2026-12-23): Radica (Apps, ecosystem list) and Liliput (Freenet) each keep their own list of Freenet
apps; have one source of truth so they stay in sync. The source is `apps.json` in `scobru/radica-apps`; Liliput already
reads a copy of it (liliput PR 57).

## Requirements
- `ui/src/apps.json` (already copied, byte for byte) replaces the hand-written `ECOSYSTEM` entries. Never edited here.
- `ui/src/ecosystem.ts` builds `ECOSYSTEM` from it (`label` → `launcherLabel`; no `repo` → `""`; no `what` → `"Freenet app"`),
  leaves out `id: "radica"`, and adds what only Radica knows from a small table by `id`: `icon`, `builtInBtn`, `category`.
  An app not in the table is `affiliated` with an icon by `group`. Adding an app to the JSON needs no code change.
- The 23 apps already listed stay exactly as they are (same fields, order, `appId`, so saved pins hold); 7 apps that only Liliput
  had appear before Liliput: Ghostkey Vault, Fora, FreePinion, Contracts Radar, FreeSwap, Mecenate, Distant Worlds.
- Viso keeps `VISO_KEY` (`whoiam.ts`), which the testnet build overrides.
- Keys used by Radica's own code stay in their modules (`freetunes.ts`, `orto.ts`, …); a test fails if one differs from the list.
  `*_SITE` constants in `ecosystem.ts` that nothing uses any more go.
- The list also ends up in the esbuild CLI bundle or the Node tests if they import `ecosystem.ts`: the JSON import must work in
  Vite, tsc and `node --experimental-strip-types`.
- `.github/workflows/sync-apps.yml`: as Liliput's, daily and by hand; checks out `scobru/radica-apps`, runs its `check.mjs`, copies the
  list, runs `ui/tests/ecosystem.test.ts`, opens or updates a pull request to `master`. No fetch at run time: the node's CSP
  allows only its own origin (`docs/STACK.md`), and it would show readers' IP addresses to GitHub.
- `updates.ts`, `CHANGELOG.md`, `README.md`, `CONTEXT.md` entries. No user-generated content, so no moderation work.

## Reality check (2026-12-23)
Nothing shipped yet; the design holds. Checked on a scratch copy of `ui/`:
- `apps.json` against today's `ECOSYSTEM`: 23 of 23 match in name, `what`, key, repo, author, group, label, web and order. The 7 new
  ones plus `radica` are the only extras. The copy equals `radica-apps/apps.json`.
- `import list from "./apps.json" with { type: "json" }` works in Node 22 (strip-types), `tsc` (no `tsconfig` change), Vite and
  esbuild. Without the `with`, Node refuses it. Today the CLI does not import `ecosystem.ts`; only `main.ts` and the test do.
- Used outside `ecosystem.ts`: only `CLOVER_SEARCH_SITE` (`main.ts`); it stays. `ORTO_SITE` is a second copy of the one in `orto.ts`.

Gaps in the requirements, settled here:
- `ecosystem.test.ts` pins values the list now owns (Liliput last, keys, authors, labels). An app added after Liliput would turn the
  sync red, against "adding an app needs no code change". Those asserts go; only rules and Radica's own keys stay tested.
  "The 23 stay exactly as they are" is therefore a one-off check, not a committed snapshot.
- If the test ran before the pull request, a changed key of an integrated app (e.g. FreeTunes) would leave a red run and nothing to
  fix it on. The sync opens the pull request first, then runs the test: the run is red and the constant is fixed on that branch.
- A pull request opened with `GITHUB_TOKEN` does not start CI, and `nodejs.yml` has no `workflow_dispatch`: add it.
- Someone who already added one of the 7 by hand (**+ Add site**) would see it twice, both with the same pin: hide the custom tile.

## Plan
**`ui/src/ecosystem.ts`**
- Import the JSON; drop the `*_REPO` and unused `*_SITE` imports, constants and re-exports (`FREEHOLE_*`, `WORMHOLE_*`, `FREETREE_*`,
  `AULA_SITE`, `HIVE_SITE`, `ATLAS_SITE`, `FOLIO_SITE`, `CLOVER_READER_SITE`, `FEDLINK_WEB`, `FEDLINK_PORTAL_SITE`). `ORTO_SITE` comes from `orto.ts`.
- One table by `id`, `{ icon, category?, builtInBtn? }`, with today's values. Category defaults to `affiliated`. `integrated`: freenet-mail,
  viso, freetunes, freepolls, freenames, delta, orto, asocial, fishermans-horizon, freehole, freetree, folio.
- Default icon by group: communication `messageSquare`, media `image`, tools `layers`, identity `shield`.
- `ECOSYSTEM` = the list without `radica`, in list order, mapped to `EcosystemApp`. Leave absent fields out (no `author: undefined`),
  and do not carry `id` or `label` over. `viso` takes `VISO_KEY`.
- `EcosystemApp`, `appId`, `LAUNCHER_APPS`, `hrefOf` do not change.

**`.github/workflows/sync-apps.yml`**: Liliput's, with base `master`, path `ui/src/apps.json`, dispatch of `nodejs.yml`. After the pull request:
`npm ci --ignore-scripts --prefix ui`, then the ecosystem test. **`nodejs.yml`**: `workflow_dispatch:` under `on:`.

**`ui/src/main.ts`** (`renderAppsLauncher`): leave out custom apps whose key is in `ECOSYSTEM`; the saved record is not touched.

**Data, contracts, moderation**: no wire or storage change, old pins stay valid. No user-generated content, so none of the 3 layers apply.
**`CONTEXT.md`**: "Shared app list" added, Apps Launcher Catalog line updated (done with this plan).

## Tasks
- [x] [core] core-1: `ui/src/ecosystem.ts` built from `apps.json`, as in the Plan
- [x] [core] core-2: `.github/workflows/sync-apps.yml`, and `workflow_dispatch` in `nodejs.yml`
- [x] [ui] ui-1: `main.ts` hides a custom tile already in the list; `updates.ts` entry; the 7 new apps in `#guide-modal`'s Apps Launcher section (Liliput still last)
- [x] [test] test-1 (after: core-1): `ui/tests/ecosystem.test.ts`: remove asserts on values the list owns. Add: `radica` left out, defaults for an app
  outside the table, `appId`s unique, and each key constant equals its entry (`FREENET_MAIL_CONTAINER_KEY`,
  `VISO_KEY`, `FREETUNES_SITE`, `FREEPOLLS_SITE`, `FREENAMES_KEY`, `DELTA_WEB`, `ORTO_SITE`, `ASOCIAL_SITE`, `FH_SITE`, `FREEHOLE_SITE`, `FREETREE_SITE`,
  `CLOVER_SEARCH_SITE`, `RADICA_APP_PATH`, `GHOSTKEYS_VAULT`)
- [x] [test] test-2 (after: core-1): one-off, not committed: the 23 entries from `git show HEAD:ui/src/ecosystem.ts` deep-equal the new ones, same order, same `appId`
  > run by the builder: passed
- [x] [test] test-3 (after: core-2, ui-1, test-1): `npm test`, `npm run build`, `npm --prefix ui run cli:build`; `CHANGELOG.md`, `README.md` (source of the list); close the spec

Before the sync can work (maintainer, on GitHub): `radica-apps` public with `apps.json` and `check.mjs` on `main`, and in Radica's Settings, Actions,
General, **Allow GitHub Actions to create and approve pull requests**.

## Status
🟢 DONE (2026-12-23)
