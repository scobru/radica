# TASK-086: Clover Reader in Apps

## Context & Goal
Maintainer request, 2026-12-10: list Clover Reader (feed reader, free-network/clover-reader) in the Apps launcher,
among clover's apps.

## Requirements
1. Entry in `ECOSYSTEM` (`ui/src/ecosystem.ts`), `by clover`, like Clover Search.
2. Opens on the reader's node: site key `74GCZ122m8rqodD3NH66jQk6gwYiCQHX9p8H2sfUw2us` (given by the maintainer, same as the repo README).
3. Repo: https://github.com/free-network/clover-reader
4. Docs: `updates.ts`, `#guide-modal` (Apps list), CHANGELOG, README.

## Status
🟢 DONE (2026-12-10)

## Reality check (2026-12-10)
Still to do: no Clover Reader in code or docs. Site key matches the repo README (a Freenet web app, feed reader; follows Freenet website feeds, feed contracts, Freebird, River, Radica, asocial; sign-in via Viso). No `rss` icon in `icons.ts`: use `radio`, add none. `group` has no effect in `main.ts`.

## Plan
- `ui/src/ecosystem.ts`: `export const CLOVER_READER_SITE` (key from Requirements 2) and one `ECOSYSTEM` entry right after Clover Search: `name: "Clover Reader"`, `launcherLabel: "Feed Reader"`, `what: "feed reader for Freenet sites and feeds, Radica included"`, `repo` from Requirements 3, `author: "by clover"`, `category: "affiliated"`, `group: "tools"`, `icon: "radio"`. Launcher, footer and Ecosystem card pick it up on their own.
- Docs: `updates.ts` (2026-12-10), the `#guide-modal` "Apps Launcher" app list (`ui/index.html`), CHANGELOG (current 5.8.0 block), README "Freenet Companion Ecosystem" list.
- No data, signed-message or contract change. Moderation: not applicable, a plain link; Radica shows no content from it. No new `CONTEXT.md` term.

## Tasks
- [x] [core] core-1: add `CLOVER_READER_SITE` and the entry in `ui/src/ecosystem.ts` as in Plan.
- [x] [ui] ui-1: entry at top of `UPDATES` in `ui/src/updates.ts`; name Clover Reader next to Clover Search in the Apps Launcher list of `#guide-modal`.
- [x] [test] test-1 (after: core-1, ui-1): in `ui/tests/ecosystem.test.ts` assert label, author, repo and `hrefOf` for Clover Reader (like the Clover Search block); `npm test`, `npm run build`; CHANGELOG, README; close spec and `ISSUES.md` row.
