# TASK-144: Radica's interface in Italian

**Status:** 🟢 DONE (2026-12-25)

## Context & Goal
Radica's interface is English only. The maintainer asked (2026-12-25) for a translated interface, Italian first, and approved
three phases in a row: (1) language module, setting and the fixed text of `ui/index.html`; (2) text made in TypeScript, plurals
and dates; (3) the Guide. Adding another language later must need only a catalogue. Everything ships in one pull request, so
no release shows a half-translated interface.

Size (counted 2026-12-25): about 970 texts in `index.html` without the Guide, 2,340 in `ui/src/*.ts` without `updates.ts`,
1,100 text nodes in the Guide, 54 hand-made plurals.

## Requirements
- No library. `ui/src/i18n.ts`: the English text is the key; a missing translation shows English. English loads nothing extra.
- **Settings → Interface Language**: Automatic (the browser's language), English, Italiano. Separate from **Translate Posts
  Into** (`radica_lang`), which needs translation models. Key `radica_ui_lang`, kept on the node like the other preferences.
- Italian catalogues are lazy chunks, loaded before the first paint of app content when Italian is the language at boot. A
  catalogue that fails to load leaves the app working in English.
- Changing the language applies without a reload, and keeps working in the sandboxed page, where the saved choice may only
  arrive from the node after boot (no reload loop).
- Placeholders (`t("… {name} …", { name })`), plurals (`Intl.PluralRules`), dates and numbers in the interface language.
- Never translated: anything signed, sent to others or stored (captions, relay lines, protocol markers), text that code matches
  on (error messages), user content, console output. `updates.ts` stays English.
- User content is never matched against the catalogue: only the page's own static markup and app-owned templates are walked.
- Tests fail when a `t()` key or a static text has no Italian entry, or when placeholders differ.

## Reality check (2026-12-25)
Nothing shipped yet, nothing the spec rests on was removed. Checked in the code, and with a trial `vite build` run in Chromium:
- **Top-level await in `main.ts` works.** The Italian catalogue came out as a leaf chunk (no imports), so it cannot deadlock; the
  built page booted in `it-IT` and `en-US`. Limits: a catalogue file imports nothing from the app, and `initUiLang()` never awaits
  the node (`delegate.ts`). A fetch that hangs would leave the page dead (the boot-screen timer is in the same module body), so the
  wait is capped (corrected below).
- `main.ts` is imported by nothing. No module listens for `DOMContentLoaded`/`load`. All imports run before the await, so a `t()`
  at import time would stay English.
- Node 22 has `navigator.language`: `t()` must stay English until `initUiLang()` is called, not read the language by itself.
- The CLI bundles `freenet.ts` with esbuild and no splitting: a dynamic catalogue import would be inlined.
- `radica_lang` (prefix rule) does not cover `radica_ui_lang`: it needs its own rule.
- Real units, measured in the DOM: 690 distinct texts (Debug and Updates pages included), 273 attributes, 267 Guide units. No inline
  tag without `id` carries a class or `data-*`, so rewriting a unit's `innerHTML` loses no listener.
- No CSS selector or generated content depends on English. One e2e selector does (`button[title="New chat, group or channel"]`);
  Playwright is pinned to `en-US`, so it holds.
- `call.html` has no page storage and hears only the host. Desktop and Android forward unknown `open` fields; desktop rebuilds `setup`.

## Design proposal (checked: the Plan below wins where they differ)
- `t(en, vars?)`, `tn(n, one, other, vars?)` (catalogue key `one|other`, value `one|other`), `uiLang()`, `setUiLang(v)`,
  `initUiLang()`, `translateDom(root)`.
- `translateDom` walks units: an element whose descendants are only plain inline tags without `id` (`b i em strong code kbd br a small`)
  is one unit keyed by its whitespace-normalised `innerHTML`; otherwise each text node is a unit; plus `title`, `placeholder`,
  `aria-label`, `alt`. It remembers each unit's English and the text it set, so a later switch retranslates in place and
  leaves alone a unit that other code has changed since.
- `main.ts` starts its body with a top-level await of `initUiLang()` (build target is already `esnext`, nothing imports `main.ts`).
- App shells built once from a template (e.g. the Messenger shell) call `translateDom` on their own root while it holds no user content.
- `t()` is never called at module top level: constants hold the English key and are passed through `t()` when rendered.
- Catalogues: `ui/src/locales/it/*.ts`, one file per area, merged by `index.ts`; the Guide's is its own chunk.
- Extraction and coverage: Playwright on the dev server for static text (real `innerHTML` serialisation), the TypeScript AST
  in a unit test for `t()`/`tn()` keys.

## Out of scope
Other languages, `updates.ts`, native Android/desktop strings, landing page, CLI, donate app.

## Plan

### 1. `ui/src/i18n.ts` (imports nothing: usable from `storage.ts`, `callPrivacy.ts`, `call.html`, the CLI, Node tests)
- `t(en, vars?)`, `tn(n, one, other, vars?)` (`{n}` is given by itself), `uiLang()`, `translateDom(root)` as proposed.
- `msg(en)`: returns its argument. Marks English kept in a constant or data table, so the coverage test sees the key; the render
  site calls `t(CONST)`.
- `initUiLang(saved)` / `setUiLang(choice)`: callers pass the stored value (`"auto" | "en" | "it" | null`); this module reads no
  storage. Until called: English. Automatic = Italian when `navigator.language` starts with `it`, else English.
- Boot waits at most 3 s for the catalogue, then starts in English and switches live when it arrives. Failure: English.
  A newer choice wins over a load still running.
- `onUiLang(cb)`: redraw hooks, run after a real change only (same language = no work, so no loop). Sets `<html lang>`.
- `uiLocale()` for `Intl`/`toLocale*`: the browser's own locale when its language is the interface language, else `en`/`it`.
- `translateDom` runs **once** per static root and keeps a list of units (element or text node, English, text set). A switch walks
  that list only, never the DOM, so user content cannot be matched. It skips `[translate="no"]`. `staticUnits(root)` returns the
  keys (used by the e2e coverage test). Repeated templates use `t()` in the template string, never `translateDom`.
- `loadGuide()`: the Guide's own chunk, `translateDom(#guide-modal)` on first open. The boot walk skips `#guide-modal`.
- Catalogues: `locales/it/index.ts` merges `common.ts`, `static.ts` and the six area files (all created empty in phase 1, so
  builders never touch the index); `locales/it/guide.ts` apart. The same key may appear twice only with the same Italian.

### 2. Preference
- `storageKeys.ts`: `{ prefix: "radica_ui_lang", durable: true }`, not `hashSafe` (as theme and `radica_lang`).
- `preferences.ts`, both restore paths the others use: `nodeGet("ui-lang")` when page storage has nothing, and
  `reapplyDurablePreferences()` (after `durable.ready` and after a backup import). A restore applies and does not write.
  A choice writes storage and `nodePut("ui-lang", …)` (delegate keys take no `_`). Automatic is stored as `"auto"`, so it also
  replaces an older choice on the node.
- In the sandbox the first paint after a refresh follows the browser; the saved choice comes live, before or after sign-in.
- **Redraw on switch:** static units; theme, width and mobile labels (`applyTheme`, `applyFullWidth`); `paintTitle()`; feed
  (`cardCache.clear()` + `renderTimeline()`), sidebar lists, communities, chat (`rerenderChat`, sidebar), identity, node status
  label, ecosystem footer, notifications if open; then the lazy pages already created (articles, music, tree) and any other page
  drawn once: each module registers `onUiLang` for its own.

### 3. Places where translating would break behaviour
**Text read back or compared** (line numbers of today):
- `main.ts:5298` compares `publishBtn.textContent` with `SCANNING_LABEL` (5260, set 5265): use a boolean, not the label.
- Label saved, changed, put back: `main.ts:2161`, `5699`, `5715`, `identity.ts:551`, `communitiesRail.ts:873`, `postActions.ts:398`,
  `greenhousePage.ts:345`, `wormhole.ts:143`, `freetunes.ts:662`, `busy.ts:16`. Safe unless the language changes in between; where
  the label is fixed, put back `t("…")` instead of the saved text. Leave `messengerChat.ts:2110`, `asocial.ts:202`.
- `callWindow.ts:415`, `760`: compare with the `t()` value (device names are data).
- `freepolls.ts:250`: regex on "N responses": rebuild the text with `tn()`.
- `main.ts:7508`, `7515`: the title uses the page's `aria-label` (translated, wanted) and `<title>` (`BASE_TITLE`, stays English).
- `main.ts:4858`: badge `title` shown as a toast: fine once translated. `main.ts:8719`-`8720`: station data; only the fallback changes.
- Ids and names, not labels, fine as they are: `uview-key`, `sidebar-name`, `share-post-*`, `articlesPage.ts:446` (a count).
- Every `<option>` in `index.html` has a `value` and code reads only that: safe. `likeHistory.test.ts:50` reads the source file: safe.

**Must stay English:**
- Sent to others: notifications `freenet.ts:1826, 2315, 2515, 2527, 2591, 2615, 3507`, `privateRooms.ts:552`, `main.ts:2099-2116`,
  `moderationPolicy.ts:244-256`; report reason `main.ts:5122-5123` (matched at `2346`; also call report reasons `calls.ts`,
  `callWindow.ts` `reason:` codes); composer and share text `main.ts:8537`, `freetunes.ts:198`, `messengerChat.ts:1872`,
  `postActions.ts:764-765`, `roomModals.ts:310-311`, `greenhousePage.ts:377-378`; room name `messengerDrawer.ts:639`;
  mail subject and quote `mailClient.ts:1041, 1113, 1121`; `freenetMail.ts:742`; `shared/bridge.js` relay lines.
- Stored or signed: `Persona @…` (`main.ts:6051`, tested at `736`, `1595`; `freenet.ts:405, 534, 539, 2699, 3439, 3846`), default
  communities `freenet.ts:163-177, 474-488`, `articles.ts:139, 166, 175, 389`, `boards.ts:42`, welcome mail `mailClient.ts:486`,
  local notifications `freenet.ts:562-566, 1906, 1913, 2171, 2770`, `events.ts:224`, `mailGlue.ts:860`, `main.ts:8190`,
  `fediFeed.ts:669-682`, `notifTrust.ts:16-17` (a `Set` lookup at 35); `main.ts:8039` searches the stored text for "secret chat".
- Markers in a message's text: `crypto.ts:408, 489` and `privateRooms.ts:496` (tested by `startsWith` at `crypto.ts:513`,
  `freenet.ts:3014`, `privateRooms.ts:323, 497, 502, 514, 716`), `secretChatTransport.ts:34, 36`.
- Compared labels: `wot.ts` `label` (`badges.ts:10`, `"Rooted"`), `moderation.ts:186` (`PROFANITY_DETAIL`, filter at 194).
- Debug page and "Copy debug info" (`debugPage.ts`, `debugInfo.ts`), `updates.ts`, language names (`LANGS`), brand and protocol names.

**What to do for these:** translate at the last step, when shown: `t(label)` for `wot`, `moderation` details, `mailGlue.ts:252, 302`
("(No subject)" stored or empty), message markers in the bubble and the inbox preview (after the comparison). Notification rows
(`main.ts:7824`, `7855`, `8025`, `8152`) go through a new pure `notifLabel(text)` in `ui/src/notifText.ts`: exact known sentences, or a known prefix
followed by the quoted part, which is kept as is; anything else unchanged. `summarizeChatMediaText` is also used for a stored
notification (`freenet.ts:566`): it translates its badges by default and `freenet.ts` asks for English by a parameter (both files in
group B; group C's calls stay as they are). Group C lists the marker sentences of `crypto.ts` with `msg()` where it shows them.

**Matched error messages:**
- `Error.message` we throw and match stays English; the toast shows `t(err.message)` for the fixed ones. `secretRatchet.ts:298` /
  `secretChatTransport.ts:441`: never shown, leave.
- `video.ts:267` and `chatMedia.ts:1804` match our own texts with numbers in them ("over the", "No video track", "too big",
  "blocked by on-device moderation"): throw them with `code: "refused"` and test the code; then the message can be `t()`.
  Both files are in group B, as are all throwers.
- Browser, node and contract texts stay as they are: `main.ts:1385`, `chatMedia.ts:1115-1118, 1351`, `roomModals.ts:255`,
  `network.ts:126, 436`, `freepolls.ts:215`, `getErrors.ts`.

### 4. Rules for builders
- `t("literal")` or `t(CONST marked with msg())`; whole sentences with placeholders, never glued pieces (`t("Could not save: {error}", { error })`).
- `t()` does not escape: variables going into HTML keep their `escapeHtml`. An Italian text has `<`, `>` or `"` only if its key has them.
- `requireIdentity(action)` puts the fragment in a sentence: callers pass `t("follow artists")`, in Italian an infinitive ("seguire artisti").
- One English word with two Italian meanings: `t("Following##state")`, a key of its own that shows "Following" in English.
- Dates and numbers shown: `uiLocale()`; `messengerFormat.ts:8-12` builds its formatters at import with `en-US`: make them on use,
  keep `en-US` for English. Text that is sent keeps today's format.
- Search boxes over app-owned lists (`ecosystem.ts:206`, `gifPicker.ts:353`) match both the English and the shown text.
- Beware local variables called `t` that hide the import. Common buttons (Cancel, Close, Save, …) are already in `common.ts`.
- Tone: informal "tu", short labels; keep Radica's product names as in the Guide.

### 5. Call window
`open` gets an optional `lang`, sent only when it is not English, so today's messages are byte-identical. `setup` gets the same field
and the desktop host forwards it when it is two lowercase letters. The window is English until told; with `lang` it loads the catalogue first and
queues host messages in order meanwhile (same 3 s cap). Older host: `open` works, device setup stays English.

### 6. Moderation, wire format, docs
No new user content: the 3 layers are unchanged, and profanity/PII matching runs on the original text. No contract, signed or stored
format changes (`lang` is page-to-host only), so no `legacy.ts` work. `updates.ts`, Guide, `CHANGELOG.md`, `README.md`, `CONTEXT.md` as `AGENTS.md`.

### 7. Phase 2 groups (about 3,350 raw literals, an upper bound: includes errors and data that stay English)
No file is in two groups; one catalogue file each. Count per group in brackets.
| Group | Catalogue `locales/it/` | Files in `ui/src/` |
|---|---|---|
| A (660) | `main.ts` | `main.ts`, new `notifText.ts` |
| B (570) | `chat.ts` | `messengerDrawer`, `chatMedia`, `video`, `privateRooms`, `roomModals`, `messengerNewChat`, `chatGlue`, `chatVoiceController`, `gifPicker`, `freenet`, `moderation`, `avatar`, `walkieTalkie`, `contactCard`, `fecWorker` (leave), `network` (leave) |
| C (500) | `messenger.ts` | `messengerChat`, `messengerShell` (catalogue only), `messengerInbox`, `messengerFormat`, `messengerMentions`, `messengerLogic`, `mentionPicker`, `conversationState`, `secretChat*`, `secretRatchet`, `callWindow`, `callWindowVideo`, `calls`, `callPrivacy`, `callGlue`, `callLibp2p`, `callLegs`, `callMedia`, `callDevices`, and `apps/desktop/src/call.rs` |
| D (510) | `feed.ts` | `communitiesRail`, `communities`, `communitiesPage`, `postActions`, `articlesPage`, `articles`, `boards`, `caption`, `feedEmpty`, `postGone`, `composeTranslate`, `translate`, `reelsPlayer`, `repost`, `events`, `shortcuts`, `sidebarResize` |
| E (550) | `identity.ts` | `identity`, `identityTabs`, `fediGlue`, `fediCard`, `fediFeed`, `fedlink`, `fedlinkWire`, `fedlinkConfig`, `mailGlue`, `mailClient`, `freenetMail`, `preferences`, `supporterPanel`, `supporter`, `wot`, `badges`, `wallets`, `nostrImport`, `whoiam`, `viso`, `visoSeal`, `ghostkey`, `ante`, `storage`, `stateBackup` |
| F (530) | `pages.ts` | `greenhousePage`, `greenhouse`, `treeGraph`, `treePage`, `livingTree`, `freetree`, `plant`, `linfa`, `roots`, `musicPage`, `freetunes`, `freetunesRadio`, `sporeRadio`, `tubePage`, `freepolls`, `asocial`, `orto`, `delta`, `fh`, `freenames`, `wormhole`, `ecosystem`, `milestones`, `versionCheck`, `modals`, `heavyAssets`, `webContainer` |

`main.ts` stays one group: its sections share constants and helpers, so two builders by line range would meet. A file not listed has no
interface text, or is done in phase 1 (`dialogs`, `busy`); a builder who finds one adds a note under the task.

### 8. Tests
- `ui/tests/i18n.test.ts` (Node, TypeScript AST): each literal in `t()`, `tn()`, `msg()` has an Italian entry; same placeholders and
  tags as the key; `one|other` shape; no conflicting duplicates; no `t()`/`tn()` at module top level; no `t()` argument that is not a
  literal or an identifier/property; behaviour (fallback, vars, plurals, late or failed load, choice order).
- `ui/e2e/i18n.spec.ts` (Playwright, already run by `nodejs.yml`): `staticUnits` of the page, Messenger shell, `call.html` and Guide
  all have an entry; boot in `it-IT`; live switch both ways; blocked catalogue leaves English; a post with the text of a button is not translated.

### 9. Italian glossary (every catalogue uses it)
- Unchanged: post, feed, chat, mail, like, dislike, repost, thread, flair, community, handle, persona, follower, badge, bridge, backup, token, wallet, Moments, Reels, Tube, Greenhouse, Living Tree, Linfa, GhostKey, Viso.
- sign in = accedere, sign out = Esci, key = chiave, node = nodo, fediverse = fediverso, Web of Trust = rete di fiducia, supporter = sostenitore, Wall = bacheca, Board = raccolta, pinned = fissato, Updates / What's new = Novità.
- blocklist = lista di blocco, ban = bandire, Hide Author = Nascondi autore, room = stanza, broadcast channel = canale broadcast, Secret Chat = chat segreta, safety number = numero di sicurezza, contact card = scheda contatto, disappearing messages = messaggi effimeri, voice message = vocale.
- Plant post = Pianta post, seed (Greenhouse) = seme, thought = pensiero, poll = sondaggio, release (music) = uscita, optional = facoltativo, e.g. = es.
- Linfa stages: Seme, Germoglio, Alberello, Albero giovane, Albero, Albero secolare. Rooted / Trusted = Radicato / Fidato.
- Keys fixed by the static text (use a more precise English key for another meaning): Following = Seguiti, All = Tutto, None = Nessuno, Tree = Albero, Camera = Fotocamera, Built-in = Integrato, Default = Predefinito, Undo = Annulla, Dismiss = Chiudi.

### Known limits
A label put back after a switch made during its few busy seconds keeps the old language until redrawn. Text from the node, the browser and other people's
messages is not translated. "Automatic" gives Italian to existing users with an Italian browser at the update.

## Tasks

**Phase 1: module, setting, static text**
- [x] [core] **core-1**: `ui/src/i18n.ts`; empty area catalogues, `index.ts` and `common.ts` in `ui/src/locales/it/`; `storageKeys.ts` rule; `cli/build.mjs` marks the catalogue import external; `dialogs.ts` defaults.
- [x] [core] **core-2**: `preferences.ts`: setting, node restore, `reapplyDurablePreferences`, live switch (after: core-1).
- [x] [ui] **ui-1**: `index.html` Settings → Interface Language, `translate="no"` on `#debug-modal`, the Updates list, user-filled spots; `main.ts` boot await, static walk, redraw hooks; `translateDom` in `messengerChat.ts` after the shell is built (after: core-1).
- [x] [ui] **ui-2**: `locales/it/static.ts`: texts and attributes of `index.html` (without Guide, Debug), Messenger shell, `call.html` (after: ui-1).
- [x] [test] **test-1**: `i18n.test.ts`, `e2e/i18n.spec.ts` (static coverage, boot, switch, failed load), storage key test; `npm test`, build, CLI build (after: core-2, ui-2).

**Phase 2: text made in TypeScript** (all after test-1; six at once, one worktree each)
- [x] [ui] **ui-3 (A)**: `main.ts`, `notifText.ts`.
- [x] [core] **core-3 (B)**: chat drawer, media, rooms, `freenet.ts`; `code` on refused-media errors.
  > fixed (was fail): `roomModals.ts:310` shares the Italian stand-in room name (third argument missing); `messengerDrawer.ts:638` stores it in the new room's name (`roomNameCache`).
- [x] [core] **core-4 (C)**: messenger, secret chat, calls; `lang` in `open`/`setup`, call window queue, `call.rs`.
  > fixed (was fail): `messengerChat.ts:2540` puts the Italian stand-in room name (`roomNameCache`) in the message to send.
- [x] [core] **core-5 (D)**: communities, posts, articles, shortcuts.
- [x] [core] **core-6 (E)**: identity, fediverse, mail, supporters, preferences.
  > fixed (was fail): `fediGlue.ts:689` shows the moderation warnings in English (`check.warnings` without `t()`).
- [x] [core] **core-7 (F)**: Greenhouse, tree, music, radio, app cards, ecosystem.
  > fixed (was fail): `freetunes.ts:545-546` stand-ins "Senza titolo" / "Artista sconosciuto" reach the post text written by `shareReleaseToFeed` (`main.ts`).
- [x] [test] **test-2**: merge the six; AST coverage strict for all files; unit tests for `notifLabel` and the refused-media `code`; `calls` messages unchanged without `lang`; `cargo test` for `call.rs`; full `npm test`, build, Playwright; look at the main pages in Italian for cut-off labels, desktop and phone width (after: ui-3, core-3…7).

**Phase 3: Guide, docs, release notes**
- [x] [ui] **ui-4**: `#guide-modal` section on Interface Language; `updates.ts` entry (after: test-2).
- [x] [ui] **ui-5**: `locales/it/guide.ts` (about 267 units) and `loadGuide()` on every way the Guide opens, button and `page:guide` route (after: ui-4).
- [x] [test] **test-3**: Guide coverage and links in `e2e/i18n.spec.ts`; `CHANGELOG.md`, `README.md`; `npm test`, build, Playwright, `npm run ci:e2e`; close the spec (after: ui-5).
