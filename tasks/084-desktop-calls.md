# TASK-084: Voice and video calls in Messenger (Desktop), three backends

## Reality check (2026-12-10)
Nothing is built yet (no `RTCPeerConnection` or call code in `ui/src` or `apps/desktop/src`). The reversal of the
2026-11-23 decision is the maintainer's request. Checked in code:

- **Capture in a second wry window (Windows):** wry 0.57.4 has `with_permission_handler` (`PermissionKind::Camera`,
  `Microphone`), wired to WebView2 `PermissionRequested`; without it WebView2 shows its own prompt. `autoplay` is on by
  default. `https://radica.localhost/` is a secure context. **Not run on hardware: core-1 is a spike that must pass first.**
- **Bridge to the sandboxed iframe (`web.rs`):** init script in all frames, URL-gated; iframe -> host is `postMessage` to
  the shell, relayed to `window.ipc`; host -> page is `post_to_frames` (`evaluate_script` + `postMessage`).
- **`web.rs` exits the app on any `CloseRequested`:** must match the window id before a second window exists.
- **Moderation in the call window:** impossible on its own (`build.rs` leaves `moderation/` out of the binary). Frames
  go to the page, which already loads the filter.
- **Signaling:** DMs are `chat` entries in `dm/<room>` plus `dm_ref` in `inbox/<peer>`. A new sealed `call_signal`
  inbox entry is ignored by older clients, and makes no bubble, preview, unread or notification. Writing to a peer's
  inbox needs one 12-bit PoW (about 0.4 s since TASK-077, not a freeze).

### Requirements that cannot be met as written
- **Linux:** the webview has no WebRTC, so no calls until phase C, then **audio only** (no cheap camera + VP8 in Rust).
  The `rust` backend is audio only on every OS: a webview <-> rust video call becomes audio, said in the UI.
- **libp2p:** media needs WebCodecs in the webview (`media.js`). Windows only for now; Linux has none; macOS unverified.
  Channels are reliable streams only (latency grows on loss), and relayed bytes cost PoW credit: video over a relay may be poor.
- **`rtc-node` cannot be pinned at its source:** the only release is a rolling `nightly` prerelease (assets replaced on
  every push to `trunk`, 9+ commits on 2026-12-09, no version tags). **Decision needed before phase B** (see Plan, B).
- **Ringing:** only while the app is open; delivery delay is Freenet's (unmeasured).
- **"Killed with the app"** on a crash needs a Job Object (Windows) / `PR_SET_PDEATHSIG` (Linux); macOS cannot guarantee it.
- **macOS:** `getUserMedia` on `radica://localhost` is unverified; CI's `Info.plist` lacks `NSCameraUsageDescription`.
- **Metadata:** the SDP (IPs) is sealed, but anyone reading the inbox log sees that a `call_signal` was sent, to whom, when.

## Context & Goal
1:1 voice and video calls from a Messenger DM, with the same three transports spore has:
webview WebRTC, Rust WebRTC (`webrtc-rs`), and libp2p (`rtc-node` sidecar, free-network/libp2p-rtc).
Maintainer request, 2026-12-09. It **reverses** the 2026-11-23 decision in `CONTEXT.md` (no real-time calls:
IP exposure, infrastructure outside Freenet); record that, with the safeguards below.

References (read them, port rather than reinvent):
- `D:/spore/src/lib/rtc.ts` (backend selection, WebRTC shim), `D:/spore/src-tauri/src/rtc.rs` (Rust WebRTC)
- `D:/spore/src/lib/libp2p.ts`, `src/lib/rtcNode.ts`, `src-tauri/src/rtc_node.rs` (sidecar download, token, start)
- libp2p-rtc `examples/call` (`call.js`, `media.js`, `rtc-node.js`) and `PROTOCOL.md`: `gh api repos/free-network/libp2p-rtc/contents/<path>`

## Known constraints
- The page runs in Freenet's opaque-origin iframe: no `getUserMedia`. Capture and playback must live outside it
  (e.g. a second wry window on the bundled `radica://` origin, relayed to the page by the native host).
- Plain browsers: no call button. Android: out of scope (follow-up task).
- Linux WebKitGTK has no WebRTC: the Rust backend covers it. Video there only if it comes cheaply; else audio only, said in the UI.

## Requirements
1. Call button (voice / video) in a DM, only where the native app supports calls.
2. Signaling (ring, accept, decline, hang up, SDP/ICE or PeerId + hint) over the existing E2EE DM. No new contract, no re-key.
3. Backend setting like spore: `auto` (default), `webview`, `rust`, `libp2p`. Both ends must end up on a compatible
   transport (webview and rust interoperate; libp2p needs both ends), otherwise a clear error.
4. Privacy: calls off by default; enabling shows that the other side sees your IP. Only DM contacts can ring;
   hidden authors never ring. Same STUN as spore, no TURN.
5. `rtc-node`: downloaded on first libp2p use, digest checked, random token, loopback only, killed with the app.
6. Moderation (AGENTS.md, 3 layers): local frame check on remote video, Report and Hide in the call window.
7. Mute, camera off, hang up; ringing timeout; clean release of mic and camera on close or crash.
8. Docs: `updates.ts`, `#guide-modal`, CHANGELOG, README, CONTEXT.

## Status
🟡 IN_PROGRESS (2026-12-10)

## Plan

### Shape
Page (iframe) = signaling, state machine, moderation. Call window (bundled `call.html`) = all call UI and webview media.
Rust host = dumb relay between the two, plus native media for `rust` and the sidecar for `libp2p`.

### Files and owners
- **[core]:** `apps/desktop/**`, `.github/workflows/desktop.yml`, `ui/vite.config.ts` (second input `call.html`),
  `ui/src/{calls,callMedia,freenet,logfold,platformBridge,rtcNode,callLibp2p}.ts`.
- **[ui]:** `ui/call.html`, `ui/index.html`, `ui/src/{callWindow.ts,callWindow.css,callGlue.ts,chatGlue.ts,messengerShell.ts,messengerChat.ts,messengerChat.css,preferences.ts,updates.ts}`.
- **[test]:** `ui/tests/`, `CHANGELOG.md`, `README.md`.

Reuse: `encryptDirectMessage` / `decryptChatMessage` (sealing), `stateSlot`, `post_to_frames`, `bundled_response`,
`analyzeImageFile` + `isFrameBlocked`, `hideAuthorWithToast`, `freenet.reportPost`, `confirmDialog`, `install.rs`
verify/write code (phase B), `audio.rs` cpal capture (phase C), spore `rtc.rs` / `rtcNode.ts`, libp2p-rtc `media.js`.

### Signal contract (`calls.ts`)
```
CallSignal = { v:1, call: <32 hex random>, kind: "invite"|"accept"|"decline"|"hangup",
  from: <hex>, to: <hex>, media: "audio"|"video", transport: "webrtc"|"libp2p",
  sdp?: string, p2p?: { peerId: string, hint: string },
  reason?: "busy"|"declined"|"unsupported"|"timeout"|"ended"|"failed" }
```
Log entry in `inbox/<peer>`: `{ type:"call_signal", to, enc_pub, to_enc_pub, text:"e2e:…", copies? }`, where `text` is the
sealed `CallSignal`, `copies` capped at 4 recent device keys per side (64 KB body limit).
- `STATE_SUBJECT.call_signal = b => b.to`: one slot per author and peer, so logs do not grow.
- `accept` and `decline` are also written to `inbox/<me>` (no PoW) so my other devices stop ringing.
- Receiver: `e.author` verified by `LogStore`; require plaintext `from === e.author`, `to === me`; dedup by `sig`;
  process my own signals first; ignore an invite older than 120 s (`e.ts`) or whose call id is already handled.
- No trickle ICE: one offer, one answer, gathered for at most 4 s. STUN `stun:stun.l.google.com:19302`, no TURN.
- Ringing timeout 60 s (caller sends `hangup`/`timeout`). Busy: `decline`/`busy`. ICE `failed`, or `disconnected` for 15 s: end.
- No contract change, no re-key; old clients skip the unknown type, so nothing for `legacy.ts`.

**May ring me:** calls enabled, not me, not `isBlocked` / `isAuthorHidden`, and I have sent at least one message in that
DM (receiving one is not enough). Otherwise drop silently, no reply. Secret Chats and Notes have no call button.

**Transport choice:** caller setting `libp2p` -> invite `libp2p`, else `webrtc`. A `libp2p` invite to a callee not set to
`libp2p` -> `decline`/`unsupported` (they never download the sidecar by ringing). A `webrtc` invite is answered with the
`auto` choice when the setting is `auto` or `libp2p`; `auto` = webview if the app offers it, else rust.

### IPC contract (all JSON, `v:1`)
Bridge (new, on `__radicaNative`): `callCapabilities(): string` = `{"v":1,"backends":["webview"]}`; `call(json): void`
(IPC `call:<json>`, accepted only from a Radica URL, max 256 KB). No method or empty `backends` or `v !== 1`: no button.
Phase A: Windows and macOS `["webview"]`, Linux `[]`; always `[]` if the binary has no `call.html`.

Page -> host (`call(...)`), window ops forwarded as `window.radicaCall(obj)`:

| msg | host |
|---|---|
| `{op:"open", call, role:"caller"\|"callee", media, backend:"webview"\|"rust"\|"libp2p", peer:{key,name}, offer?, p2p?}` | open the window, hold until `ready`. A second call: reply `{ev:"error",call,code:"busy"}`. Host drops any `node` field and sets its own for libp2p |
| `{op:"answer", call, sdp?, p2p?}` | forward (caller got `accept`) |
| `{op:"verdict", call, blocked:boolean, label?:string}` | forward |
| `{op:"end", call}` / `{op:"reset"}` | destroy the window (releases mic and camera); `reset` = any call, sent on page load |

Window -> host (`window.ipc.postMessage("cw:"+json)`), to the page as `{type:"radica_call", msg}`:

| msg | meaning |
|---|---|
| `{ev:"ready"}` | host only: sends the held `open` |
| `{ev:"offer", call, sdp?, p2p?}` | caller media ready, page sends `invite` |
| `{ev:"answer", call, sdp?, p2p?}` | callee pressed Accept, page sends `accept` |
| `{ev:"decline"\|"hangup", call, reason?}` | page signals, then sends `end` |
| `{ev:"connected", call}` | stop the ring timer |
| `{ev:"frame", call, jpeg}` | base64 JPEG of remote video, max 320 px, every 3 s |
| `{ev:"report", call, reason}` / `{ev:"hide", call}` | Layer 3 |
| `{ev:"error", call, code, message}` | media or device failure |
| `{ev:"closed", call}` | host-made: user closed the window; page sends `hangup` |

Phase C (`rust`): the window is UI only. It posts `{ev:"accept",call}` and `{ev:"mute",call,on}`, which the host consumes
and turns into `answer` / `offer` / `connected`; the page contract does not change.

The page accepts `radica_call` only if `event.source` is `window.parent` or `window`, and only for the current call id.
The host sends call messages only while the main webview is on a Radica URL.

### TS interfaces between core and ui
- `calls.ts`: `getCallsEnabled/setCallsEnabled`, `getCallBackend/setCallBackend` (keys `radica_calls_enabled`,
  `radica_call_backend`, per device), `callCaps()`, `canCall()`, `createCallController({ me, send(peer,signal), host(msg),
  canRing(peer), peerName(peer), notify(text), now })` -> `{ start(peer, media), onSignal(signal, author, ts),
  onWindowEvent(msg), end(reason) }`. `frame` / `report` / `hide` are handled by `callGlue.ts`, not the controller.
- `freenet.ts`: `sendCallSignal(identity, peer, signal)`, `onCallSignal(cb(signal, author, ts)): unsubscribe`, `canRingMe(peer)`.
- `callMedia.ts`: `createCallMedia({ onState, onRemoteStream })` -> `{ offer(media): Promise<{sdp?,p2p?}>,
  answer(media, offer): Promise<{sdp?,p2p?}>, accept(answer), setMuted(on), setCameraOff(on), localStream, close() }`;
  `sampleFrame(video): Promise<string|null>`. The callee captures only after Accept.

### A. Native call window, DM signaling, webview audio and video
Call window: second tao window created from a `UserEvent` (never inside the IPC handler), own `WebContext` dir
`<mode dir>-call`, same `with_https_scheme(true)`, navigation locked to `BUNDLED_ORIGIN + "call.html"`, new windows
denied, no `__radicaNative`. Its permission handler allows Camera, Microphone, Autoplay and denies the rest; the main
window is unchanged. Denied devices (incl. Windows privacy settings) show an error and end the call.

### B. libp2p through `rtc-node`
**Ask the maintainer first.** (1, recommended) mirror one `rtc-node` build (MIT, keep the licence) into a Radica release
and pin URL + sha256 in source: real pinning, manual bumps. (2) spore's way: follow `nightly`, check the digest GitHub
lists: integrity only, whoever pushes to `trunk` runs code on users' machines.

> Decided (maintainer, 2026-12-10): "like in spore", so option 2: follow `nightly` and check the GitHub digest.
- `rtc_node.rs`: download on first use (`ureq`, `sha2`), `--state-dir`, `--allow-origin <BUNDLED_ORIGIN without the
  slash>`, `--ws-listen 127.0.0.1:<free port>`, `--token <32 random bytes>` (`getrandom`); kill on call-app exit
  (`event_loop.run` runs no destructors, so kill explicitly) plus Job Object / pdeathsig. Host adds `node: ws://…?token=` to
  `open`; the page never sees the token.
- Window: `rtcNode.ts` (port), `callLibp2p.ts` (WebCodecs VP8/Opus, `media.js` framing) on `/radica/call/video/1` and
  `/radica/call/audio/1`. Accept a channel only if `channel.peer` equals the `peerId` from the sealed signal.
- Capabilities: add `"libp2p"` on Windows only. No fallback to WebRTC when the caller chose libp2p.

### C. Rust backend (`webrtc-rs`), audio only
`call_rtc.rs`: port spore `rtc.rs` (`webrtc` / `rtc` 0.21, `opus` 0.4, tokio); capture and playback with `cpal` in Rust,
no PCM through the webview. Non-trickle, same STUN, remote video m-line unused. CI needs cmake (libopus). Adds `"rust"`
on all OSes; Linux becomes `["rust"]`. Window and page show "Audio only".

### Moderation (3 layers)
1. Local: remote video starts blurred; each `frame` goes to `analyzeImageFile`; `verdict.blocked =
   isFrameBlocked(res, NSFW_SENSITIVE)` (fail closed: `unverified` stays blurred, labelled). Re-blur on any later bad frame.
2. Hidden / blocked / curator-hidden authors never ring; hidden mid-call ends it. No text or public content, so no
   profanity mask, media reports or AI holds.
3. Call window: **Report** -> `freenet.reportPost(peer, "call:<call>", reason)` (own blocklist only, like private chat;
   no audio or video is recorded or attached) and **Hide** -> `hideAuthorWithToast(peer)` + end.

### Privacy
Off by default. A call button pressed while off asks to enable (`confirmDialog`: the other person sees your IP address,
Google's STUN server sees it too; with libp2p, relays see it). Settings has the switch and the backend select.

### CONTEXT.md
Added: "Calls" section (Call signal, Call window, Call backend) and the decision reversing 2026-11-23.

## Tasks

### Phase A (webview; testable on two Windows machines)
- [~] builder [core] core-1: spike in `web.rs`: second window on `call.html` (temporary static page), permission handler, `CloseRequested` by window id; confirm camera + mic on Windows and release on close. Stop and report if it fails.
  > not run (2026-12-10): code written and built on Windows, NOT run on camera/microphone hardware. One PC is enough: `npm run build` in ui/, then `RADICA_CALL_SPIKE=1 cargo run --manifest-path apps/Cargo.toml --bin radica` (debug builds only). The call window opens at start as an outgoing video call to nobody and stays open when Radica loads (debug builds ignore the page's `reset` for it). It must show your video with no permission prompt, and the camera light must go off when it is closed; also try with the camera denied in Windows privacy settings. Tick core-1 when it passes, then drop the spike hook in `web.rs` and the `spike` exception in `call.rs`.
  > ui (2026-12-10): `call.html` is now the real page and the page sends `{op:"reset"}` on load, which closes the `RADICA_CALL_SPIKE` window as soon as Radica loads. Run the camera check with a real call instead (voice/video button in a DM), or hold the node page back; the spike hook can be dropped.
- [x] [core] core-2: `ui/src/calls.ts` (types, parse/validate, prefs, transport choice, controller, timeouts, dedup).
- [x] [core] core-3 (after: core-2): `freenet.ts` `sendCallSignal` / `onCallSignal` / `canRingMe`, sealing helper shared with `sendChatMessage`; `logfold.ts` `STATE_SUBJECT.call_signal`.
- [x] [core] core-4 (after: core-2): `ui/src/callMedia.ts` (webview `RTCPeerConnection`, mute, camera off, `sampleFrame`, stop all tracks on close); `vite.config.ts` second input.
- [x] [core] core-5 (after: core-1): `platformBridge.ts` + `web.rs` bridge and relay per the IPC contract, with Rust tests; camera usage string in `desktop.yml`.
- [x] [ui] ui-1 (after: core-4): `call.html`, `callWindow.ts`, `callWindow.css` (ringing, Accept/Decline, mute, camera off, hang up, blur, Report, Hide, errors; keyboard and labels).
  > core: `ui/call.html` is the spike placeholder (inline script), replace it with the real page + `src/callWindow.ts` (it is already a Vite input). Define `window.radicaCall(msg)` (open, answer, verdict) BEFORE posting `{v:1,ev:"ready"}`; post with `window.ipc.postMessage("cw:"+JSON.stringify(msg))`, every message with `v:1` and `call` (except `ready`). Media: `createCallMedia({onState,onRemoteStream})` from `callMedia.ts`: caller `offer(media)` -> post `{ev:"offer",sdp}`; callee, only after Accept, `answer(media,{sdp:open.offer})` -> post `{ev:"answer",sdp}`; on the `answer` message `accept({sdp})`. `onState`: "connected" -> post `connected`; "failed" -> post `{ev:"hangup",reason:"failed"}`. getUserMedia/offer/answer rejections -> `{ev:"error",code:e.name,message}` (`message` is shown to the user as is). `sampleFrame(video)` every 3 s -> `{ev:"frame",jpeg}` when not null. Remote video starts blurred and is blurred again on `verdict.blocked`.
- [x] [ui] ui-2 (after: core-3, core-5): call buttons in `messengerShell.ts` / `messengerChat.ts`, `callGlue.ts` (controller wiring, frame moderation, report, hide, `reset` on load), init from `chatGlue.ts`.
  > core: per identity, `const calls = createCallController({ me, send: (peer, s) => freenet.sendCallSignal(identity, peer, s), host: callHost, canRing: (p) => freenet.canRingMe(p), peerName, notify })`; `freenet.onCallSignal((s, a, ts) => calls.onSignal(s, a, ts))` (returns unsubscribe); `window.addEventListener("message", (e) => { const m = readCallEvent(e, window); if (m) calls.onWindowEvent(m); })`; `callHost({v:1,op:"reset"})` on load. Button shown when `canCall()`; if `!getCallsEnabled()` ask (confirmDialog) and `setCallsEnabled(true)`, then `calls.start(peer, "audio"|"video")`. callGlue handles `frame` (-> `callHost({v:1,op:"verdict",call,blocked,label})`), `report` (`freenet.reportPost(peer, "call:"+call, reason)`) and `hide` (`hideAuthorWithToast(peer)` + `calls.end()`); remember `peer.key` per call id from the `open` message passed to `host`. On sync updates call `calls.end()` if the peer became hidden.
- [x] [ui] ui-3 (after: core-2): Calls section in Settings (`index.html`, `preferences.ts`), enable warning.
  > core: `getCallsEnabled/setCallsEnabled`, `getCallBackend/setCallBackend` ("auto"|"webview"|"rust"|"libp2p"), `callCaps()` in `calls.ts`. Offer only "auto" plus the backends in `callCaps()`; hide the section when `!canCall()`.
- [x] [ui] ui-4 (after: ui-1..3): `updates.ts` entry and `#guide-modal` section.
- [x] [test] test-1 (after: core-2, core-3): `ui/tests/calls.test.ts`: contact / hidden / disabled gate, forged `from`/`to`, stale and duplicate invite, other-device answer, busy, timeout, transport table, slot id, no chat message or notification from a `call_signal`.
  > tester (2026-12-10): `ui/tests/calls.test.ts`, 30 tests, all pass (real `FreenetClient` and `callGlue.ts`; only node-unloadable assets and the image model are stubbed).
- [ ] [test] test-2 (after: ui-4): `npm test`, `npm run build`, `cargo test --manifest-path apps/Cargo.toml`; manual two-machine run (voice, video, decline, timeout, close window, kill app, hidden caller, signaling delay noted); AGENTS.md rules, `CHANGELOG.md`, `README.md`.
  > core: not verified on hardware: delivery delay of the answer through Freenet versus WebRTC's own ICE timeout on the callee (the callee starts checking before the caller has the answer); note the delay in the two-machine run.
  > tester (2026-12-10): passed on Windows: `npm test` 972/972, `npm run build`, `cargo build` and `cargo test` for apps/ (53), `npm run cli:build`; AGENTS.md rules, CHANGELOG, README. NOT run: anything with a window, camera, microphone or second machine; Linux and macOS builds. Open until the maintainer has run the steps below.
  > manual, camera (core-1, one Windows PC): `npm run build` in ui/, then in PowerShell `$env:RADICA_CALL_SPIKE=1; cargo run --manifest-path apps/Cargo.toml --bin radica`. The call window opens by itself: your video shows with no permission prompt; close it and the camera light goes off; deny the camera in Windows privacy settings and run again: an error is shown.
  > manual, two machines: the desktop app loads the node's published Radica web, which has no call buttons until this UI is published (or is run from the bundled copy, "Open without Freenet", not checked with a running node). Then, two identities that have messaged each other, calls on: 1) voice call, both hear, mute works; 2) video call, remote video blurred then cleared, camera off works; 3) Decline; 4) no answer for 60 s: both windows end, callee sees "Missed call"; 5) close the call window mid-call and while ringing; 6) kill the app mid-call: the other side ends (about 15 s) and the camera light goes off; 7) Hide Author, then call again from the hidden side: nothing rings; 8) Report: entry on the blocklist; 9) note how long ringing and the answer take through Freenet, and whether ICE gives up before the answer arrives.
  > tester notes, not failures: a device of mine that is busy (or cannot take the transport) declines for all my devices (as specified; matters for phase B settings); two people calling each other at once both get "is on another call"; the 2026-12-10 `updates.ts` entry and guide announce Windows and macOS, neither run on hardware yet.

### Phase B (libp2p; after phase A and the pinning decision)
- [x] [core] core-6: `apps/desktop/src/rtc_node.rs` (download, verify, token, start, kill), `node` injection, capability; Rust tests.
  > core (2026-12-10): `rtc_node.rs`. Differences from the plan: the node is stopped at the end of each call (not only on exit), so nothing stays on the network between calls; the job object is Windows only (libp2p is offered only on x86-64 Windows, so no pdeathsig). No rtc-node binary was downloaded or run.
- [x] [core] core-7: `rtcNode.ts`, `callLibp2p.ts` behind the `callMedia` interface, libp2p path in `calls.ts`.
  > core (2026-12-10): `rtcNode.ts`, `callLibp2p.ts`. `media.js`'s type-0 config message is neither sent nor read (codecs are fixed). New host -> window message `{v:1,op:"progress",call,received,total}`. A libp2p caller waits up to 6 min for its own offer (download), then rings 60 s from the invite; a callee that must download at the first invite can miss that call. `p2p.hint` limit is now 8 KiB.
- [x] [ui] ui-5 (after: core-7): `libp2p` option, window uses it, download progress/errors, `updates.ts`, guide.
  > core: in `callWindow.ts` type `radicaCall` as `WindowMessage` (`calls.ts`). On `open` with `backend === "libp2p"` use `createCallLibp2p(m.node!, {onState,onRemoteStream})` (`callLibp2p.ts`) instead of `createCallMedia` (same `CallMedia` interface, so create it on `open`, not at load); pass `{ sdp: m.offer, p2p: m.p2p }` to `answer`. `offer`/`answer` return `{p2p}`: post it as today (`{ev:"offer",...d}`). `onRemoteStream` is called again when the first video frame arrives: keep assigning `srcObject`. `progress` -> "Downloading libp2p… N%" (`total` may be null; it arrives before `open`, so before `call` and the name are known). Errors arrive in the page, which ends the call with a toast. Settings: add `libp2p` to `BACKEND_LABELS` (`preferences.ts`; unlabelled backends are not listed), and say rtc-node (about 43 MB, from libp2p-rtc's nightly) is downloaded on first use, that the other side needs the same setting, and that relays see your IP.
  > ui (2026-12-10): done in `callWindow.ts`, `call.html`, Settings, `updates.ts`, guide; `npm run build` and `npm test` 972/972. No window was opened: the libp2p path is not run.
- [x] [test] test-3 (after: ui-5): tests for framing and peer-id check; `unsupported` error; no orphan `rtc-node` after exit.
  > core: pure exports to test: `packChunk`, `parseChunk`, `createPeerGate`, `VIDEO_PROTOCOL`, `AUDIO_PROTOCOL` (`callLibp2p.ts`), `RtcNode` (`rtcNode.ts`, with a fake `WebSocket`), `sdpHasVideo` (`callMedia.ts`), `SETUP_TIMEOUT_MS` and the libp2p ring timer, `rust` -> `media: "audio"` (`calls.ts`). CHANGELOG, README, CONTEXT do not mention phases B and C yet (CONTEXT: the nightly + digest decision).
  > tester (2026-12-10): `ui/tests/callBackends.test.ts` (framing, peer-id gate, rtc-node client, libp2p media with fakes, webview side of a mixed call, `rust` call window) and 5 libp2p/rust tests in `calls.test.ts`. No orphan: Rust `closing_the_job_ends_the_child` (a stand-in process, not `rtc-node`). CHANGELOG, README, CONTEXT now cover B and C. No `rtc-node` was downloaded or run.

### Phase C (Rust, audio only; after phase A)
- [x] [core] core-8: `apps/desktop/src/call_rtc.rs` + cpal playback, `accept`/`mute` handling, capabilities, CI deps; Rust loopback test.
  > core (2026-12-10): `call_rtc.rs`. Loopback between two engines and the refusal of a video offer are tested; no microphone, speaker, STUN or browser peer was used. New host -> window message `{v:1,op:"state",call,state:"connected"|"disconnected"|"failed",message?}`. On a `rust` device the call is `audio` in `open` and in the signals. CI relies on the runners' own cmake; Linux and macOS builds not run.
  > fail: `web.rs` action loop: when `open_call_window` fails, the queued `StartEngine` still runs and the page's later `end` is ignored (`relay.current` is already None), so a `rust` caller's microphone stays on with no window until another call ends or the app quits. Drop the remaining actions (or `_engine`) on that error path. Found by reading the code, no test can reach the event loop.
  > fixed (core, 2026-12-10): the loop now runs through `call::Relay::perform`, which drops everything queued after a window that did not open; test `a_window_that_cannot_open_starts_neither_microphone_nor_node`. `rtc-node` did not leak (a node arriving for an ended call is dropped, which kills it) but was still downloaded and started; it no longer is. `cargo build`, `cargo test` pass (66).
- [x] [ui] ui-6 (after: core-8): `rust` option, "Audio only" in window and Settings, `updates.ts`, guide.
  > core: **needed before Linux ships** (its only backend is `rust`, and the window still uses webview media). On `open` with `backend === "rust"` create no media and post no `offer`/`answer`/`connected`: caller shows "Calling…", callee on Accept posts `{v:1,ev:"accept",call}`; Mute posts `{v:1,ev:"mute",call,on}`; camera button hidden; "Audio only" shown. Status comes from `{op:"state"}` (`message` on failure is shown as is). Decline and Hang up post as today. Webview side of a mixed call: after `answer`/`accept` resolves, `rtc.audioOnly` true means show "Audio only" and hide the camera button. Add `rust` to `BACKEND_LABELS`. `updates.ts` / guide: Linux now has voice calls.
  > ui (2026-12-10): done in `callWindow.ts`, `call.html`, Settings, `updates.ts`, guide; `npm run build` and `npm test` 972/972. No window was opened: the `rust` path is not run.
- [ ] [test] test-4 (after: ui-6): webview <-> rust and Linux manual run; full checks; close spec and `ISSUES.md` row.
  > tester (2026-12-10): full checks pass on Windows: `npm test` 989/989, `npm run build`, `npm run cli:build`, `cargo build` and `cargo test` for apps/ (65). Not closed: core-8 reopened, and no manual run (no window, camera, microphone, second machine, Linux or macOS).
  > WebView2 and `ws://127.0.0.1` (libp2p), from code, not run: the call window's handler denies every kind wry does not name (`PermissionKind::Other`). WebView2's SDK (listed up to 1.0.3800.47) has no local-network-access kind, and its team said in MicrosoftEdge/WebView2Feedback#5456 (Runtime 143) that those requests are allowed by default. So no block is expected today; if a later runtime raises it as a permission request, the handler would refuse it and the call would end with "Cannot reach rtc-node". Check step 2 below.
  > manual 1, mixed (two Windows PCs, one with backend Rust WebRTC): video call each way becomes a voice call, both say "Audio only", both hear, mute works, the camera light stays off, the microphone indicator goes off on hang up.
  > manual 2, libp2p (two x86-64 Windows PCs, both libp2p): first call shows the download; video and audio arrive, remote video blurred then cleared. If it ends with "Cannot reach rtc-node", suspect the permission handler above. After hang up, after closing the window and after killing Radica in Task Manager, no `rtc-node-windows-x86_64.exe` remains.
  > manual 3, Linux: build it (CI job too, for cmake/libopus), call a Windows PC both ways, second call in the same session still opens a window, close the window while ringing, microphone released.
