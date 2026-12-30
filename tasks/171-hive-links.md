# TASK-171: link Radica's Hive repository beside GitHub

## Context & Goal
Maintainer request (2026-12-30): show the Hive repository (kept in step by TASK-170) next to the GitHub link, in the app
too (What's New window, News and Ecosystem tabs).

## Reality check
- The app names its source in two places: the What's New header (`ui/index.html`) and Support Radica, Transparency
  (`supportPageHtml`). Hive must open on the reader's own node, so both links use `nodeOrigin()`.

## Tasks
- [x] [core] `hiveRepoUrl` in `ui/src/ecosystem.ts`
- [x] [ui] both links, the title in the 5 languages, `updates.ts`, README
- [x] [test] `ui/tests/ecosystem.test.ts`, build, screenshot, `CHANGELOG.md`

## Status
🟢 DONE (2026-12-30)
