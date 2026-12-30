// AI moderation of the Telegram group (tasks/164-telegram-moderation.md), with The Gardener's rules: flagged and confirmed
// messages are deleted, the first time with a warning; never a ban or a mute. It runs beside the bridge loop, which never
// waits for it, and changes only `state.mod`: the loop saves it. No user id, name or message text goes into a log line.
import { BATCH, budget, buildMessages, confirmsHold, parseVerdicts } from "../../attester/src/moderator.js";
import { cleanText } from "../../shared/bridge.js";

export const WAIT_MS = 15 * 60_000;
export const WAITING_MAX = 200;
export const WARNED_MAX = 2000;
const TEXTS_PER_PERSON = 2; // of 4 or more texts, one flooder never passes the half at which parseVerdicts refuses an answer
export const NOTICE =
  "🛡️ Moderation is on: an AI service (OpenRouter) reads the messages of this group to find spam and abuse. Flagged messages are deleted; nobody is banned by the bot.";

/**
 * @param {{call: (method: string, params?: object) => Promise<any>, ask: (messages: object[]) => Promise<string>,
 *          chats: string[], requests: number, log?: (...a: any[]) => void, now?: () => number}} opts
 * `call` = Bot API, its errors carry `status`; `requests` = model requests a day. `see` takes getUpdates results and
 * returns at once; `takeRemoved` hands over, once, the messages whose Radica copy must go: `[{chat, id}]`.
 */
export function createModerator({ call, ask, chats, requests, log = () => {}, now = Date.now }) {
  let mod = { used: null, announced: [], warned: [] };
  let waiting = []; // {chat, id, user, text, at}, oldest first
  let removed = [];
  let busy = false;
  let me; // the bot's own user id
  let spentDay = "";
  const noted = new Set(); // chats whose current problem is already logged

  const drop = (chat) => { waiting = waiting.filter((w) => w.chat !== chat); };
  const left = () => {
    const b = budget(mod.used, { requests }, now());
    mod.used = b.used;
    return b.requestsLeft;
  };
  const askModel = (items) => {
    mod.used.requests++; // counted before it is sent: a failed request uses the quota too
    return ask(buildMessages(items));
  };
  const outOfBudget = () => {
    if (spentDay !== mod.used.day) log("[bridge] Telegram moderation: daily request limit reached, nothing more is judged today");
    spentDay = mod.used.day;
  };

  function add(u) {
    const m = u.message ?? u.edited_message;
    const chat = String(m?.chat?.id);
    if (!chats.includes(chat)) return;
    const old = waiting.findIndex((w) => w.chat === chat && w.id === m.message_id);
    // A live link code must never reach the model: long hex runs are cut out, and what is left is judged like any other text.
    const noCodes = (s) => cleanText(s).replace(/[0-9a-f]{16,}/gi, "");
    const full = noCodes(m.text ?? m.caption ?? "").trim();
    const hidden = (m.entities ?? m.caption_entities ?? []).map((e) => noCodes(e.url)).filter(Boolean); // links behind words
    const text = [full.slice(0, 1000), ...hidden].join("\n").slice(0, 1500);
    // sender_chat: an anonymous admin or a channel. A bare link command is nothing to judge.
    if (m.sender_chat || !m.from || m.from.is_bot || text.length <= 2 || /^radica-(un)?link\W*$/i.test(text)) {
      if (old >= 0) waiting.splice(old, 1);
      return;
    }
    const line = { chat, id: m.message_id, user: m.from.id, text, at: now() };
    // an edit keeps the place and the time of the first version, so editing again and again does not postpone the check
    if (old >= 0) waiting[old] = { ...line, at: waiting[old].at };
    else waiting.push(line);
    waiting.splice(0, waiting.length - WAITING_MAX);
  }

  /** The chat's admins once everything needed to act there is in place, else null and the reason is logged once. */
  async function admit(chat) {
    let why = "cannot read the group's admins or the bot's own rights";
    try {
      me ??= (await call("getMe")).id;
      const own = await call("getChatMember", { chat_id: chat, user_id: me });
      if (own.status !== "administrator" || !own.can_delete_messages) {
        why = 'the bot is not an admin with "Delete messages"';
        throw new Error(why);
      }
      const admins = new Set((await call("getChatAdministrators", { chat_id: chat })).map((a) => a.user.id));
      if (!mod.announced.includes(chat) && waiting.some((w) => w.chat === chat && !admins.has(w.user))) {
        why = "cannot post the moderation notice";
        await call("sendMessage", { chat_id: chat, text: NOTICE });
        mod.announced.push(chat);
      }
      noted.delete(chat);
      return admins;
    } catch {
      if (!noted.has(chat)) log(`[bridge] Telegram ${chat}: not moderated, ${why}`);
      noted.add(chat);
      return null;
    }
  }

  /** Takes the next batch out of `waiting`: `[{text, copies}]`, one item per different text. */
  function takeBatch(chat, admins) {
    const lines = waiting.filter((w) => w.chat === chat && !admins.has(w.user));
    const texts = new Map();
    const perPerson = new Map();
    for (const w of lines) {
      const n = perPerson.get(w.user) ?? 0;
      if (texts.has(w.text) || texts.size >= BATCH || n >= TEXTS_PER_PERSON) continue;
      texts.set(w.text, []);
      perPerson.set(w.user, n + 1);
    }
    for (const w of lines) texts.get(w.text)?.push(w);
    waiting = waiting.filter((w) => w.chat !== chat || (!admins.has(w.user) && !texts.has(w.text)));
    return [...texts].map(([text, copies]) => ({ text, copies }));
  }

  async function remove({ chat, id, user }, category) {
    try {
      await call("deleteMessage", { chat_id: chat, message_id: id });
    } catch (e) {
      if (e?.status === 400) removed.push({ chat, id }); // already deleted, or too old
      else log(`[bridge] Telegram ${chat}: a flagged message (${category}) was not deleted (${e?.status || "no answer"})`);
      return;
    }
    removed.push({ chat, id });
    log(`[bridge] Telegram ${chat}: message deleted (${category})`);
    const key = `${chat}:${user}`; // the warning names nobody: a name can itself be the advert
    if (mod.warned.includes(key)) return;
    try {
      await call("sendMessage", { chat_id: chat, text: `⚠️ A message was removed (${category}). If it was yours and this is a mistake, ask a group admin.` });
      mod.warned = [...mod.warned, key].slice(-WARNED_MAX);
    } catch (e) {
      log(`[bridge] Telegram ${chat}: warning not posted (${e?.status || "no answer"})`);
    }
  }

  async function judge(chat) {
    if (left() < 2) { // a flag needs its second opinion
      waiting = [];
      return outOfBudget();
    }
    const admins = await admit(chat);
    if (!admins) return drop(chat);
    const items = takeBatch(chat, admins);
    if (!items.length) return;
    left(); // the day may have changed while waiting for Telegram
    for (const v of parseVerdicts(await askModel(items), items.length) ?? []) {
      if (left() < 1) return outOfBudget();
      const item = items[v.i];
      if (!confirmsHold(parseVerdicts(await askModel([item]), 1), v.category)) continue;
      for (const copy of item.copies) await remove(copy, v.category);
    }
  }

  async function run() {
    if (busy) return;
    busy = true;
    try {
      const due = waiting.find((w) => now() - w.at >= WAIT_MS || waiting.filter((x) => x.chat === w.chat).length >= BATCH);
      if (due) await judge(due.chat);
    } catch (e) {
      // never the whole message: a JSON error quotes the answer
      log(`[bridge] Telegram moderation: batch skipped (${/^OpenRouter HTTP \d+$/.exec(e?.message)?.[0] ?? e?.name})`);
    } finally {
      busy = false;
    }
  }

  return {
    attach(state) { mod = state.mod ??= mod; },
    see(updates) {
      updates.forEach(add);
      run(); // not awaited: relaying never waits for the model
    },
    takeRemoved: () => removed.splice(0),
  };
}
