// Pure relay decisions for the Matrix bridge (tasks/026-matrix-bridge.md): what to forward each way, the persisted
// state shape, the retry queue and rate limits. No IO, no clock: callers pass `now`, entries, sync views and keys.
import { createHash } from "node:crypto";
import { orderedEntries } from "../../shared/roomFold.js";
import { cleanBridgeUser, isLinkLine, isUnlinkLine, LINK_TTL_MS, linkCodes, matrixToRadica, parseRelay, skipOutbound } from "../../shared/bridge.js";
import { bridgeBadgeMessage, bridgeLinkMessage } from "../../shared/protocol.js";
import { redactedId } from "./matrix.js";

// shortcut: a Radica message that reaches the node more than LATE_MS after the last one sent is not relayed; raise it if logs lag more.
export const LATE_MS = 10 * 60_000;
export const SEEN_MAX = 2000;
export const MAP_MAX = 2000;
export const QUEUE_MAX = 5000;
export const CODES_MAX = 50;
// shortcut: one entry holds every link of a room (64 KB cap, about 140 members with a badge), split the slot when a group needs more.
export const LINKS_MAX_BYTES = 60_000;
const LINK_ENTRY_BYTES = 700; // the largest one link can add
export const ANNOUNCEMENT =
  "🌉 This group is bridged to Matrix. The bridge reads messages in clear and posts them to a Matrix room; remove the bridge member to stop it.";

const norm = (s) => (typeof s === "string" ? s.toLowerCase() : "");

const validImage = (i) =>
  !!i && [i.id, i.uid, i.fallback].every((x) => typeof x === "string") && i.fallback !== "" &&
  Number.isFinite(i.w) && Number.isFinite(i.h) && Number.isInteger(i.tries) && i.tries >= 0;

/**
 * Persisted state (`DATA_DIR/bridge.json`), normalized from whatever was on disk:
 * `{since, rooms: {[radicaRoomId]: RoomState}, queue: QueueItem[], badgeTs, revoke: [{acct, ts}], imageRuns?}`.
 * RoomState: `{floor, cursor, seen: msgId[], mx2rad: {eventId: msgId}, announced, keyProof, links, used, codes, gap}`.
 * QueueItem (Matrix -> Radica, not yet appended): `{room, eventId, text, ext?, image?}` or `{room, eventId, del: msgId}`.
 * `image: {id, uid, fallback, w, h, tries}` (TASK-168) = a picture still to check and upload: its tag or `fallback` then goes
 * into `text`. `imageRuns: {n, at}` = image attempts started and never finished, that is, crashes in a row.
 * Account links (TASK-162): `links: {[member]: {ext, h, badge?}}`, `used: {[member]: h}` (the last code seen for them, kept
 * for good), `codes: [{ext, secret, prefix, name, user, at}]` in arrival order (`ext` "" = from a refused sender), `gap` = when
 * lines may last have been missed. `ext` is the sender's Matrix or Telegram id: it must never leave this file.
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
  return (state.rooms[roomId] ??= { floor: now, cursor: now, seen: [], mx2rad: {}, announced: false, keyProof: "", links: {}, used: {}, codes: [], gap: now });
}

/** Why the bridge must not relay this folded room ("" = bridge it). Owner consent = `room.bridges[me]`. */
export function inactiveReason(room, me) {
  if (!room) return "room not found";
  if (room.river || room.is_channel) return "not a native group";
  if (!(room.members ?? []).includes(me)) return "the bridge is not a member (never added, or removed)";
  if (!room.bridges?.[me]) return "no room_bridge from the group owner or a moderator";
  return "";
}

/**
 * Radica -> Matrix: chat messages of `room/<id>` to send, oldest first (`send: [{id, sender, text, ts}]`, `text` still sealed),
 * and ids to mark seen without sending (`skip`): this bridge's own messages (loop guard), non-members,
 * messages deleted by their sender or a moderator. Messages before `floor`, or older than `cursor - LATE_MS`, are ignored.
 * Another bridge's messages are sent with `bridged: true`: the caller passes them through `crossRelay`.
 */
export function selectOutbound(entries, room, rs, me, now) {
  const mods = new Set([norm(room.creator), ...(room.moderators ?? []).map(norm)]);
  const parsed = [];
  for (const e of orderedEntries(entries)) {
    try { parsed.push({ e, b: JSON.parse(e?.body) }); } catch {}
  }
  const deleted = new Set();
  for (const { e, b } of parsed) {
    if (b?.type !== "chat_delete" || b.roomId !== room.id || typeof b.messageId !== "string") continue;
    const a = norm(e.author);
    deleted.add(`${b.messageId}:${a}`);
    if (mods.has(a)) deleted.add(b.messageId);
  }
  const seen = new Set(rs.seen);
  const send = [];
  const skip = [];
  for (const { e, b } of parsed) {
    const m = b?.message;
    const sender = norm(m?.sender);
    if (b?.type !== "chat" || !m || sender !== norm(e.author) || m.room_id !== room.id || typeof m.id !== "string" || typeof m.text !== "string") continue;
    if (seen.has(m.id)) continue;
    // Sender clocks are not trusted: a future timestamp must not push the cursor past later messages.
    const ts = Math.min(Number(m.timestamp) || Number(e.ts) || 0, now);
    if (ts < rs.floor || ts <= rs.cursor - LATE_MS) continue;
    if (sender === me || !(room.members ?? []).includes(sender) || deleted.has(m.id) || deleted.has(`${m.id}:${sender}`)) {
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

/** Remember which Radica message relayed a Matrix event, so its redaction can delete it. */
export function remember(rs, eventId, msgId) {
  rs.mx2rad[eventId] = msgId;
  const keys = Object.keys(rs.mx2rad);
  for (const k of keys.slice(0, Math.max(0, keys.length - MAP_MAX))) delete rs.mx2rad[k];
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
