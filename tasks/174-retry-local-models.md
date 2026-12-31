# TASK-174: Retry when the on-device models do not load

## Context & Goal
Maintainer request (2026-12-31): "sometimes the local models do not load; besides showing a warning, put a retry button
somewhere". The on-device models are the image filter (`moderation.ts`) and Translate (`translate.ts`). Today a failed load
is kept for the whole page session, so the only way out is to reload the app and lose what was staged.

## Reality check (2026-12-31)
Nothing of this has shipped. The findings hold, with these corrections from the code (not reproduced in a browser):
- **LiteRT: clear `ready` only when it rejected.** `@litertjs/core` `loadLiteRt` throws "already loading / loaded" once it has
  loaded, so clearing a good `ready` (LiteRT fine, model file failed) would break the scanner for good.
- **Filter wasm first, in the build only.** The dev server has no `ModeratorWeb.gz.bin`: fetching it there would switch the
  scanner off.
- **A translation worker that fails to start never rejects.** `BatchTranslator.notify` only calls `onerror` and leaves a busy
  placeholder, so `translate()` stays pending and Translate says "Translating..." for ever. No toast, so nowhere for Retry.
  This must become a rejection.
- **Model lookup and download are not kept failures here.** `getTranslationModel` drops a failed download, and `loadLang`
  throws before the library looks a pair up. Only the worker needs a reset.
- `heavyAvailable()` counts a past failure, which hides **Translate**, the languages and the comment GIF button
  (`main.ts`), so there is nothing left to press.
- The post composer has no token for replaced media (Moments has `mediaQuickStageSeq`). The Messenger does not check that the
  conversation is still the same after a scan: a retried video note could be sent to another chat.

## Requirements
1. Wherever the app says an on-device model could not load, a **Retry** button stands beside the message. It loads the
   model again and then finishes what was interrupted (same picture, video or text), without choosing the file again:
   post composer, Moments window, Fediverse pictures, every `checkUploadImage` caller, post/comment/message translation,
   draft translation, and the GIF picker (same loader, custom domain).
2. Retry must really load again. A kept failure is cleared at every level (see Findings).
3. Fail closed as today: nothing is published or shown unscanned while the model is missing, during a retry, or after a
   failed one. Retry never skips a scan, and is not offered on a picture the scanner did flag.
4. Pressing Retry twice starts one load. A retry result for media since removed or replaced is ignored.
5. Background callers (Fediverse pictures, calls) do not start a new download each time: only Retry clears a failure.
6. Text in the 5 languages; the button works with the keyboard and on a phone. No "reload the app" as the only advice.

## Findings (orchestrator, from the code; check them)
What keeps a failure until the page is reloaded:
- `getModerator`: `loadPromise` stays resolved to `null`.
- `@desert-ant-labs/core` `src/litert.js`: `liteRtState.ready ??= …` on `globalThis[Symbol.for("ai.desertant.litert.state")]`
  keeps a rejected promise. It must be cleared (`ready = undefined`), also before the `.catch(() => Moderator.load())` fallback.
- `@desert-ant-labs/moderator` `browser.js` instantiates its wasm with a top-level await. If `__radicaFilterWasm()` rejects,
  the module stays failed and importing it again rethrows. In the build, fetch the wasm (`filterWasmResponse`) BEFORE the
  `import()`, so the module is evaluated only with the bytes in hand. The dev server does not use `__radicaFilterWasm`.
- `heavyAssets.ts`: `loads` / `failures` keep a failed container (custom domain).
- `translate.ts`: `langLoads` drops its failures, but `translator` keeps a `BatchTranslator` whose worker, model lookup or
  model download failed; `ensureHeavy` as above, and `availableLangs()` hides a language whose container failed, so the
  **Translate** button goes away with it.
`showToast(message, type, duration, { label, run })` (`dialogs.ts`) already draws a toast with a button.

## Plan

### Core
- `heavyAssets.ts`
  - `clearHeavyFailure(c: HeavyContainer): void`: when `failures` has `c`, delete it from `failures` and `loads`; else nothing
    (a running or finished load is kept, so two presses share one download). `ensureHeavy` still never retries by itself.
  - `heavyAvailable(c?)` now means "not refused" (no key, no pin, little memory). A failed load no longer counts;
    `heavyReason` still reports it. This alone keeps Translate, the languages and the GIF button on screen.
- `moderation.ts`
  - `getModerator()`: a `loadFailed` flag set in its `catch`. In the build (`(import.meta as {env?:{PROD?:boolean}}).env?.PROD`)
    await `filterWasmResponse(...)` before the first `import("@desert-ant-labs/moderator")` and have `__radicaFilterWasm`
    return those bytes. Keep the imported module in a variable, so a retry after a later failure does not fetch the wasm again.
  - `resetLiteRt()` (private): await `globalThis[Symbol.for("ai.desertant.litert.state")]?.ready`; on rejection set
    `ready = undefined`. Run it before each load and before the `.catch(() => Moderator.load())` fallback.
  - `retryModerator(): Promise<boolean>`: if `loadFailed`, clear it and `loadPromise`; `clearHeavyFailure` for `filter` and
    `litert`; then `getModerator()`. The clearing is synchronous, so a second press joins the first load.
  - `scanRetry(): (() => Promise<boolean>) | undefined`: `retryModerator`, or undefined when `heavyAvailable` is false for
    `filter` or `litert` (Retry could never work).
  - `checkUploadImage` also returns `retry: scanRetry()` when unverified, never for a flagged picture.
  - Trap: `ui/e2e/moderation.spec.ts` replaces the FIRST `await getModerator()` in the file, comments included. It must stay
    the one in `analyzeImageFile`: write `return getModerator().then((m) => !!m)` in `retryModerator`.
- `translate.ts`
  - Worker failure: `onerror` for both `BatchTranslator` (its options) and the backing (set `backing.onerror` after
    construction: the backing's options are sent with `postMessage`, a function there throws). It rejects a promise that
    `translate` races against, sets `translator = null` and then calls `engine.delete()` with its rejection swallowed
    (a placeholder has no worker to terminate). The event's message may be empty: use
    `t("the translation engine could not be loaded")`.
  - `translationRetry(from: string, to: string): (() => Promise<void>) | undefined`: clears the failures of `assets` and of
    the languages needed (not `en`); undefined when one is refused. The next `translateText` does the loading.
- `chatMedia.ts`: every error thrown because a scan was unverified (`prepareChatImageFile`; `prepareChatVideoNote`, frames and fallback) carries
  `retry` (`Object.assign(error, { retry: scanRetry() })`). A flagged frame carries none.

### UI
`dialogs.ts`: `showRetryToast(message: string, load: (() => Promise<unknown>) | undefined, again: () => void): void`. An error
toast; with `load`, 15 s and a **Retry** button (`showToast`'s action) that shows "Loading the on-device model again…", awaits
`load()`, then runs `again()`. `again` always goes through the scan, so a failed retry shows the same toast again.

Each caller: how Retry finishes the job, and when its result is ignored.

| Caller | `again` | Ignored when |
|---|---|---|
| Composer picker (`main.ts`) | split the scan out of the `change` handler as `scanStaged(items)`; rescan the same files | new `composerMediaSeq` changed |
| Composer video | `stageVideo(file)` | same; also checked after `prepareVideo` and in its `catch` |
| Composer pasted URL | `scanStaged([img])` | same |
| Moments window | `stageMediaFile(file)`; the message and **Retry** stay under the preview (`showQuickUnverified`), no toast: a toast would leave after 15 s with Publish off | `mediaQuickStageSeq` changed |
| Comment photo (`stageCommentFile`) | `stageCommentFile(postId, file, had)` | `stagedCommentMedia.get(postId) !== had` (what was staged at the pick) |
| Profile avatar | the handler's inner `run()` | `avatarPick !== file`; reset, typed URL and reopening the window clear it |
| Article cover | inner `run()` | `coverPick !== file`; cleared where `composeCoverUri` is set or removed |
| Community thread image | inner `run()` | `redditPick !== file` (replaces the `files[0]` check); cleared in `clearRedditStagedImage` |
| New room image (`roomModals.ts`) | inner `run()` | `avatarPick !== file`; cleared in `resetPrivroomAvatarUI` |
| Group image (`messengerDrawer.ts`) | inner `run()` | newer pick, or `st.privateRoom?.id` is not the room of the pick |
| Chat photo: picker, drop, paste | one `stageChatImage(file, busyText)` for the three | `activeConvKey()` or `stagedMedia` changed since the pick |
| Chat video note | `processAndSendVideoNote(file, sec, conv)` | `activeConvKey() !== conv`, checked before staging or sending |
| Fediverse picture | see below | the card is gone (nothing to repaint) |
| Post/comment translation | `translatePostFromCard(btn)` (its `dataset` outlives the redraw) | `postTranslations.has(key)` |
| Message translation | the branch split out as `translateMessage(id, from)` | message not in the open thread, or `chatTranslations.has(id)` |
| Draft translation | the listener's body split out as `translateDraft(sel, box, to, text)` | box gone or `box.value !== text` |
| GIF picker | `loadGifs()` | picker closed |

- Checks run after the load and after the scan. Listeners keep `checkUploadImage(` inside them and before the use of the file:
  `ui/tests/uploadScan.test.ts` reads the source order.
- Composer: no toast; **Retry** is a real `<button>` in `#moderation-badge-text`, appended by `blockPublishBtnForUnverified`
  when `scanRetry()` is defined. Pressing it calls `setPublishBtnScanning()` (Publish off, the button gone, `composerMediaSeq`
  bumped), then `retryModerator()`, then `again`. `composerMediaSeq` is also bumped by `clearImageBtn` and by the reset after
  publishing. `currentMediaNsfw` stays true until a scan passes.
- `scannerOffMsg`: two new texts, without "reload" as the only advice: "Image checks could not be downloaded from Freenet here
  ({why}), so this {what} cannot be verified. You can also post it from Radica's address on the Freenet node." and "The
  on-device scanner is unavailable, so this {what} cannot be verified. If Retry does not help, reload the app."
- `fediGlue.ts`: `Picture.retry?: boolean`, set only when `analyzeImageFile` said unverified and `scanRetry()` is defined (not
  for a refused fetch). `FediPictureView` `unverified` gains `retry?: boolean`; `paintFediPicture` adds
  `button(doc, "retry-media", t("Retry"))`. On press: this picture shows `loading`, `retryModerator()` runs, then if it
  loaded every entry with `retry` is dropped and repainted (avatars too: they can be tapped again); this picture is dropped
  and `loadPicture` runs either way.
- `gifPicker.ts`: lines 438-452 become `loadGifs()`. The "unavailable" state gets a **Retry** button when
  `heavyAvailable("assets")`: `clearHeavyFailure("assets")`, `gifsReady = null`, `renderGrid()`, `loadGifs()`, focus the search box.
- Calls (`callGlue.ts`) do not change: in the background, no new download, and they use the scanner once any Retry loaded it.

### Moderation, 3 layers
1. Unchanged and still fail closed: Retry only leads back into the same scan. 2 and 3. Not touched: no new content.
No contract, signed message or stored data changes.

### Known limits
- Chromium may remember a failed `import()` of one of the app's own files until a reload; hence the last sentence of the text.
  The dev server's filter wasm has the same limit.
- An unreadable picture gives the same "unverified" as a missing scanner, so it also gets Retry; it fails again, closed.

### Texts
New keys in the 5 languages: the two `scannerOffMsg` texts (replacing two), "Loading the on-device model again…", "the
translation engine could not be loaded". "Retry" exists (`common.ts`). `ui/tests/i18nBuild.test.ts` counts keys: 3413 → 3415.

## Tasks
Core and UI can run in parallel on the signatures above; the UI builds once core is merged.
- [x] [core] core-1: `heavyAssets.ts` (`clearHeavyFailure`, `heavyAvailable`) and `moderation.ts` (`retryModerator`, `scanRetry`, `checkUploadImage().retry`, LiteRT reset, wasm before import)
- [x] [core] core-2: `translate.ts`: worker failure rejects and resets, `translationRetry` (after: core-1)
- [x] [core] core-3: `chatMedia.ts`: `retry` on the unverified errors (after: core-1)
- [x] [ui] ui-1: `dialogs.ts` `showRetryToast`; `composeTranslate.ts`; `gifPicker.ts` (after: core-1, core-2)
- [x] [ui] ui-2: `main.ts`: composer (picker, video, URL), Moments, comment photo, profile avatar, post/comment translation, `scannerOffMsg` (after: ui-1)
- [x] [ui] ui-3: `articlesPage.ts`, `communitiesRail.ts`, `roomModals.ts`, `messengerDrawer.ts`, `messengerChat.ts` (photos, video note, translation), importing `showRetryToast` directly (after: ui-1, core-3)
- [x] [ui] ui-4: `fediCard.ts`, `fediGlue.ts` (after: core-1)
- [x] [ui] ui-5: `ui/src/locales/{de,es,fr,it,pt}`, `updates.ts`, `#guide-modal` (custom domain and Translate sections: say **Retry**) and its translations (after: ui-2)
- [x] [test] test-1: `heavyAssets.test.ts`: the "no retry" case stays (a plain `ensureHeavy` does not retry), then `clearHeavyFailure` + `ensureHeavy` downloads once for two callers; clearing a running or finished load does nothing; `heavyAvailable` is true after a failure (expectations change), false when refused (after: core-1)
- [x] [test] test-2: `moderation.test.ts`: existing cases stay valid; add retry after a failed container, one load for two presses, LiteRT `ready` cleared when rejected and kept when resolved, `retry` absent on a flagged or refused picture; `customDomain.test.ts` stays as is (after: core-1)
- [x] [test] test-3: `translate.test.ts`: the two `availableLangs()` checks after a failure now keep `["en", "it"]`; add a worker that errors (event, and failed `initialize`): rejects, and the next call works; `translationRetry` (after: core-2)
- [x] [test] test-4: `fediCard.test.ts` (Retry only with `retry`), `chatMedia` error `retry`, `i18nBuild.test.ts` count; e2e in `moderation.spec.ts`: scanner fails once in the composer, Publish off, Retry with the keyboard, then on; same for a removed picture: nothing comes back (after: ui-5)
- [x] [test] test-5: `npm test`, `npm run build`, a build check that Retry works after one failed `ModeratorWeb.gz.bin` request, `CHANGELOG.md`, `docs/FEATURES.md`, close the spec (after: test-4)

## Status
🟢 DONE (2026-12-31)
