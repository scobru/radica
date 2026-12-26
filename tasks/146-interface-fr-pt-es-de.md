# TASK-146: Multi-language UI infrastructure and French, Brazilian Portuguese, Spanish, and German localizations

**Status:** 🟢 DONE (2026-12-26)

## Context & Goal
Starting from the Italian localization shipped in PR #590 (`TASK-144`, merged at `91e9703`), Radica's interface needs to scale cleanly to multiple languages (*scelta, caricamento, peso*) and ship full interface + Guide translations (~3,596 unique texts each) for:
- **French** (`fr` — `Français`)
- **Brazilian Portuguese** (`pt` — `Português (Brasil)`, default `Intl` locale `pt-BR`)
- **Spanish** (`es` — `Español`)
- **German** (`de` — `Deutsch`)

This brings the interface to 6-language parity with `LANGS` in `ui/src/translate.ts` (`en, it, fr, pt, es, de`).

## Requirements
- Single source of truth `UI_LANGS` in `ui/src/i18n.ts` covering `en`, `de`, `es`, `fr`, `it`, `pt`.
- `resolveChoice` honours `navigator.languages` preference order with case/underscore-insensitive primary subtags (`pt-BR` -> `pt`, `ca-ES, es-ES` -> `es`, `en-GB, fr-FR` -> `en`, unknown -> `en`) and accepts region-tagged choices; `uiLocale()` returns the matching browser tag or `UI_LANGS[lang].locale` (`pt-BR` for `pt`).
- Parallel loading of `app` + `guide` chunks via `Promise.all` when `guideOpened` is true; deduplicated `loadGuide()` promise; `"en"` skips `loadCatalogue`.
- Build-time key compaction in `ui/vite.config.ts` (`localeCompactPlugin`, `apply: "build"`): source files stay readable `"English": "Translation"` literals for Node tests and dev server; production builds emit pure-leaf shared key chunks (`locale-keys-app`, `locale-keys-guide`) so English keys are not duplicated in every language chunk.
- Complete idiomatic translations for `fr`, `pt` (Brazilian), `es`, and `de` across all 9 catalogue files (`common`, `static`, `main`, `chat`, `messenger`, `feed`, `identity`, `pages`, `guide`).
- Preserve all invariants of `TASK-144`: signed/sent/stored/compared strings stay English; user content is never matched; HTML tags, `<`, `>`, ASCII `"`, and `{placeholder}` sets match the English keys; `fr`/`pt` plural `one` forms retain `{n}` whenever English `one` does (`Intl.PluralRules` maps `0` to `"one"` in both); German `requireIdentity` action fragments fit `"Melde dich an oder erstelle einen Schlüssel, um {action}."` with `zu` in place.
- Multi-language coverage in `ui/tests/i18n.test.ts`, `ui/tests/i18nSentText.test.ts`, `ui/tests/i18nBuild.test.ts`, and `ui/e2e/i18n.spec.ts`.
- Docs updated per `AGENTS.md`: `ui/src/updates.ts`, `#guide-modal` (+ `ui/src/locales/it/guide.ts`), `CHANGELOG.md`, `README.md`, `CONTEXT.md`.

## Out of scope
Additional languages beyond `fr`/`pt`/`es`/`de`, `updates.ts` translation, native Android/desktop shell strings, CLI translation, RTL layout, Slavic 3/4-form plurals (`one|few|many|other`).

## Reality check (2026-12-26)
Checked directly against `master` (`4c18150`, PR #590 merged at `91e9703`):
- **Key counts** (from `ui/src/locales/it/`): `common` 41, `static` 1,059, `main` 512, `chat` 409, `messenger` 264, `feed` 294, `identity` 418, `pages` 454, `guide` 274; merged `app` = **3,322** unique keys (122.3 KiB keys + 139.1 KiB Italian values), `guide` = **274** unique keys (71.8 KiB keys + 80.8 KiB Italian values); 3 keys shared between `app` and `guide` (`"Guide"`, `"How Radica works"`, `"🌱 Support Radica"`).
- **2-letter code constraint**: `apps/desktop/src/call.rs` (`fn language`, line 358) accepts only two ASCII lowercase letters (`len() == 2`), `ui/src/translate.ts` uses `"pt"`, and `ui/tests/i18n.test.ts` matches `/^locales\/\w+\/index\.ts$/`. Brazilian Portuguese therefore uses key `"pt"` with label `"Português (Brasil)"` and default `Intl` locale `"pt-BR"`.
- **`i18n.test.ts` single-map limitation**: lines 164–186 merge all files under `locales/` into one `italian` `Map`, so adding any second language immediately triggers `conflicting duplicate` errors. Line 51 also asserts `navigator.language = "fr-FR"` resolves to `"en"`.
- **Zero-plural rule (`Intl.PluralRules`)**: in Node 22 / V8, `fr` and `pt` (`pt-BR`) return `"one"` for `n = 0`, whereas `en`, `it`, `es`, `de` return `"other"`. Every `fr` and `pt` plural entry `"one|other"` whose English `one` contains `{n}` must retain `{n}` in `forms[0]`, or `0` renders `"un ..."` / `"um ..."`.
- **German `requireIdentity(action)` word order**: `ui/src/main.ts:250` renders `t("Sign in or create a key to {action}.", { action })`. All 35 `action` keys passed to `requireIdentity`/`needClient` must include `zu` in its German position inside `"Melde dich an oder erstelle einen Schlüssel, um {action}."`.
- **Bundle weight**: `ui/src/wasm/` is 3.3 MiB and `ui/public` non-heavy is 0.06 MiB; duplicating 194.1 KiB of English keys across 5 languages adds ~970 KiB uncompressed to `ui/dist`, `ui/dist-app`, `apps/desktop/build.rs`, and the Android APK. Build-time shared key-table chunks eliminate ~800 KiB.
- **No contract, wire-format, or stored-data changes**: `radica_ui_lang` stays a durable preference key; `call.rs` already forwards any two lowercase ASCII letters.

## Plan

### 1. Choice (*scelta*)
- `ui/src/i18n.ts`: export `UI_LANGS` (`en`, `de`, `es`, `fr`, `it`, `pt` with `{ label, locale }`, `pt` → `{ label: "Português (Brasil)", locale: "pt-BR" }`). Derive `UiLang` from `keyof typeof UI_LANGS`.
- `browserLocales()` returns `navigator.languages` (falling back to `[navigator.language]` if empty/missing). `baseOf(tag)` splits on `/[-_]/` and lowercases.
- `resolveChoice(choice)`: for explicit non-`"auto"` choice, check `baseOf(choice)` against `"en"` or `isTranslated`. Otherwise walk `browserLocales()` in order and return the first `baseOf(tag)` that is `"en"` or translated, else `"en"`.
- `uiLocale()`: return the first tag in `browserLocales()` whose `baseOf(tag) === lang`, else `UI_LANGS[lang].locale`.
- `ui/index.html`: `#ui-lang-select` lists `auto`, `de` (`Deutsch`), `en` (`English`), `es` (`Español`), `fr` (`Français`), `it` (`Italiano`), `pt` (`Português (Brasil)`, `lang="pt-BR"`), all language names with `translate="no"`.

### 2. Loading (*caricamento*)
- `loadCatalogue(l)` uses `Promise.all` to fetch `app()` and (when `guideOpened`) `guide()` concurrently. A guide load failure warns and still returns `app`.
- `loadGuide()` keeps an in-flight/completed `guideReady: Promise<void> | null` so concurrent callers await the same load, and skips `loadCatalogue` when `lang === "en"`.

### 3. Weight (*peso*)
- `ui/vite.config.ts`: add `localeCompactPlugin()` (`apply: "build"`):
  - Parses `ui/src/locales/<lang>/*.ts` via `ts.createSourceFile` (throws on non-string-literal properties).
  - Resolves `index.ts` relative imports in order and merges them; reads `guide.ts` directly.
  - Builds sorted `appKeys` and `guideKeys` unions across all languages.
  - Serves virtual pure-leaf modules `\0radica-locale-keys:app` and `\0radica-locale-keys:guide` (mapped in `manualChunks` to `"locale-keys-app"` and `"locale-keys-guide"`), exporting `pack(vals)` returning `Object.create(null)` populated for non-empty strings.
  - Compiles each `locales/<lang>/(index|guide).ts` into `import { pack } from "\0radica-locale-keys:<kind>"; export default pack([...]);`.
- Source `locales/<lang>/*.ts` files remain standard literal maps for Node tests, Vite dev server, and `cli/build.mjs` (which keeps `./locales/*` external).

### 4. Glossaries & register
Common invariant terms across all 4 new languages (matching `TASK-144` §9): post, feed, chat, mail, like, dislike, repost, thread, flair, community, handle, persona, follower, badge, bridge, backup, token, wallet, Moments, Reels, Tube, Greenhouse, Living Tree, Linfa, GhostKey, Viso (except where idiomatic translation is already established in `ui/src/locales/it/`, e.g. `Like`/`Dislike`/`Repost` as shown in each key).
- **French (`fr`)**: informal *tu*, typographic spaces/quotes where natural (without introducing ASCII `"` not in English key), `Following` = `Abonnements`, `Following##state` = `Abonné`, `Stop##trust` = `Ne plus faire confiance`, `comment##verb` = `commenter`, `Plant post` = `Planter le post`, `Sign in` = `Se connecter`, `Sign out` = `Déconnexion`, `Web of Trust` = `réseau de confiance`, `Private Room` = `Salon privé`, `Secret Chat` = `discussion secrète`, `voice message` = `message vocal`, `Hide Author` = `Masquer l'auteur`, `Blocklist` = `liste de blocage`, Linfa: `Graine, Pousse, Jeune plant, Jeune arbre, Arbre, Arbre ancien`, plural `one` form keeps `{n}` when English `one` has `{n}`.
- **Brazilian Portuguese (`pt`)**: informal Brazilian *você* + gerunds (`Carregando…`, `Salvando…`, `Enviando…`, `Publicando…`, `Conectando…`), `Curtir`, `Salvar`, `Excluir`, `Celular`, `Arquivo`, `Configurações`, `Following` = `Seguindo`, `Following##state` = `Seguindo`, wait — keep `Following##state` distinct if helpful (e.g. `Following` = `Seguindo`, `Following##state` = `Já segue` or `Seguindo`), `Stop##trust` = `Deixar de confiar`, `comment##verb` = `comentar`, `Plant post` = `Plantar post`, `Sign in` = `Entrar`, `Sign out` = `Sair`, `Web of Trust` = `rede de confiança`, `Private Room` = `Sala privada`, `Secret Chat` = `chat secreto`, `voice message` = `mensagem de voz`, `Hide Author` = `Ocultar autor`, `Blocklist` = `lista de bloqueio`, Linfa: `Semente, Broto, Muda, Árvore jovem, Árvore, Árvore ancestral`, plural `one` form keeps `{n}` when English `one` has `{n}`.
- **Spanish (`es`)**: neutral informal *tú*, `¿`/`¡` where appropriate, `Following` = `Siguiendo`, `Following##state` = `Ya sigues`, `Stop##trust` = `Dejar de confiar`, `comment##verb` = `comentar`, `Plant post` = `Plantar post`, `Sign in` = `Iniciar sesión`, `Sign out` = `Cerrar sesión`, `Web of Trust` = `red de confianza`, `Private Room` = `Sala privada`, `Secret Chat` = `chat secreto`, `voice message` = `mensaje de voz`, `Hide Author` = `Ocultar autor`, `Blocklist` = `lista de bloqueo`, Linfa: `Semilla, Brote, Retoño, Árbol joven, Árbol, Árbol ancestral`.
- **German (`de`)**: informal *du*, concise UI labels, `Following` = `Folge ich`, `Following##state` = `Folgst du`, `Stop##trust` = `Nicht mehr vertrauen`, `comment##verb` = `zu kommentieren`, `Plant post` = `Beitrag pflanzen`, `Sign in` = `Anmelden`, `Sign out` = `Abmelden`, `Web of Trust` = `Vertrauensnetz`, `Private Room` = `Privater Raum`, `Secret Chat` = `Geheimer Chat`, `voice message` = `Sprachnachricht`, `Hide Author` = `Autor ausblenden`, `Blocklist` = `Sperrliste`, Linfa: `Samen, Keimling, Setzling, Jungbaum, Baum, Urbaum`, `requireIdentity` actions contain `zu` in place for `"Melde dich an oder erstelle einen Schlüssel, um {action}."`.

### 5. Moderation, wire format, docs
No new user content: all 3 moderation layers unchanged. No contract, wire-format, or stored-data change. Docs updated per `AGENTS.md`: `updates.ts`, `#guide-modal` (+ `it/guide.ts`), `CHANGELOG.md`, `README.md`, `CONTEXT.md`.

### 6. Files touched
- Phase 1: `ui/src/i18n.ts`, `ui/src/storageKeys.ts`, `ui/vite.config.ts`, `ui/src/locales/{de,es,fr,pt}/*.ts` (skeletons), `ui/index.html`, `ui/src/locales/it/guide.ts`, `ui/src/updates.ts`.
- Phase 2 (12 disjoint worktrees): `ui/src/locales/{fr,pt,es,de}/` — Slice 1 `{common,static,guide}.ts`, Slice 2 `{main,chat,messenger}.ts`, Slice 3 `{feed,identity,pages,index}.ts`.
- Phase 3: `ui/tests/i18n.test.ts`, `ui/tests/i18nSentText.test.ts`, `ui/tests/i18nBuild.test.ts`, `ui/e2e/i18n.spec.ts`, `CHANGELOG.md`, `README.md`.

## Tasks

**Phase 1: multi-language infrastructure**
- [x] [core] **core-1**: `ui/src/i18n.ts` (`UI_LANGS`, `navigator.languages`, `Promise.all`, `loadGuide` dedup); `ui/src/storageKeys.ts` comment; `ui/vite.config.ts` (`localeCompactPlugin` + `manualChunks`); skeleton `ui/src/locales/{de,es,fr,pt}/*.ts`.
- [x] [ui] **ui-1**: `ui/index.html` (`#ui-lang-select` options and `#guide-modal` Interface language bullets); `ui/src/locales/it/guide.ts` (update the 2 changed bullets); `ui/src/updates.ts` (2026-12-26 entry).

**Phase 2: translations** (all after `core-1`, `ui-1`; 12 parallel worktrees)
- [x] [ui] **ui-fr-1**: `ui/src/locales/fr/{common,static,guide}.ts`.
- [x] [core] **core-fr-2**: `ui/src/locales/fr/{main,chat,messenger}.ts`.
- [x] [core] **core-fr-3**: `ui/src/locales/fr/{feed,identity,pages,index}.ts`.
- [x] [ui] **ui-pt-1**: `ui/src/locales/pt/{common,static,guide}.ts`.
- [x] [core] **core-pt-2**: `ui/src/locales/pt/{main,chat,messenger}.ts`.
- [x] [core] **core-pt-3**: `ui/src/locales/pt/{feed,identity,pages,index}.ts`.
- [x] [ui] **ui-es-1**: `ui/src/locales/es/{common,static,guide}.ts`.
- [x] [core] **core-es-2**: `ui/src/locales/es/{main,chat,messenger}.ts`.
- [x] [core] **core-es-3**: `ui/src/locales/es/{feed,identity,pages,index}.ts`.
- [x] [ui] **ui-de-1**: `ui/src/locales/de/{common,static,guide}.ts`.
- [x] [core] **core-de-2**: `ui/src/locales/de/{main,chat,messenger}.ts`.
- [x] [core] **core-de-3**: `ui/src/locales/de/{feed,identity,pages,index}.ts`.

**Phase 3: verification, tests, docs** (after Phase 2 merged)
- [x] [test] **test-1**: update `ui/tests/i18n.test.ts`, `ui/tests/i18nSentText.test.ts`, `ui/e2e/i18n.spec.ts`; add `ui/tests/i18nBuild.test.ts`.
- [x] [test] **test-2**: `CHANGELOG.md`, `README.md`, `docs/STACK.md` check; `npm test` (1891/0), `npm run build`, `npm run cli:build`, `split-freenet-dist.mjs app --testnet` (97 files, 8.4 MiB / 46.0 MiB), Playwright `e2e/i18n.spec.ts` (8/8) pass; `cargo test -p radica-desktop` blocked by missing system `glib-2.0` dev package (`apps/` unchanged on this branch); close spec & `ISSUES.md`.
