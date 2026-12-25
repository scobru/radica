# TASK-139: a translation pack that did not load is tried again

**Status:** 🟢 DONE (2026-12-25)

## Reality check (2026-12-25)
Still true, and reproduced with a throwaway Node script (fake worker and `fetch`, gateway page, it/es/de published): with
Italian's `registry.json` answering 504 and the others fine, it→en fails with "No model available…"; with Italian answering
again, it→en still fails, and so does en→it, never asked before. Two caches keep it: `backing.registry` (reread only when
`registryLangs()` changes, which on the gateway it never does) and the library's `models` map, which keeps rejected lookups.
- A model file whose download rejects is already retried: the library drops it from its `buffers` map on failure. In a
  browser an HTTP error page also rejects, by the integrity hash. Nothing to do.
- Not in this task: if the engine's worker itself fails to start, the library never frees its place and the translation
  waits forever (seen in its code, not reproduced).
- Nothing to republish: as of 2026-12-25 the maintainer's node serves the Italian container's `registry.json`, with `iten` and
  `enit`.

## Context & Goal
Maintainer report (2026-12-25): the composer's 🌐 menu answers "Could not translate: No model available to translate from
'it' to 'en'". Italian has models (`iten`, `enit`) and its container is in `ui/freenet-assets.json`.

On the gateway `loadRegistry` (`ui/src/translate.ts`) reads `registry.json` of every published language and silently skips
one whose request fails (a node that has not fetched that container yet). If at least one other language answered, the
incomplete list is kept for the whole page session, by our `translator`/`backing` and by the library's `models` map, which
also caches the failed lookup. So one slow answer breaks that language until a reload, with a message that hides the reason.

## Requirements
- A language whose `registry.json` did not load is asked for again at the next Translate, without a page reload.
- One language failing or being slow does not affect a translation that does not need it.
- The error says which language's models could not be loaded from the node and that it can be tried again.
- Custom domain and dev server behaviour unchanged. No contract, wire or storage change.

## Plan
Only `ui/src/translate.ts`. Load the registry per language, before the translator is asked, so the library never looks up
(and never caches a failure for) a language that is not loaded. No clearing of the library's `models` map is needed.

- `models: Registry`: one module-level array, filled as languages load. `RadicaBacking.loadModelRegistery()` returns this
  same array; the library reads it again on every lookup, so later languages are seen.
- `loadLang(l)`: a `Map` of promises per language, the entry deleted on failure. Two translations at once share one request;
  a failure is asked for again next time. It replaces `loadRegistry` and keeps its URL rules (gateway container, custom
  domain `blob:` URLs, dev server folder), the `LANGS` filter and the skip of a pair with a missing file.
- Not loaded = request rejected, HTTP error, not JSON (the dev server answers with the app's page), or no usable pair.
- `translateText`: after the `ensureHeavy` loop, `Promise.all` of `loadLang` for from/to, without `en` and without a language
  not in `availableLangs()` (not published: it can still come from the browser's guess, and keeps the library's message,
  since "try again" would be wrong).
- Remove `registryLangs`, `registryRead`, `backing` and the reread in `getTranslator`.
- Errors (the callers prepend "Could not translate: "):
  - gateway and custom domain: `the ${LANGS[l]} models could not be loaded from the Freenet node. Try again in a moment.`
  - dev server: `no ${LANGS[l]} models here: run node ui/scripts/fetch-translation-models.mjs ${l}`

A prototype of this passed the script above, the pair it→es with es failing then back, two translations at once, and the
existing `translate.test.ts`. No contract, wire or storage change. Moderation: no new content is shown, nothing to add.
No new `CONTEXT.md` term, no guide change (same feature, same steps).

## Tasks
- [x] [core] core-1: `ui/src/translate.ts` as in the plan; update the comments that describe the old registry reading.
- [x] [ui] ui-1: `ui/src/updates.ts` entry (fix): a language that did not load is tried again at the next Translate, no reload; the message names it.
- [x] [test] test-1: `ui/tests/translate.test.ts`, gateway page with a fake `Worker` (set `globalThis.window.Worker` before the library is imported) and `fetch`: 504, rejected request, HTML answer and `{}` each give the error naming the language, then work once it answers; en→it works too; es→en works, and asks nothing of Italian, while Italian is down; it→es with es down, then back; two at once make one request per language; a model file that rejects is retried; dev server hint. Existing custom domain tests unchanged, plus one successful translation there (`blob:` registry; the `lang-it` fixture in `webContainerFixtures.ts` is `{}` and needs a pair with files). after: core-1
- [x] [test] test-2: `npm test`, `npm run build`, `CHANGELOG.md`; close the spec and its `ISSUES.md` row. after: ui-1, test-1
