# TASK-087: Voice and video calls on Android (webview WebRTC)

## Reality check (2026-12-10)
Nothing is built (`MainActivity.java` has no call code). The spec holds; no product decision needed. Checked in code:
- **Page -> host:** `addJavascriptInterface` `__radicaNative` is reachable from the sandboxed iframe (storage relies on
  it), so `call` / `callCapabilities` are two `@JavascriptInterface` methods, no relay. The injected script's
  `postMessage` fallbacks need nothing for calls. Java cannot tell which frame called: gate is `isRadicaUrl(currentTopUrl)`,
  as for `setAll` / `meshSend` (weaker than desktop's frame check; same trust model as today).
- **Host -> page:** `dispatchNativeVoiceEvent(json)` posts to the window and iframes; `readCallEvent` accepts that source.
- **Assets:** `bundledAsset` serves `https://radica.local/*` from `assets/radica-ui/`. `build.gradle.kts` excludes only
  `moderation/`, `gifs/`, `translate/`: `call.html` and `assets/call-*` are in the APK.
- **Call window posts** `window.ipc.postMessage("cw:"+json)`. A Java interface named `ipc` on the call WebView provides
  exactly that: `call.html` / `callWindow.ts` do not change.
- **Permissions:** `Chrome.onPermissionRequest` already asks `RECORD_AUDIO` / `CAMERA` at request time, gated on the main
  page being Radica; the manifest has both and `MODIFY_AUDIO_SETTINGS`.
- **Autoplay:** set only on the main WebView; the call WebView must set it too.
- **Tests/CI:** no Android test source set. `desktop.yml` job `android` runs `assembleRelease` on PRs touching `apps/**`.
  This machine has no Android SDK or Gradle: Java is compiled and tested in CI only.
- **Desktop original never run on camera/mic hardware** (TASK-084 test-2 open).
- Offline (bundled) page has no on-device filter: remote video stays blurred (fail closed), as on desktop.


## Context & Goal
Maintainer request, 2026-12-10: the Messenger DM calls of TASK-084 on the Android apps (Radica and Messenger).
TASK-084 left Android out. Signaling, state machine, call window (`ui/call.html`, `callWindow.ts`, `callMedia.ts`)
and moderation already exist; the missing part is the native host, the Android counterpart of
`apps/desktop/src/{call,web}.rs`.

## Requirements
1. A second WebView outside Freenet's iframe loads the bundled `https://radica.local/call.html`.
2. Same IPC contract as desktop (TASK-084 Plan): `callCapabilities()` = `["webview"]`, `call(json)`, relay to and
   from the sandboxed page, same trust checks (Radica URL only, size limits, bundled page only for window messages).
   Changing `call.html`/`callWindow.ts` is allowed only where Android has no `window.ipc`.
3. Camera and microphone permission asked at call time; denial shows an error, no crash.
4. Release mic and camera on hang up, back button, activity destroy; screen stays on during a call.
5. Out of scope: libp2p, Rust backend, ringing while the app is closed or in background (say so in the guide).
6. Docs: `updates.ts`, `#guide-modal` (drop "not on Android"), CHANGELOG, README, CONTEXT.

## Status
🟡 IN_PROGRESS (2026-12-10)

## Plan
One Activity: the call window is a second WebView added on top of the main one in `fitted()`'s `FrameLayout` (same
insets, same permission code, no cross-Activity messaging). No signal, wire-format or contract change: nothing for
`legacy.ts`. Reuse: `bundledAsset`, `Chrome`, `dispatchNativeVoiceEvent`, `handleBackNavigation`, TASK-084 IPC contract.

### Files and owners
- **[core]:** new `apps/android/src/main/java/org/freenet/radica/CallRelay.java`, `MainActivity.java`,
  `apps/android/build.gradle.kts`, `ui/src/calls.ts` (the `callCaps` comment says "empty on Android").
- **[ui]:** `ui/src/updates.ts`, `ui/index.html` (`#guide-modal`).
- **[test]:** `apps/android/src/test/java/org/freenet/radica/CallRelayTest.java`, `.github/workflows/desktop.yml`,
  `CHANGELOG.md`, `README.md`.

### CallRelay (no `android.*` imports, so it runs in a JVM unit test)
Port of `call.rs`, webview only: `fromPage` (`open` / `answer` / `verdict` / `end` / `reset`), `fromWindow` (`ready`,
`offer`, `answer`, `connected`, `frame`, `report`, `hide`, `error`, `decline`, `hangup`), `closedByUser`; each returns
actions `OPEN` / `CLOSE` / `TO_WINDOW` / `TO_PAGE`. Keep: max 256 KiB **UTF-8 bytes**; `v` must be the number 1; `open`
held until `ready`; `node` removed; backend other than `webview` -> `unsupported`; second `open` -> `busy`; only the
current call id passes. No `rust` / `libp2p` actions.

### Host (`MainActivity`)
- `NativeStorage`: `callCapabilities()` = `{"v":1,"backends":["webview"]}` only on a Radica URL and when
  `radica-ui/call.html` is in the APK, else empty `backends`; `call(json)` same URL gate, size check, run on `main`.
- `TO_PAGE`: `dispatchNativeVoiceEvent({"type":"radica_call","msg":…})`, only while `isRadicaUrl(currentTopUrl)`.
  `TO_WINDOW`: `window.radicaCall(…)` by `evaluateJavascript`, JSON built with `JSONObject`, never string pasting.
- Call WebView: JavaScript on, `setMediaPlaybackRequiresUserGesture(false)`, file and content access off, **no
  `__radicaNative`**, interface `ipc.postMessage` (added before `loadUrl`; strips `cw:`, posts to `main`, ignored if the
  view is no longer the current one). Its own `WebViewClient`: serve `BUNDLED` with `bundledAsset`, refuse every
  navigation (never the `Client` class, which writes `currentTopUrl`). `WebChromeClient`: `new Chrome()`.
- On open: cancel a native voice recording, hide the keyboard, `FLAG_KEEP_SCREEN_ON`, hide the main WebView from
  accessibility. Failure to create the view -> `error` / `window` to the page, call dropped.
- One `closeCall()` (on `CLOSE`, back, `onDestroy`): deny a pending media `PermissionRequest`, remove and `destroy()`
  the view (releases mic and camera), undo the flag and accessibility change.
- Back with the overlay up = desktop's window close (`closedByUser`: close + `closed` to the page), before any page
  back handling.
- Not in `onPause` / `onStop`: the permission dialog pauses the activity. Android mutes mic and camera of a background
  app, so calls are foreground only (say so in the guide).

### Moderation (3 layers)
Unchanged: frame check and hidden/blocked/curator gate in `callGlue.ts` / `canRingMe`, Report and Hide in `call.html`.
The host only relays `frame` / `verdict` / `report` / `hide`. No text or public content added.

### CONTEXT.md
"Call window" now covers Android's overlay WebView (done).

## Tasks
- [x] [core] core-1: `CallRelay.java` per the Plan; `build.gradle.kts` `testImplementation` of `junit:junit:4.13.2` and `org.json:json` (Android's stubbed `org.json` throws in unit tests).
- [x] [core] core-2 (after: core-1): `MainActivity.java` bridge methods, overlay, relay actions, release and back handling; fix the `callCaps` comment in `calls.ts`.
- [x] [ui] ui-1 (after: core-2): `updates.ts` entry; `#guide-modal` calls section: Android has voice and video, drop "Android have no calls" and "(Desktop app)", foreground only (no ringing when closed or in background), Back hangs up, no libp2p on Android (a libp2p caller is declined).
- [x] [test] test-1 (after: core-1): `CallRelayTest.java` mirroring `call.rs` tests (held until ready, `node` stripped, busy, unsupported, stale call id, no/`"1"` version, oversize, `closed` once, `reset`); add `gradle -p apps/android testFullDebugUnitTest` to the `android` CI job.
- [ ] [test] test-2 (after: core-2, ui-1): `npm test`, `npm run build`, Android CI green (no local SDK; `gh workflow run desktop.yml --ref feat/android-calls` needs the branch pushed, ask the user), CHANGELOG, README, AGENTS.md rules; manual on a phone, both apps, listed as not run until done.
  > tester 2026-12-10, local part done: `npm test` 989/989, `npm run build` ok, `CallRelayTest` 10/10 (plain javac `--release 11` + junit 4.13.2 + org.json 20240303, not Gradle), CHANGELOG, README, rules checked. Open: Android CI (`MainActivity.java` and the Gradle test config have never been compiled), phone checks.
  > manual: switch to another app mid-call (mic/camera indicator goes off);
  > manual: voice and video with a desktop; permission asked once, denial shows an error; Back and Hang up turn off the camera/mic indicator; kill the app mid-call; screen stays on; front camera used (if not, `facingMode: "user"` in `callMedia.ts`, core); audio not echoing and loud enough; ICE connects (if no candidates, check `ACCESS_NETWORK_STATE`); remote video unblurs on the node-served page; header buttons fit a narrow screen.
