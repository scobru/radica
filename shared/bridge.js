// Pure, zero-dependency Matrix <-> Radica relay mapping (TASK-026). Shared by `bridge-matrix/` and `ui/src/bridge.ts`.
// No IO: callers fetch events, resolve display names and sign/append entries.

export const RELAY_NET = "matrix";
export const RELAY_TAG = "[Matrix]";
export const BRIDGE_CONTENT_KEY = "org.radica.bridge";
export const MAX_NAME = 64;
export const MAX_TEXT = 4000;

// C0/C1 controls, zero-width and bidi override/isolate chars: they let a name fake a line break or reorder the prefix.
const INVISIBLE_RE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
// One pictograph with its skin tone or U+FE0F. No lookbehind and no `v` flag: older web views cannot parse them.
const PICT = "(?:\\p{Emoji_Modifier_Base}\\p{Emoji_Modifier}|\\p{Extended_Pictographic}\\ufe0f?)";
const EMOJI_RE = new RegExp(
  `^(?:\\p{Regional_Indicator}{2}|[0-9#*]\\ufe0f?\\u20e3|\\u{1f3f4}\\u{e0067}\\u{e0062}(?:\\u{e0065}\\u{e006e}\\u{e0067}|\\u{e0073}\\u{e0063}\\u{e0074}|\\u{e0077}\\u{e006c}\\u{e0073})\\u{e007f}|${PICT}(?:\\u200d${PICT}){0,3})$`,
  "u",
);
// The zero-width joiners inside an emoji, which `cleanText` keeps: they hold its parts together.
const JOINED_RE = new RegExp(`${PICT}(?:\\u200d${PICT})+`, "gu");
// Same set as INVISIBLE_RE minus \n and \t, for message bodies.
const TEXT_CTRL_RE = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g;
const MEDIA_TAG_RE = /\[radica-cm1:[^\]]*\]/gi;
// The bracket of an attachment tag; only a bridge may write one, after its own scan (TASK-168).
const MEDIA_OPEN_RE = /\[(?=radica-cm1:)/gi;
const RELAY_RE = /^\[(Matrix|Telegram)\] ([^\[\]:\n]{1,64}): ([\s\S]*)$/;
const MEDIA_KIND = { "m.image": "image", "m.file": "file", "m.video": "video", "m.audio": "audio" };

/** Display name safe for a relay prefix: no controls/invisibles, no `[`, `]`, `:`, single spaces, max 64 code points. */
export function cleanName(name) {
  const s = String(name ?? "")
    .replace(INVISIBLE_RE, " ")
    .replace(/[\[\]:]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return Array.from(s).slice(0, MAX_NAME).join("").trim();
}

/** Message body: drop controls/invisibles (keep newlines, tabs and joined emoji), CRLF -> LF, max 4000 code points. */
export function cleanText(text) {
  const raw = String(text ?? "").replace(/\r\n?/g, "\n");
  let s = "";
  let at = 0;
  for (const m of raw.matchAll(JOINED_RE)) {
    s += raw.slice(at, m.index).replace(TEXT_CTRL_RE, "") + m[0];
    at = m.index + m[0].length;
  }
  s += raw.slice(at).replace(TEXT_CTRL_RE, "");
  return Array.from(s).slice(0, MAX_TEXT).join("").replace(/\u200d$/, ""); // the cut can fall inside an emoji
}

/** The one spelling of `s` when it is exactly one emoji (U+FE0F where the emoji needs it, nowhere else), else "". */
export function reactionEmoji(s) {
  if (typeof s !== "string" || !EMOJI_RE.test(s)) return "";
  return s
    .replaceAll("\ufe0f", "")
    .replace(/^[0-9#*]/, "$&\ufe0f")
    .replace(/(?!\p{Emoji_Presentation})\p{Extended_Pictographic}(?!\p{Emoji_Modifier})/gu, "$&\ufe0f");
}

/** How many people a bridge's `chat_react` stands for; anything malformed is one. */
export const reactionCount = (n) => (Number.isInteger(n) && n >= 1 && n <= 9999 ? n : 1);

/** Strip a Matrix reply fallback: leading `> ` quote lines and the blank line after them. */
export function stripReplyFallback(body) {
  const lines = String(body ?? "").split("\n");
  let i = 0;
  while (i < lines.length && lines[i].startsWith(">")) i++;
  if (i === 0) return lines.join("\n");
  if (i < lines.length && lines[i] === "") i++;
  return lines.slice(i).join("\n");
}

/**
 * `<tag> <name>: <text>` (`[Matrix]` or `[Telegram]`), the plaintext a bridge posts into the Radica room. An attachment tag
 * typed by hand is defused after `cleanText` (which can complete one), by replacing: removing could join an outer one.
 */
export function relayText(name, text, tag = RELAY_TAG) {
  return `${tag} ${cleanName(name) || "unknown"}: ${cleanText(text).replace(MEDIA_OPEN_RE, "(")}`;
}

/**
 * Parse a relay line into `{net, name, text}`, or null. Callers MUST apply it only when the sender
 * is a bridge of the room (`room.bridges`), otherwise any member could pose as a bridged user.
 */
export function parseRelay(text) {
  const m = RELAY_RE.exec(String(text ?? ""));
  if (!m || cleanName(m[2]) !== m[2]) return null;
  return { net: m[1].toLowerCase(), name: m[2], text: m[3] };
}

/** Localpart of a Matrix user id (`@alice:example.org` -> `alice`). */
export function mxidLocalpart(mxid) {
  const s = String(mxid ?? "");
  const m = /^@([^:]+)/.exec(s);
  return m ? m[1] : s;
}

/**
 * Matrix timeline event -> Radica relay plaintext, or null when it must not be relayed:
 * not `m.room.message` or `m.sticker`, sent by the bot itself, carrying `org.radica.bridge` (loop guard),
 * `m.notice`, an edit, redacted/empty. Non-text msgtypes become a "sent a/an <kind> (not bridged)" line.
 */
export function matrixToRadica(event, botMxid, displayName) {
  if (!event || (event.type !== "m.room.message" && event.type !== "m.sticker")) return null;
  if (botMxid && event.sender === botMxid) return null;
  const c = event.content;
  if (!c || typeof c !== "object" || c[BRIDGE_CONTENT_KEY]) return null;
  if (c["m.relates_to"]?.rel_type === "m.replace" || c["m.new_content"]) return null;
  const name = cleanName(displayName) || cleanName(mxidLocalpart(event.sender)) || "unknown";
  if (event.type === "m.sticker") {
    if (typeof c.url !== "string" || !c.url) return null; // redacted
    return relayText(name, `${typeof c.body === "string" ? cleanText(c.body).trim() : ""} (sticker)`.trim());
  }
  const kind = MEDIA_KIND[c.msgtype];
  if (kind) return relayText(name, `sent ${/^[aeiou]/.test(kind) ? "an" : "a"} ${kind} (not bridged)`);
  if (c.msgtype !== "m.text" && c.msgtype !== "m.emote") return null; // m.notice, unknown types
  if (typeof c.body !== "string") return null;
  const body = stripReplyFallback(c.body).trim();
  if (!body) return null;
  return relayText(name, c.msgtype === "m.emote" ? `* ${body}` : body);
}

/**
 * Radica plaintext room message -> Matrix send request `{txnId, content}`, or null when empty.
 * `msg = {id, sender, text}`; `name` is the verified profile name (falls back to the first 8 hex of the key).
 * `txnId = msg.id` so a retried send is deduplicated by the homeserver.
 */
export function radicaToMatrix(msg, name, roomId) {
  if (!msg || typeof msg.id !== "string" || !msg.id) return null;
  const text = cleanText(String(msg.text ?? "").replace(MEDIA_TAG_RE, "[media, open in Radica]")).trim();
  if (!text) return null;
  const who = cleanName(name) || String(msg.sender ?? "").slice(0, 8) || "unknown";
  return {
    txnId: msg.id,
    content: { msgtype: "m.text", body: `${who}: ${text}`, [BRIDGE_CONTENT_KEY]: { room: roomId, msg_id: msg.id } },
  };
}

/** True when `sender` is a bridge of the room: its lines are never relayed as a member's own (see `crossRelay`). */
export function skipOutbound(sender, bridges) {
  if (!bridges || typeof sender !== "string") return false;
  const s = sender.toLowerCase();
  return Object.keys(bridges).some((k) => k.toLowerCase() === s);
}

/** How long a link code works. The client sets `exp` = now + this; the bridge tolerates as much clock skew again. */
export const LINK_TTL_MS = 10 * 60_000;

const LINK_LINE_RE = /radica-(un)?link/i;
const LINK_CODE_RE = /radica-link\W*([0-9a-f]{32})([0-9a-f]{16})(?![0-9a-f])/gi;
const USER_RE = { telegram: /^[a-z][a-z0-9_]{3,31}$/i, matrix: /^@[a-z0-9._=\/+-]+:[a-z0-9.:[\]-]+$/i };

/** True for any text naming a link command, valid or not: a bridge never relays it, either way. */
export const isLinkLine = (text) => LINK_LINE_RE.test(cleanText(text));

/** True when the whole message is `radica-unlink` (a quote of the bridge's own hint must not unlink the quoter). */
export const isUnlinkLine = (text) => /^\s*radica-unlink\s*$/i.test(cleanText(stripReplyFallback(text)));

/** The line to paste in the outside group: the secret and the first 16 hex of the request hash. */
export const linkLine = (secret, h) => `radica-link ${secret}${h.slice(0, 16)}`;

/** Every link code in `text`, wherever it stands: once seen it is public, so it must be used up. */
export function linkCodes(text) {
  return [...cleanText(text).matchAll(LINK_CODE_RE)].map((m) => ({ secret: m[1].toLowerCase(), prefix: m[2].toLowerCase() }));
}

/** The username (Telegram, no `@`) or Matrix id when it has the network's format, else "". */
export const cleanBridgeUser = (net, user) =>
  typeof user === "string" && user.length <= 255 && Object.hasOwn(USER_RE, net) && USER_RE[net].test(user) ? user : "";
