// Telegram side of the bridge (tasks/071-telegram-bridge.md): env config and a Bot API client (native fetch) with the
// six methods `createBridge` calls. `sync` answers in Matrix /sync shape, so consent, queue, loop guard and state are shared.
// The bot token is part of every API URL: no URL and no fetch error message ever leaves this file.
import { join } from "node:path";
import { parseBridgeRooms, positiveInt, sharedConfig } from "../../bridge-matrix/src/config.js";
import { cleanText, reactionEmoji, relayText } from "../../shared/bridge.js";
import { askRaw, DEFAULT_MODEL } from "../../attester/src/openrouter.js";
import { MAX_IMAGE } from "./images.js";
import { createModerator } from "./moderation.js";

const REQUEST_TIMEOUT_MS = 30_000;
const FILE_TIMEOUT_MS = 15_000;
const REACTION_TIMEOUT_MS = 10_000;
// The reactions a bot may set (Bot API, ReactionTypeEmoji, 2027-01-01), spelled its way: no U+FE0F.
const TELEGRAM_REACTIONS = new Set(
  ("❤ 👍 👎 🔥 🥰 👏 😁 🤔 🤯 😱 🤬 😢 🎉 🤩 🤮 💩 🙏 👌 🕊 🤡 🥱 🥴 😍 🐳 ❤\u200d🔥 🌚 🌭 💯 🤣 ⚡ 🍌 🏆 💔 🤨 😐 🍓 🍾 💋 🖕 😈 😴 😭 🤓 👻 👨\u200d💻 👀 🎃 🙈 " +
    "😇 😨 🤝 ✍ 🤗 🫡 🎅 🎄 ☃ 💅 🤪 🗿 🆒 💘 🙉 🦄 😘 💊 🙊 😎 👾 🤷\u200d♂ 🤷 🤷\u200d♀ 😡").split(" "),
);
const NEAREST = { "😂": "🤣", "😮": "😱", "✅": "👌", "🥳": "🎉" };
const TOKEN_RE = /^\d+:[A-Za-z0-9_-]+$/;
const CHAT_ID = /^-\d+$/;

/** `{chats, requests, model}` plus a non-enumerable `key`, or undefined when moderation (TASK-164) is off. */
function moderationConfig(env, rooms, errors, warnings) {
  const on = (env.TELEGRAM_MODERATION || "").trim();
  if (on !== "1") {
    if (on && on !== "0") warnings.push("TELEGRAM_MODERATION must be 1 to turn moderation on: it is off");
    return undefined;
  }
  const key = (env.OPENROUTER_API_KEY || "").trim();
  if (!key) {
    warnings.push("TELEGRAM_MODERATION needs OPENROUTER_API_KEY: moderation is off");
    return undefined;
  }
  const requests = positiveInt(env, "TELEGRAM_MOD_DAILY_REQUESTS", 10, errors);
  return Object.defineProperty({ chats: Object.values(rooms), requests, model: env.MOD_MODEL || DEFAULT_MODEL }, "key", { value: key, enumerable: false });
}

/** Env -> config, or one Error listing every problem. `botToken` is non-enumerable. BRIDGE_* and MATRIX_* are ignored. */
export function loadTelegramConfig(env = process.env) {
  const errors = [];
  const token = (env.TELEGRAM_BOT_TOKEN || "").trim();
  if (!token) errors.push("TELEGRAM_BOT_TOKEN is required (from @BotFather)");
  else if (!TOKEN_RE.test(token)) errors.push("TELEGRAM_BOT_TOKEN is not a bot token (<digits>:<letters>)");

  const { rooms, errors: roomErrors } = parseBridgeRooms(env.TELEGRAM_ROOMS, "TELEGRAM_ROOMS", CHAT_ID, "a Telegram group chat id (a negative number)");
  // a token pasted into TELEGRAM_ROOMS by mistake must not be echoed
  const warnings = roomErrors.map((e) => `${token ? e.replaceAll(token, "***") : e}, pair ignored`);
  if (!Object.keys(rooms).length) warnings.push("TELEGRAM_ROOMS is empty: nothing is bridged");

  const shared = sharedConfig(env, errors);
  const moderation = moderationConfig(env, rooms, errors, warnings);
  const config = {
    rooms,
    ...shared,
    keyFile: join(shared.dataDir, "bridge.key"),
    mediaWasm: env.MEDIA_WASM || new URL("../../ui/src/wasm/media.wasm", import.meta.url).pathname,
    imageScan: env.IMAGE_SCAN !== "0", // the attester's switch too
    matrixMaxPerMin: positiveInt(env, "TELEGRAM_MAX_PER_MIN", 20, errors), // name used by the shared loop: Radica -> remote
    warnings,
    ...(moderation && { moderation }),
  };
  if (errors.length) throw new Error(`Invalid bridge config:\n- ${errors.join("\n- ")}`);
  Object.defineProperty(config, "botToken", { value: token, enumerable: false });
  return config;
}

export class TelegramError extends Error {
  constructor(method, status, description) {
    super(`Telegram ${method} ${status || "failed"}: ${description || ""}`);
    this.status = status;
    this.description = description;
  }
}

export function telegramHint(err) {
  if (err?.status === 401 || err?.status === 404) return "TELEGRAM_BOT_TOKEN is wrong or was revoked";
  if (err?.status === 409) return "another process polls this bot, or a webhook is set";
  return "";
}

const senderName = (m) =>
  m.sender_chat?.title || [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ") || m.from?.username || "";

/** The picture of a sticker or a photo, `{id, uid, fallback, w, h}` (`id` "" = nothing to show but `fallback`), or undefined. */
function imageOf({ sticker, photo }) {
  if (!sticker && !photo?.length) return undefined;
  const files = sticker ? [sticker.is_animated || sticker.is_video ? sticker.thumbnail : sticker] : photo;
  const f = files
    .filter((x) => x?.file_id && x.file_unique_id && !(x.file_size > MAX_IMAGE))
    .sort((a, b) => a.width * a.height - b.width * b.height)
    .at(-1);
  const emoji = Array.from(cleanText(sticker?.emoji)).slice(0, 16).join("");
  const fallback = sticker ? `${emoji} (sticker)`.trim() : "sent a photo (not shown)";
  return { id: f?.file_id ?? "", uid: f?.file_unique_id ?? "", fallback, w: Number(f?.width) || 0, h: Number(f?.height) || 0 };
}

/** How Telegram spells `emoji`, or the nearest it has; "" = nothing like it. */
function telegramReaction(emoji) {
  const e = (NEAREST[emoji] ?? emoji).replaceAll("\ufe0f", "");
  return TELEGRAM_REACTIONS.has(e) ? e : "";
}

/** getUpdates result -> Matrix-shaped `{join, leave}`. Only text messages, stickers, photos and reactions become events. */
export function updatesToRooms(updates, log = () => {}) {
  const join = {};
  const leave = {};
  const roomOf = (chat) => (join[chat] ??= { state: { events: [] }, timeline: { events: [] } });
  for (const u of updates) {
    const m = u.message;
    const member = u.my_chat_member;
    if (member && ["left", "kicked"].includes(member.new_chat_member?.status)) leave[String(member.chat.id)] = {};
    const r = u.message_reaction;
    const who = r?.user ?? r?.actor_chat; // actor_chat: an anonymous admin or a channel
    if (r?.chat && who && !who.is_bot) {
      const chat = String(r.chat.id);
      roomOf(chat).timeline.events.push({
        type: "m.reaction",
        sender: String(who.id),
        origin_server_ts: r.date * 1000,
        on: `${chat}:${r.message_id}`,
        set: (r.new_reaction ?? []).filter((x) => x?.type === "emoji").map((x) => x.emoji),
      });
    }
    if (!m?.chat) continue;
    const chat = String(m.chat.id);
    if (m.migrate_to_chat_id) {
      log(`[bridge] Telegram group ${chat} became a supergroup with id ${m.migrate_to_chat_id}: update TELEGRAM_ROOMS`);
      leave[chat] = {};
    }
    const image = imageOf(m);
    if (typeof m.text !== "string" && !image) continue;
    const sender = String(m.sender_chat?.id ?? m.from?.id ?? "");
    const room = roomOf(chat);
    room.state.events.push({ type: "m.room.member", state_key: sender, content: { displayname: senderName(m) } });
    room.timeline.events.push({
      type: "m.room.message",
      sender,
      username: m.from?.username,
      refused: !!(m.sender_chat || m.from?.is_bot), // may not link: anonymous admins and channels share one id
      event_id: `${chat}:${m.message_id}`,
      origin_server_ts: m.date * 1000,
      content: { msgtype: "m.text", body: m.text ?? m.caption ?? "" },
      ...(image && { image }), // not in `content`: on Matrix that is written by the sender
    });
  }
  return { join, leave };
}

/** What `createBridge` needs to know about Telegram. No Matrix reply stripping: a leading `>` is real text. */
export const TELEGRAM_NET = {
  label: "Telegram",
  toRadica(event, botId, name) {
    if (!event || event.sender === botId) return null;
    const body = String(event.content?.body ?? "").trim();
    return body || event.image ? relayText(name, body, "[Telegram]") : null;
  },
  userOf: (event) => event.username,
  imageOf: (event) => event.image,
  reaction: (event) =>
    event.type === "m.reaction" ? { on: event.on, who: event.sender, set: event.set.map(reactionEmoji).filter(Boolean) } : null,
  /** A bot shows one reaction per message: the most used that Telegram has. */
  pickReactions: (want) => want.filter(telegramReaction).slice(0, 1),
  announcement:
    "🌉 This group is bridged to Telegram. The bridge reads messages in clear and posts them to a Telegram group, where Telegram can read them; remove the bridge member to stop it.",
  hint: telegramHint,
  warnOwn: false,
};

/** @param {{token: string, fetch?: typeof fetch, sleep?: (ms:number)=>Promise<void>, log?: (...a:any[])=>void,
 *  moderation?: {chats: string[], requests: number, model: string, key: string}}} opts */
export function createTelegramClient({ token, moderation, fetch = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  const scrub = (s) => String(s ?? "").replaceAll(token, "***");

  async function call(method, params = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
    let res, json;
    try {
      res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
        method: "POST",
        // fetch writes the multipart header itself, with its boundary
        ...(params instanceof FormData ? { body: params } : { headers: { "content-type": "application/json" }, body: JSON.stringify(params) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      json = await res.json().catch(() => ({}));
    } catch (e) {
      throw new TelegramError(method, 0, scrub(e?.name)); // never e.message: it can carry the URL
    }
    if (res.ok && json?.ok) return json.result;
    const wait = json?.parameters?.retry_after;
    // a reaction just fails, the next tick tries again: waiting here would hold the messages
    if (res.status === 429 && wait > 0 && method !== "setMessageReaction") {
      log(`[bridge] Telegram ${method}: rate limited, waiting ${wait} s`);
      await sleep(wait * 1000);
    }
    throw new TelegramError(method, res.status, scrub(json?.description));
  }

  const mod = moderation && createModerator({ call, ask: (messages) => askRaw({ key: moderation.key, model: moderation.model, fetch }, messages), chats: moderation.chats, requests: moderation.requests, log });

  return {
    ...(mod && { attach: mod.attach }),
    async whoami() {
      const me = await call("getMe");
      if (me.can_read_all_group_messages === false) {
        log("[bridge] warning: privacy mode is on, the bot only sees all messages if it is a group admin (@BotFather /setprivacy -> Disable, then re-add the bot)");
      }
      return { user_id: String(me.id) };
    },
    join: async (chatId) => String((await call("getChat", { chat_id: chatId })).id),
    isEncrypted: async () => false,
    /** `since` = next update_id; `timeout` in ms. Without `since` (first start) only the position is taken: no backfill. */
    async sync({ since, timeout = 0 } = {}) {
      const secs = Math.ceil(timeout / 1000);
      const updates = await call(
        "getUpdates",
        { offset: since ? Number(since) : -1, timeout: secs, allowed_updates: ["message", "my_chat_member", "message_reaction", ...(mod ? ["edited_message"] : [])] },
        secs * 1000 + REQUEST_TIMEOUT_MS,
      );
      const next_batch = updates.length ? String(updates.at(-1).update_id + 1) : since || "0";
      if (!since) return { next_batch, rooms: {} };
      const rooms = updatesToRooms(updates, log);
      if (mod) {
        mod.see(updates);
        // after the new messages: the original was handed over in this sync or an earlier one
        for (const { chat, id } of mod.takeRemoved()) {
          const room = (rooms.join[chat] ??= { timeline: { events: [] } });
          room.timeline.events.push({ type: "m.room.redaction", event_id: `${chat}:${id}:removed`, redacts: `${chat}:${id}`, origin_server_ts: Date.now() });
        }
      }
      return { next_batch, rooms };
    },
    /** The bytes of a Telegram file, or null when it is over `maxBytes`. */
    async fetchFile(id, maxBytes) {
      const { file_path: path } = await call("getFile", { file_id: id }, FILE_TIMEOUT_MS);
      if (typeof path !== "string" || !/^[\w./-]+$/.test(path) || path.includes("..")) throw new TelegramError("getFile", 0, "unexpected file_path");
      try {
        const res = await fetch(`https://api.telegram.org/file/bot${token}/${path}`, { redirect: "error", signal: AbortSignal.timeout(FILE_TIMEOUT_MS) });
        if (!res.ok) throw new TelegramError("file", res.status);
        const chunks = [];
        let size = 0;
        for await (const chunk of res.body) {
          size += chunk.length;
          if (size > maxBytes) return null;
          chunks.push(chunk);
        }
        return Buffer.concat(chunks);
      } catch (e) {
        throw e instanceof TelegramError ? e : new TelegramError("file", 0, scrub(e?.name)); // as in `call`: no e.message
      }
    },
    /** Plain text, no parse_mode. Telegram has no transaction id: `_txnId` and `_extra` are unused. */
    sendText: async (chatId, _txnId, body, _extra) => `${chatId}:${(await call("sendMessage", { chat_id: chatId, text: body })).message_id}`,
    /** One request for a JPEG and its caption (plain text, at most 1024 characters). */
    async sendPhoto(chatId, bytes, caption) {
      const form = new FormData();
      form.append("chat_id", chatId);
      form.append("caption", caption);
      form.append("photo", new Blob([bytes], { type: "image/jpeg" }), "photo.jpg");
      return `${chatId}:${(await call("sendPhoto", form)).message_id}`;
    },
    /** Make the bot's reaction on `on` the one in `want` (none = remove it) and note it in `had`. A refusal (400, 403) is final. */
    async react(chatId, on, want, had) {
      const reaction = want.map((emoji) => ({ type: "emoji", emoji: telegramReaction(emoji) }));
      try {
        await call("setMessageReaction", { chat_id: chatId, message_id: Number(on.split(":").at(-1)), reaction }, REACTION_TIMEOUT_MS);
      } catch (e) {
        if (e.status !== 400 && e.status !== 403) throw e;
        log(`[bridge] Telegram refused a reaction (${e.message}), skipped`);
      }
      for (const emoji of Object.keys(had)) delete had[emoji];
      for (const emoji of want) had[emoji] = "";
    },
  };
}
