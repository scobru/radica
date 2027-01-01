// Pure relay decisions for the Matrix bridge (tasks/026-matrix-bridge.md): what to forward each way, the persisted
// state shape, the retry queue and rate limits. No IO, no clock: callers pass `now`, entries, sync views and keys.
import { createHash } from "node:crypto";
import { orderedEntries } from "../../shared/roomFold.js";
import { BRIDGE_CONTENT_KEY, cleanBridgeUser, isLinkLine, isUnlinkLine, LINK_TTL_MS, linkCodes, matrixToRadica, parseRelay, reactionCount, reactionEmoji, skipOutbound } from "../../shared/bridge.js";
import { bridgeBadgeMessage, bridgeLinkMessage } from "../../shared/protocol.js";
import { redactedId } from "./matrix.js";

// shortcut: a Radica message that reaches the node more than LATE_MS after the last one sent is not relayed; raise it if logs lag more.
export const LATE_MS = 10 * 60_000;
export const SEEN_MAX = 2000;
export const MAP_MAX = 2000;
export const QUEUE_MAX = 5000;
export const CODES_MAX = 50;
/** `chat_react` slots per group: the log keeps 2000 entries of the bridge, the others stay for messages. */
export const REACT_SLOTS = 500;
export const REACTS_MAX = 2000;
/** Different emoji shown on one message, each way. */
export const EMOJI_MAX = 20;
// shortcut: one entry holds every link of a room (64 KB cap, about 140 members with a badge), split the slot when a group needs more.
export const LINKS_MAX_BYTES = 60_000;
const LINK_ENTRY_BYTES = 700; // the largest one link can add
export const ANNOUNCEMENT =
  "🌉 This group is bridged to Matrix. The bridge reads messages in clear and posts them to a Matrix room; remove the bridge member to stop it.";

const norm = (s) => (typeof s === "string" ? s.toLowerCase() : "");

const validImage = (i) =>
  !!i && [i.id, i.uid, i.fallback].every((x) => typeof x === "string") && i.fallback !== "" &&
  Number.isFinite(i.w) && Number.isFinite(i.h) && Number.isInteger(i.tries) && i.tries >= 0;

const own = (o, k) => (Object.hasOwn(o, k) ? o[k] : undefined);
const isObject = (o) => !!o && typeof o === "object" && !Array.isArray(o);
/** `o` with each value passed through `fn`, without those it gives undefined for. */
const mapValues = (o, fn) =>
  Object.fromEntries(Object.entries(isObject(o) ? o : {}).map(([k, v]) => [k, fn(v, k)]).filter(([, v]) => v !== undefined));
const byEmoji = (row) => mapValues(row, (v, k) => (typeof v === "string" && k && reactionEmoji(k) === k ? v : undefined));
function validPeople(people) {
  if (!isObject(people)) return undefined;
  const ok = mapValues(people, (row) => { const r = byEmoji(row); return Object.keys(r).length ? r : undefined; });
  // empty means "nobody left": broken rows must not turn into that
  return Object.keys(ok).length || !Object.keys(people).length ? ok : undefined;
}

/**
 * Persisted state (`DATA_DIR/bridge.json`), normalized from whatever was on disk:
 * `{since, rooms: {[radicaRoomId]: RoomState}, queue: QueueItem[], badgeTs, revoke: [{acct, ts}], imageRuns?}`.
 * RoomState: `{floor, cursor, seen: msgId[], mx2rad: {eventId: msgId}, announced, keyProof, links, used, codes, gap,
 * out, reacts, sentReacts, reactFloor, reactSeq}`.
 * QueueItem (Matrix -> Radica, not yet appended): `{room, eventId, text, ext?, image?}` or `{room, eventId, del: msgId}`.
 * `image: {id, uid, fallback, w, h, tries}` (TASK-168) = a picture still to check and upload: its tag or `fallback` then goes
 * into `text`. `imageRuns: {n, at}` = image attempts started and never finished, that is, crashes in a row.
 * Account links (TASK-162): `links: {[member]: {ext, h, badge?}}`, `used: {[member]: h}` (the last code seen for them, kept
 * for good), `codes: [{ext, secret, prefix, name, user, at}]` in arrival order (`ext` "" = from a refused sender), `gap` = when
 * lines may last have been missed. `ext` is the sender's Matrix or Telegram id: it must never leave this file.
 * Reactions (TASK-176), `on` = an outside event id: `out: {[on]: msgId}` = what the bridge posted outside (not in `mx2rad`: a
 * redaction there is no `chat_delete`), `reacts: {[on]: {[who]: {[emoji]: ev}}}` = outside people's reactions, `ev` the Matrix
 * event or "". An empty `reacts[on]` = nobody left, no key = unknown. `who` is an outside id: like `ext`, it never leaves this
 * file. `sentReacts: {[on]: {[emoji]: remoteId}}` = what the bot shows outside ("" = refused, or Telegram), `reactFloor` = older
 * Radica reactions are not sent, `reactSeq` = changes the Matrix transaction id after each removal.
 * `mod` (only when the Telegram bridge moderates, TASK-164): `{used, announced: [chatId], warned: ["<chatId>:<userId>"]}`.
 * `badgeTs` = the newest badge time signed, `revoke` = badge revocations not yet published.
 */
export function normalizeState(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  const rooms = {};
  for (const [id, r] of Object.entries(s.rooms && typeof s.rooms === "object" ? s.rooms : {})) {
    if (!r || typeof r !== "object" || !Number.isFinite(r.floor)) continue;
    rooms[id] = {
      floor: r.floor,
      cursor: Number.isFinite(r.cursor) ? r.cursor : r.floor,
      seen: Array.isArray(r.seen) ? r.seen.filter((x) => typeof x === "string").slice(-SEEN_MAX) : [],
      mx2rad: r.mx2rad && typeof r.mx2rad === "object" ? { ...r.mx2rad } : {},
      announced: r.announced === true,
      keyProof: typeof r.keyProof === "string" ? r.keyProof : "",
      links: Object.fromEntries(Object.entries(r.links ?? {}).filter(([, l]) => typeof l?.ext === "string" && l.ext && typeof l.h === "string")),
      used: { ...r.used },
      codes: (Array.isArray(r.codes) ? r.codes : []).filter((c) => typeof c?.ext === "string" && typeof c.secret === "string" && typeof c.prefix === "string" && Number.isFinite(c.at)),
      gap: Number.isFinite(r.gap) ? r.gap : 0,
      out: mapValues(r.out, (id) => (typeof id === "string" && id ? id : undefined)),
      reacts: mapValues(r.reacts, validPeople),
      sentReacts: mapValues(r.sentReacts, (row) => (isObject(row) ? byEmoji(row) : undefined)),
      ...(Number.isFinite(r.reactFloor) && { reactFloor: r.reactFloor }), // missing: `roomState` sets it
      reactSeq: Number.isSafeInteger(r.reactSeq) ? r.reactSeq : 0,
    };
  }
  const queue = (Array.isArray(s.queue) ? s.queue : []).filter(
    (q) =>
      q && typeof q.room === "string" && typeof q.eventId === "string" && (typeof q.text === "string" || typeof q.del === "string") &&
      (q.image === undefined || validImage(q.image)),
  );
  const revoke = (Array.isArray(s.revoke) ? s.revoke : []).filter((x) => typeof x?.acct === "string" && Number.isFinite(x.ts));
  const strings = (list) => list.filter((x) => typeof x === "string");
  const mod = Array.isArray(s.mod?.announced) && Array.isArray(s.mod.warned) && {
    used: Number.isFinite(s.mod.used?.requests) ? s.mod.used : null, // a broken count must not read as "no limit"
    announced: strings(s.mod.announced),
    warned: strings(s.mod.warned),
  };
  const runs = s.imageRuns;
  const imageRuns = Number.isInteger(runs?.n) && runs.n >= 0 && Number.isFinite(runs.at) && { n: runs.n, at: runs.at };
  return { since: typeof s.since === "string" ? s.since : null, rooms, queue, badgeTs: Number.isFinite(s.badgeTs) ? s.badgeTs : 0, revoke, ...(mod && { mod }), ...(imageRuns && { imageRuns }) };
}

/** The room's state, created on first use with `floor = cursor = now`: nothing older is relayed either way (no backfill). */
export function roomState(state, roomId, now) {
  const rs = (state.rooms[roomId] ??= {
    floor: now, cursor: now, seen: [], mx2rad: {}, announced: false, keyProof: "", links: {}, used: {}, codes: [], gap: now,
    out: {}, reacts: {}, sentReacts: {}, reactSeq: 0,
  });
  rs.reactFloor ??= now; // also for a state from before TASK-176: no burst over old reactions
  return rs;
}

/** Why the bridge must not relay this folded room ("" = bridge it). Owner consent = `room.bridges[me]`. */
export function inactiveReason(room, me) {
  if (!room) return "room not found";
  if (room.river || room.is_channel) return "not a native group";
  if (!(room.members ?? []).includes(me)) return "the bridge is not a member (never added, or removed)";
  if (!room.bridges?.[me]) return "no room_bridge from the group owner or a moderator";
  return "";
}

/** A room log read once: entries oldest first, its valid chat messages, and `gone(id, sender)` = deleted by its sender or a moderator. */
function readLog(entries, room) {
  const mods = new Set([norm(room.creator), ...(room.moderators ?? []).map(norm)]);
  const parsed = [];
  for (const e of orderedEntries(entries)) {
    try { parsed.push({ e, b: JSON.parse(e?.body) }); } catch {}
  }
  const deleted = new Set();
  const chats = [];
  for (const { e, b } of parsed) {
    const a = norm(e.author);
    if (b?.type === "chat_delete" && b.roomId === room.id && typeof b.messageId === "string") {
      deleted.add(`${b.messageId}:${a}`);
      if (mods.has(a)) deleted.add(b.messageId);
    }
    const m = b?.message;
    if (b?.type !== "chat" || !m || norm(m.sender) !== a || m.room_id !== room.id || typeof m.id !== "string" || typeof m.text !== "string") continue;
    chats.push({ e, m, sender: a });
  }
  return { parsed, chats, gone: (id, sender) => deleted.has(id) || deleted.has(`${id}:${sender}`) };
}

/**
 * Radica -> Matrix: chat messages of `room/<id>` to send, oldest first (`send: [{id, sender, text, ts}]`, `text` still sealed),
 * and ids to mark seen without sending (`skip`): this bridge's own messages (loop guard), non-members,
 * messages deleted by their sender or a moderator. Messages before `floor`, or older than `cursor - LATE_MS`, are ignored.
 * Another bridge's messages are sent with `bridged: true`: the caller passes them through `crossRelay`.
 */
export function selectOutbound(entries, room, rs, me, now) {
  const { chats, gone } = readLog(entries, room);
  const seen = new Set(rs.seen);
  const send = [];
  const skip = [];
  for (const { e, m, sender } of chats) {
    if (seen.has(m.id)) continue;
    // Sender clocks are not trusted: a future timestamp must not push the cursor past later messages.
    const ts = Math.min(Number(m.timestamp) || Number(e.ts) || 0, now);
    if (ts < rs.floor || ts <= rs.cursor - LATE_MS) continue;
    if (sender === me || !(room.members ?? []).includes(sender) || gone(m.id, sender)) {
      skip.push(m.id);
      continue;
    }
    send.push({ id: m.id, sender, text: m.text, ts, ...(skipOutbound(sender, room.bridges) && { bridged: true }) });
  }
  send.sort((x, y) => x.ts - y.ts || (x.id < y.id ? -1 : 1));
  return { send, skip };
}

/**
 * Another bridge's plaintext -> `{name, text}` to forward on network `label`, or null: not a relay line (announcement),
 * from this same network, or already cross-forwarded once (echo through a third relay would loop forever).
 */
export function crossRelay(plain, label) {
  const p = parseRelay(plain);
  if (!p || p.net === label.toLowerCase() || /\((?:Matrix|Telegram)\): /.test(p.text)) return null;
  const suffix = p.net === "telegram" ? " (Telegram)" : " (Matrix)";
  // 53 + suffix stays within the 64 cap of `cleanName`, so the network is never cut off.
  return { name: Array.from(p.name).slice(0, 53).join("") + suffix, text: p.text };
}

const pushSeen = (rs, id) => {
  if (!rs.seen.includes(id)) rs.seen.push(id);
  if (rs.seen.length > SEEN_MAX) rs.seen.splice(0, rs.seen.length - SEEN_MAX);
};
/** After the homeserver accepted the message (200): never send it again, move the cursor. */
export function markSent(rs, msg) {
  pushSeen(rs, msg.id);
  rs.cursor = Math.max(rs.cursor, msg.ts);
}
/** A message that will never be sent (guarded, deleted, unreadable, refused): remember it, cursor unchanged. */
export const markSkipped = (rs, id) => pushSeen(rs, id);

/** Remember which Radica message relayed a Matrix event, so its redaction can delete it (`map` "out": which one it was sent from). */
export function remember(rs, eventId, msgId, map = "mx2rad") {
  rs[map][eventId] = msgId;
  const keys = Object.keys(rs[map]);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAP_MAX))) delete rs[map][k];
}

/**
 * Matrix -> Radica: one bridged room's `roomEvents()` view -> queue items. Events before `floor` are dropped (no backfill),
 * already relayed ones too; guards (own mxid, `org.radica.bridge`, m.notice, edits) are in `matrixToRadica`.
 * Link lines are never relayed (`takeLinkLines` reads them); `ext` lets the append look the sender's link up.
 * `imageOf(ev)` = the picture a network's own client put on the event, never something its sender wrote.
 * Redactions come out as `{room, redacts}` and are resolved by `enqueue`.
 */
export function planInbound(view, rs, botMxid, roomId, toRadica = matrixToRadica, imageOf = undefined) {
  const out = [];
  for (const ev of view?.events ?? []) {
    if (typeof ev?.event_id !== "string" || Number(ev.origin_server_ts ?? 0) < rs.floor) continue;
    if (ev.type === "m.room.redaction") {
      const t = redactedId(ev);
      if (typeof t === "string") out.push({ room: roomId, redacts: t });
      continue;
    }
    if (rs.mx2rad[ev.event_id]) continue;
    const text = toRadica(ev, botMxid, view.names?.[ev.sender]);
    if (!text || isLinkLine(ev.content.body)) continue;
    const image = imageOf?.(ev);
    out.push({ room: roomId, eventId: ev.event_id, text, ext: ev.sender, ...(image && { image: { ...image, tries: 0 } }) });
  }
  return out;
}

/**
 * Add planned items to `state.queue`. A redaction of a still-queued event drops it; of a relayed one queues
 * `{del: msgId}` (-> `chat_delete`); of anything else is ignored. Duplicates are skipped.
 * Returns how many of the oldest items were dropped to keep the queue under QUEUE_MAX.
 */
export function enqueue(state, items) {
  for (const it of items) {
    if (it.redacts) {
      const i = state.queue.findIndex((q) => q.room === it.room && q.eventId === it.redacts && typeof q.text === "string");
      if (i >= 0) { state.queue.splice(i, 1); continue; }
      const msgId = state.rooms[it.room]?.mx2rad?.[it.redacts];
      if (msgId && !state.queue.some((q) => q.del === msgId)) state.queue.push({ room: it.room, eventId: it.redacts, del: msgId });
    } else if (!state.queue.some((q) => q.eventId === it.eventId && typeof q.text === "string")) {
      state.queue.push(it);
    }
  }
  const over = Math.max(0, state.queue.length - QUEUE_MAX);
  state.queue.splice(0, over);
  return over;
}

// Reactions (TASK-176).

const msgIdOf = (rs, on) => own(rs.mx2rad, on) ?? own(rs.out, on);
const rowsOf = (people) => Object.values(people).reduce((n, row) => n + Object.keys(row).length, 0);
/** Message id -> its place in the log, for the messages that are there and not deleted. */
const liveMessages = ({ chats, gone }) => new Map(chats.filter((c) => !gone(c.m.id, c.sender)).map((c, i) => [c.m.id, i]));

function addReaction(rs, on, who, emoji, ev) {
  if (own(own(rs.reacts, on) ?? {}, who)?.[emoji] === undefined) {
    let rows = Object.values(rs.reacts).reduce((n, people) => n + rowsOf(people), 0);
    for (const k of Object.keys(rs.reacts)) {
      if (rows < REACTS_MAX) break;
      const n = k === on ? 0 : rowsOf(rs.reacts[k]);
      if (!n) continue; // an empty one may still have to be published as "nobody"
      delete rs.reacts[k];
      rows -= n;
    }
    if (rows >= REACTS_MAX) return;
  }
  ((rs.reacts[on] ??= {})[who] ??= {})[emoji] = ev;
}

/**
 * Read the reactions of one room's view into `reacts`, after `enqueue` (a reaction may be to a message of the same view).
 * `net.reaction(event)` = `{on, who, set: [emoji]}` (everything that person has there now), `{on, who, add: emoji, ev}`, or null.
 */
export function takeReactions(state, roomId, view, botId, net) {
  const rs = state.rooms[roomId];
  const queued = new Set(state.queue.filter((q) => q.room === roomId && typeof q.text === "string").map((q) => q.eventId));
  for (const ev of view?.events ?? []) {
    if (!ev || Number(ev.origin_server_ts ?? 0) < rs.floor) continue;
    if (ev.type === "m.room.redaction") {
      const t = redactedId(ev);
      if (typeof t !== "string" || !t) continue;
      if (Object.hasOwn(rs.reacts, t)) { delete rs.reacts[t]; continue; }
      for (const people of Object.values(rs.reacts)) {
        for (const [who, row] of Object.entries(people)) {
          for (const emoji of Object.keys(row)) if (row[emoji] === t) delete row[emoji];
          if (!Object.keys(row).length) delete people[who];
        }
      }
      continue;
    }
    if (ev.sender === botId || ev.content?.[BRIDGE_CONTENT_KEY]) continue;
    const r = net.reaction(ev);
    if (!r || (msgIdOf(rs, r.on) === undefined && !queued.has(r.on))) continue;
    if (r.set && Object.hasOwn(rs.reacts, r.on)) delete rs.reacts[r.on][r.who];
    for (const emoji of r.set ?? [r.add]) addReaction(rs, r.on, r.who, emoji, r.ev ?? "");
  }
}

/** Forget the reactions of events the bridge no longer has a message for. */
export function pruneReactions(state, roomId) {
  const rs = state.rooms[roomId];
  const queued = new Set(state.queue.filter((q) => q.room === roomId).map((q) => q.eventId));
  for (const on of Object.keys(rs.reacts)) if (msgIdOf(rs, on) === undefined && !queued.has(on)) delete rs.reacts[on];
  for (const on of Object.keys(rs.sentReacts)) if (msgIdOf(rs, on) === undefined) delete rs.sentReacts[on];
}

const SLOT_NO = new Map(Array.from({ length: REACT_SLOTS }, (_, i) => [`chat_react:${i}`, i]));

/**
 * Outside -> Radica: the `chat_react` slots to write so that the log says what `reacts` says, `[{id, after, body}]`; the entry's
 * time must be above `after`. The bridge's slots in the log are the only memory of what was published, so a crash repeats
 * nothing. A message whose event has no `reacts` key is left alone.
 */
export function planReactions(entries, room, rs, me) {
  const log = readLog(entries, room);
  const live = liveMessages(log);
  const slots = Array(REACT_SLOTS).fill(null);
  for (const { e, b } of log.parsed) {
    const i = norm(e.author) === me && b?.type === "chat_react" ? SLOT_NO.get(e.id) : undefined;
    if (i !== undefined) slots[i] = { ts: e.ts, id: b.messageId, emoji: b.emoji, on: b.on === true, n: b.n };
  }
  const key = (s) => `${s.id}|${s.emoji}`;
  const last = new Map(); // pair -> the slot with the bridge's last word on it
  slots.forEach((s, i) => { if (s && !(slots[last.get(key(s))]?.ts >= s.ts)) last.set(key(s), i); });

  const plan = [];
  const busy = new Set(); // one write per slot: two in the same millisecond would have no order
  const write = (i, id, emoji, n) => {
    const next = { id, emoji, on: n > 0, n };
    const old = slots[i];
    next.ts = Math.max(old?.ts ?? 0, slots[last.get(key(next))]?.ts ?? 0);
    if (old && last.get(key(old)) === i) last.delete(key(old));
    slots[i] = next;
    last.set(key(next), i);
    busy.add(i);
    plan.push({ id: `chat_react:${i}`, after: next.ts, body: { type: "chat_react", roomId: room.id, messageId: id, emoji, on: next.on, n } });
  };

  const fresh = [];
  const shown = (id, emoji) => { const i = last.get(key({ id, emoji })); return slots[i]?.on ? i : undefined; };
  for (const [on, people] of Object.entries(rs.reacts)) {
    const id = msgIdOf(rs, on);
    if (!live.has(id)) continue;
    const counts = new Map();
    for (const row of Object.values(people)) for (const emoji of Object.keys(row)) counts.set(emoji, (counts.get(emoji) ?? 0) + 1);
    const isShown = (emoji) => shown(id, emoji) !== undefined;
    const want = new Map([...counts].sort((x, y) => y[1] - x[1] || isShown(y[0]) - isShown(x[0])).slice(0, EMOJI_MAX));
    slots.forEach((s, i) => { if (s?.id === id && !want.has(s.emoji) && shown(id, s.emoji) === i) write(i, id, s.emoji, 0); });
    for (const [emoji, n] of want) {
      const i = shown(id, emoji);
      if (i === undefined) fresh.push({ id, emoji, n, at: live.get(id) });
      else if (slots[i].n !== n) write(i, id, emoji, n);
    }
  }

  fresh.sort((x, y) => y.at - x.at); // newest message first, so that no slot is given and taken back
  const isFree = (s, i) => !busy.has(i) && (!s?.on || !live.has(s.id) || last.get(key(s)) !== i);
  for (const f of fresh) {
    let i = last.get(key(f));
    if (i === undefined || busy.has(i)) i = slots.findIndex(isFree);
    if (i < 0) {
      let oldest = f.at;
      slots.forEach((s, j) => { if (!busy.has(j) && live.get(s.id) < oldest) { oldest = live.get(s.id); i = j; } });
    }
    if (i >= 0) write(i, f.id, f.emoji, f.n);
  }
  return plan;
}

/**
 * Radica -> outside: `[{on, want: [emoji]}]`, the emoji the members (and other bridges) have on each message known outside, most
 * used first. Only messages with something to show or something already sent.
 */
export function selectReactions(entries, room, rs, me) {
  const log = readLog(entries, room);
  const live = liveMessages(log);
  const members = new Set(room.members ?? []);
  const said = new Map(); // message id -> emoji -> author -> their latest word
  const sub = (map, k) => map.get(k) ?? map.set(k, new Map()).get(k);
  for (const { e, b } of log.parsed) {
    const a = norm(e.author);
    if (b?.type !== "chat_react" || b.roomId !== room.id || typeof b.messageId !== "string" || a === me) continue;
    const emoji = reactionEmoji(b.emoji);
    if (emoji) sub(sub(said, b.messageId), emoji).set(a, { on: b.on === true, n: b.n, ts: e.ts });
  }
  const out = [];
  for (const [on, id] of [...Object.entries(rs.mx2rad), ...Object.entries(rs.out)]) {
    if (!live.has(id)) continue;
    const sent = own(rs.sentReacts, on) ?? {};
    const emojis = said.get(id) ?? new Map();
    const counts = [...emojis].map(([emoji, by]) => {
      let n = 0;
      for (const [a, r] of by) if (r.on && r.ts >= rs.reactFloor && members.has(a)) n += skipOutbound(a, room.bridges) ? reactionCount(r.n) : 1;
      return { emoji, n };
    });
    const want = counts
      .filter((c) => c.n > 0)
      .sort((x, y) => y.n - x.n || Object.hasOwn(sent, y.emoji) - Object.hasOwn(sent, x.emoji))
      .slice(0, EMOJI_MAX)
      .map((c) => c.emoji);
    want.push(...Object.keys(sent).filter((emoji) => !emojis.has(emoji))); // its entry left the log: not a removal
    if (want.length || Object.keys(sent).length) out.push({ on, want });
  }
  return out;
}

/** Matrix room ids the bot left or was removed from in this /sync (they move from `rooms.join` to `rooms.leave`). */
export const leftRooms = (sync) => Object.keys(sync?.rooms?.leave ?? {});

/** Token bucket, `perMin` per minute with a burst of `perMin`. `buckets` is a Map; true = go. */
export function takeToken(buckets, key, perMin, now) {
  let b = buckets.get(key);
  if (!b) buckets.set(key, (b = { tokens: perMin, at: now }));
  b.tokens = Math.min(perMin, b.tokens + ((now - b.at) * perMin) / 60_000);
  b.at = now;
  if (b.tokens < 1) return false;
  b.tokens -= 1;
  return true;
}

// Account links (TASK-162). Everything below fails closed: a doubt refuses the link, the member asks for a new code.

const nextBadgeTs = (state, now) => (state.badgeTs = Math.max(now, state.badgeTs + 1));

function dropLink(state, rs, member, now) {
  const { badge } = rs.links[member];
  delete rs.links[member];
  if (badge) state.revoke = [...state.revoke.filter((r) => r.acct !== badge.acct), { acct: badge.acct, ts: nextBadgeTs(state, now) }];
}

/**
 * Read the link lines of one room's view into the state: `radica-unlink` ends that account's links in every room, a code is
 * queued for `settleLinks`. A code from a sender that cannot link (bot, anonymous admin, edit, notice) is queued with no
 * account: everybody in the room has now seen it, so it must be used up instead of left to whoever copies it.
 */
export function takeLinkLines(state, roomId, view, botId, net, now) {
  const rs = state.rooms[roomId];
  for (const ev of view?.events ?? []) {
    const c = ev?.content;
    const body = c?.["m.new_content"]?.body ?? c?.body;
    if (ev?.type !== "m.room.message" || ev.sender === botId || !isLinkLine(body)) continue;
    const relayed = ev.refused ? null : net.toRadica(ev, botId, view.names?.[ev.sender]);
    const ext = relayed && typeof ev.sender === "string" ? ev.sender : "";
    if (ext && isUnlinkLine(body)) {
      for (const r of Object.values(state.rooms)) {
        for (const m of Object.keys(r.links)) if (r.links[m].ext === ext) dropLink(state, r, m, now);
        for (const x of r.codes) if (x.ext === ext) x.ext = "";
      }
    }
    for (const code of linkCodes(body)) {
      if (rs.codes.length < CODES_MAX) rs.codes.push({ ...code, ext, name: parseRelay(relayed)?.name ?? "", user: net.userOf(ev) ?? "", at: now });
      else rs.gap = now; // refused unread: a copy sent later must not count as the first
    }
  }
}

/**
 * After a read of the room log: end the links whose member unlinked or asked again, then match the queued codes in arrival
 * order against `info` (this bridge's `foldBridgeLinks` entry). Returns the new links, `[{member, h, name}]`.
 * `net` = "matrix" | "telegram"; `acctOf(ext)` = the opaque account name; `sign(text)` = signature hex by the bridge key.
 */
export function settleLinks(state, room, info, { me, net, now, acctOf, sign }) {
  const rs = state.rooms[room.id];
  const requests = info?.requests ?? {};
  for (const m of Object.keys(rs.links)) if (requests[m] && requests[m].h !== rs.links[m].h) dropLink(state, rs, m, now);

  const fresh = [];
  rs.codes = rs.codes.filter((c) => {
    if (now - c.at > 2 * LINK_TTL_MS) return false;
    const member = Object.keys(requests).find(
      (m) =>
        requests[m].h.startsWith(c.prefix) &&
        (room.members ?? []).includes(m) &&
        createHash("sha256").update(bridgeLinkMessage(room.id, me, m, c.secret)).digest("hex") === requests[m].h,
    );
    if (!member) return true; // its request may still be on the way
    const { h, exp, badge, user } = requests[member];
    if (rs.used[member] === h) return false;
    rs.used[member] = h; // before any refusal below: the line was public, no later copy of it may work
    if (!c.ext || now > exp || exp > now + 2 * LINK_TTL_MS || exp - LINK_TTL_MS <= rs.gap) return false;
    if (JSON.stringify(linksBody(rs, room.id, net)).length + LINK_ENTRY_BYTES > LINKS_MAX_BYTES) return false;
    // One outside account, one Radica key, in every room of this bridge.
    for (const r of Object.values(state.rooms)) {
      for (const m of Object.keys(r.links)) if (m !== member && r.links[m].ext === c.ext) dropLink(state, r, m, now);
    }
    rs.links[member] = { ext: c.ext, h };
    if (badge) {
      const b = { acct: acctOf(c.ext), user: user ? cleanBridgeUser(net, c.user) : "", ts: nextBadgeTs(state, now) };
      rs.links[member].badge = { ...b, sig: sign(bridgeBadgeMessage(member, net, b)) };
    }
    fresh.push({ member, h, name: c.name });
    return false;
  });
  return fresh;
}

/** The `bridge_links` slot this room should have; sorted, so the same links always give the same text. */
export function linksBody(rs, roomId, net) {
  const links = {};
  for (const m of Object.keys(rs.links).sort()) links[m] = { h: rs.links[m].h, ...(rs.links[m].badge && { badge: rs.links[m].badge }) };
  return { type: "bridge_links", roomId, net, links };
}

/** The member the outside account `ext` is linked to in this room, or undefined. */
export const linkedMember = (rs, ext) => (ext ? Object.keys(rs.links).find((m) => rs.links[m].ext === ext) : undefined);
