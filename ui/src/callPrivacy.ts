// The words around turning a call transport on (TASK-095): the privacy notes Settings, the confirm dialog and the call
// window's enable-and-answer prompt share, and the labels of their buttons. Imports only i18n.ts: bundled in the page
// and in `call.html` alike. Plain text, for `textContent` only. The constants are English: shown with `t()`.
import { msg, t } from "./i18n.ts";

/** `calls.ts` `CallTransport`, repeated so this file imports nothing. */
type Transport = "webrtc" | "libp2p";

/** How each transport is named to the user. */
export const TRANSPORT_NAME: Record<Transport, string> = { webrtc: "WebRTC", libp2p: "libp2p" };

/** What turning a transport on means for privacy (and, for libp2p, the first start's download). */
export const CALL_PRIVACY: Record<Transport, string> = {
  webrtc: msg("WebRTC calls connect your two devices directly: the other person sees your IP address, and Google's STUN server sees it too."),
  libp2p: msg(
    "libp2p calls go through rtc-node: the other person sees your IP address, and so do the libp2p relays a call may pass through. The first start downloads rtc-node (about 43 MB).",
  ),
};

/** Settings' extra note under the libp2p switch on Linux and macOS (TASK-096): video there runs in the call window,
 *  through the system webview's WebCodecs VP8, and falls back to voice per call when that is missing. */
export const LIBP2P_VIDEO_NOTE = msg("On Linux and macOS libp2p video needs the system webview's VP8 video codec; without it libp2p calls are voice only.");

/** The same note with an older host, whose libp2p is voice only on this device (no `videoInWindow`). */
export const LIBP2P_VOICE_NOTE = msg("On this device libp2p calls are voice only.");

/** Who can ring, whatever the transport. */
export const CALL_RINGING_NOTE = msg("Calls ring only while Radica is open, and only people you have written to can ring you.");

/** The call window's button on a call over a transport that is off here. */
export const ENABLE_AND_ANSWER: Record<Transport, string> = { webrtc: msg("Enable WebRTC and answer"), libp2p: msg("Enable libp2p and answer") };

/** The confirm dialog's button (Settings switch on, or a call button with calls off). */
export const ENABLE_SETTING: Record<Transport, string> = { webrtc: msg("Turn on WebRTC calls"), libp2p: msg("Turn on libp2p calls") };

/** The confirm dialog's text before turning `transport` on. */
export const enableConfirmText = (transport: Transport): string =>
  `${t("Turn on {transport} calls?", { transport: TRANSPORT_NAME[transport] })}\n\n${t(CALL_PRIVACY[transport])} ${t(CALL_RINGING_NOTE)}`;

/** The call window's prompt when `name` calls over a transport that is off here. */
export const callingWithText = (name: string, transport: Transport): string =>
  t("{name} is calling you with {transport}", { name, transport: TRANSPORT_NAME[transport] });

/** The callee's status after "Enable … and answer". */
export const startingText = (transport: Transport): string => t("Starting {transport}…", { transport: TRANSPORT_NAME[transport] });

/** The caller's status while the callee turns libp2p on (its first start downloads rtc-node). */
export const peerSetupText = (name: string): string => t("Waiting for {name} to set up libp2p…", { name });
