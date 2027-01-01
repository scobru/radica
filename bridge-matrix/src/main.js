// Radica <-> Matrix bridge loop (tasks/026-matrix-bridge.md). A relay bot with its own Radica key: it bridges a native
// group only with two-party consent (the group owner/moderator added this key with `room_bridge`, AND the operator listed
// the group in BRIDGE_ROOMS). Decisions live in relay.js (pure); this file does the IO. Run: `node src/main.js`.
// `createBridge(deps)` is exported so tests can drive one tick with a fake Matrix client and a fake log API.
import { readFile, writeFile, mkdir, rename, chmod, stat } from "node:fs/promises";
import { createHmac, createPrivateKey, createPublicKey, randomBytes, sign } from "node:crypto";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { createMatrixClient, syncFilter, roomEvents, matrixHint } from "./matrix.js";
import * as R from "./relay.js";
import { radicaToMatrix, matrixToRadica, cleanName, isLinkLine, parseRelay, reactionEmoji, BRIDGE_CONTENT_KEY } from "../../shared/bridge.js";
import { foldBridgeLinks, foldRoom } from "../../shared/roomFold.js";
import { RADICA_MAINTAINER, AI_REPORTERS, bridgeBadgeMessage } from "../../shared/protocol.js";
import { openLogs, signPrivateRoomMessage } from "../../attester/src/freenetLog.js";
import { signEntry, signStateEntry, stateSlotId, bytesToHex, hexToBytes } from "../../attester/src/core.js";
import { decryptRoomKey, decryptWithSymmetricKey, computeRoomJoinProof, verifyProfileEncPub } from "../../attester/src/roomCrypto.js";

const JOIN_RETRY_MS = 5 * 60_000;
const NAME_TTL_MS = 60 * 60_000;
const ERROR_WAIT_MS = 30_000;
const IMAGES_PER_MIN = 10;
const IMAGE_TRIES = 3;
const IMAGE_CRASHES = 3;
const IMAGE_PAUSE_MS = 24 * 60 * 60_000;
const KEY_MAX_AGE_MS = 10_000;
const IMAGE_WAIT_MS = 60_000; // for images not on the node yet, per group, in any IMAGE_WAIT_EVERY_MS
const IMAGE_WAIT_EVERY_MS = 10 * 60_000;
const REACTIONS_PER_MIN = 10; // per group and direction; what does not fit is worked out again at the next tick
const CAPTION_MAX = 1024; // Telegram's
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const privateKeyOf = (seed) =>
  createPrivateKey({ key: Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(seed)]), format: "der", type: "pkcs8" });

/** Ed25519 public key (hex) of a 32-byte seed, with node:crypto (the bridge has no dependencies of its own). */
export function publicKeyOf(seed) {
  return bytesToHex(createPublicKey(privateKeyOf(seed)).export({ format: "der", type: "spki" }).subarray(-32));
}

/** Load the bridge key seed, or create it (mode 600). Its content is never logged or put in an error message. */
export async function loadKey(file, log = () => {}) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  try {
    await writeFile(file, bytesToHex(randomBytes(32)), { mode: 0o600, flag: "wx" });
    log("created a new bridge key in", file);
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
  }
  if ((await stat(file)).mode & 0o077) {
    await chmod(file, 0o600);
    log("warning: the bridge key file was readable by others, permissions set to 600:", file);
  }
  const hex = (await readFile(file, "utf8")).trim();
  if (!/^[0-9a-f]{64}$/i.test(hex)) throw new Error(`bridge key file ${file} is not a 64-hex-char seed`);
  return hexToBytes(hex);
}

async function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp.${process.pid}`;
  await writeFile(tmp, JSON.stringify(data), { mode: 0o600 });
  await rename(tmp, file);
}

// What differs per network; another bridge passes its own and a client with the same six methods as the Matrix one.
// `reaction(event)`: see `takeReactions`; `pickReactions(want)` = which of these emoji the bot can show at once on one message.
// A network with pictures also has `imageOf` (see planInbound), and its client `sendPhoto(chat, bytes, caption)`.
const MATRIX_NET = {
  label: "Matrix",
  toRadica: matrixToRadica,
  userOf: (event) => event.sender,
  reaction(event) {
    const rel = event.type === "m.reaction" ? event.content?.["m.relates_to"] : null;
    const add = rel?.rel_type === "m.annotation" ? reactionEmoji(rel.key) : "";
    if (!add || [rel.event_id, event.event_id, event.sender].some((x) => typeof x !== "string")) return null;
    return { on: rel.event_id, who: event.sender, add, ev: event.event_id };
  },
  pickReactions: (want) => want,
  announcement: R.ANNOUNCEMENT,
  hint: (e, config) => matrixHint(e, config.homeserver),
  warnOwn: true,
};

/**
 * @param {{config, sk: Uint8Array, matrix, logs: {getEntries, append, getFeed}, state, save: (state)=>Promise<void>,
 *          now?: ()=>number, log?: (...a)=>void, net?: typeof MATRIX_NET,
 *          images?: {cached: (uid)=>string|undefined, make: (image, put)=>Promise<string>,
 *                    find: (text)=>{hash, key, rest}|null, open: (tag, get)=>Promise<Uint8Array|""|null>}}} deps
 * `state` is `R.normalizeState(...)`; `save` persists it. `logs` functions take the Freenet `api` as first argument.
 */
export function createBridge({ config, sk, matrix, logs, state, save, now = Date.now, log = () => {}, net = MATRIX_NET, images }) {
  const { label } = net;
  const netId = label.toLowerCase();
  const me = publicKeyOf(sk);
  const app = config.app;
  const linking = {
    me,
    net: netId,
    acctOf: (ext) => createHmac("sha256", sk).update(`radica/bridge-acct/v1|${netId}|${ext}`).digest("hex").slice(0, 32),
    sign: (text) => sign(null, Buffer.from(text), privateKeyOf(sk)).toString("hex"),
  };
  const mxOf = new Map(); // radica room id -> resolved Matrix !room id
  const radOf = new Map(); // resolved Matrix room id -> radica room id
  const joinNext = new Map(); // radica room id -> earliest next join attempt
  const stopped = new Map(); // radica room id -> reason (remote side), until restart
  const ctxs = new Map(); // radica room id -> {status: "on"|"off"|"wait", room?, key?, entries?, why?}
  const lastWhy = new Map();
  const buckets = new Map();
  const names = new Map();
  const opened = new Map(); // radica room id -> {id, bytes, tries}: the picture of the message being sent, "" = send its text line
  const waits = new Map(); // radica room id -> when it began to wait for missing images
  let botMxid = "";
  let warnedOwn = false;

  const stop = (roomId, why) => {
    if (stopped.has(roomId)) return;
    stopped.set(roomId, why);
    log(`[bridge] ${roomId}: stopped, ${why} (restart the bridge after fixing it)`);
  };
  const appendChat = async (api, roomId, plaintext, key, linked) => {
    const msg = { ...(await signPrivateRoomMessage(sk, roomId, plaintext, key)), ...(linked && { linked }) };
    await logs.append(api, `room/${roomId}`, await signEntry(sk, `room/${roomId}`, app, { type: "chat", message: msg }));
    return msg.id;
  };

  /** Verified Radica display name, or "" (radicaToMatrix then uses the first 8 hex of the key). */
  async function nameOf(api, pk) {
    const hit = names.get(pk);
    if (hit && now() - hit.at < NAME_TTL_MS) return hit.name;
    let name = "";
    try {
      const raw = await logs.getFeed(api, pk);
      const profile = raw ? JSON.parse(raw)?.profile : null;
      // verifyProfileEncPub returns the enc_pub only when the profile signature (which covers display_name) verifies.
      if (profile && typeof profile.display_name === "string" && (await verifyProfileEncPub(pk, profile, app)) !== pk) name = profile.display_name;
    } catch {}
    names.set(pk, { name, at: now() });
    return name;
  }

  async function startup(api) {
    try {
      botMxid = (await matrix.whoami()).user_id;
    } catch (e) {
      const hint = net.hint(e, config);
      if (hint) e.message += ` (${hint})`;
      throw e;
    }
    log(`[bridge] ${label} bot account:`, botMxid);
    if (net.warnOwn && !warnedOwn) {
      warnedOwn = true;
      log(`[bridge] warning: messages sent from ${botMxid} itself are never relayed (loop guard): use a dedicated Matrix account for the bot`);
    }
    if (!state.since) {
      // First start: take the current sync position and relay nothing from before it.
      const res = await matrix.sync({ timeout: 0, filter: syncFilter([], 0) });
      state.since = res.next_batch;
      await save(state);
    }
  }

  async function joinRooms() {
    for (const [roomId, alias] of Object.entries(config.rooms)) {
      if (mxOf.has(roomId) || stopped.has(roomId) || now() < (joinNext.get(roomId) ?? 0)) continue;
      try {
        const mx = await matrix.join(alias);
        if (await matrix.isEncrypted(mx)) { stop(roomId, `${label} room ${alias} is end-to-end encrypted (not supported in v1)`); continue; }
        mxOf.set(roomId, mx);
        radOf.set(mx, roomId);
        log(`[bridge] joined ${label} room ${alias} for ${roomId}`);
      } catch (e) {
        joinNext.set(roomId, now() + JOIN_RETRY_MS);
        log(`[bridge] cannot join ${label} room ${alias} (${e.message}), retry in 5 min`);
      }
    }
  }

  /** Matrix -> queue. The long-poll also paces the loop (timeout = POLL_MS). */
  async function pullMatrix() {
    const ids = [...radOf.keys()].filter((mx) => !stopped.has(radOf.get(mx)));
    const res = await matrix.sync({ since: state.since, timeout: config.pollMs, filter: syncFilter(ids) });
    for (const mx of R.leftRooms(res)) if (radOf.has(mx)) stop(radOf.get(mx), `the bot left or was removed from the ${label} room`);
    for (const [mx, view] of Object.entries(roomEvents(res))) {
      const roomId = radOf.get(mx);
      if (!roomId || stopped.has(roomId)) continue;
      if (view.encrypted) { stop(roomId, `the ${label} room turned on encryption`); continue; }
      const rs = state.rooms[roomId];
      if (!rs || ctxs.get(roomId)?.status === "off") continue; // not bridged (yet): nothing is relayed, nothing is queued
      if (view.limited) {
        rs.gap = now();
        log(`[bridge] ${roomId}: ${label} skipped some events (gap in /sync)`);
      }
      R.takeLinkLines(state, roomId, view, botMxid, net, now());
      const dropped = R.enqueue(state, R.planInbound(view, rs, botMxid, roomId, net.toRadica, net.imageOf));
      if (dropped) log(`[bridge] queue full, dropped ${dropped} oldest ${label} messages`);
      R.takeReactions(state, roomId, view, botMxid, net);
    }
    // Rooms whose events were not asked for, or were ignored above: a link code may have passed unseen.
    for (const [roomId, rs] of Object.entries(state.rooms)) {
      if (!rs.gap || stopped.has(roomId) || !ids.includes(mxOf.get(roomId)) || ctxs.get(roomId)?.status === "off") rs.gap = now();
    }
    state.since = res.next_batch ?? state.since;
    await save(state); // queue and since together: a crash after this re-sends nothing and loses nothing
  }

  /** Fold each configured room, check consent, open the key; first time: room_join (key_proof) + announcement. */
  async function refreshRooms(api) {
    for (const roomId of Object.keys(config.rooms)) {
      let ctx;
      try {
        const entries = await logs.getEntries(api, `room/${roomId}`);
        // null = timeout or not found (node restarting): neither proves the room is gone, so wait and keep the queue
        if (entries === null) ctx = { status: "wait", why: "cannot read the room log yet" };
        else {
          const room = foldRoom(entries, roomId, { maintainerPk: RADICA_MAINTAINER, aiReporters: AI_REPORTERS });
          const why = R.inactiveReason(room, me);
          const key = why ? null : await decryptRoomKey(sk, me, room);
          ctx = why ? { status: "off", why } : key ? { status: "on", room, key, entries } : { status: "wait", why: "cannot open the room key yet" };
        }
      } catch (e) {
        ctx = { status: "wait", why: `Freenet read failed (${e.message})` };
      }
      ctxs.set(roomId, ctx);
      const label = ctx.status === "on" ? "bridging" : ctx.why;
      if (lastWhy.get(roomId) !== label) { lastWhy.set(roomId, label); log(`[bridge] ${roomId}: ${label}`); }
      if (ctx.status !== "on" || stopped.has(roomId) || !mxOf.has(roomId)) continue;

      const rs = R.roomState(state, roomId, now());
      // A fresh key_proof after every rotation, so an old client's kick (which checks proofs) still re-keys the bridge.
      const proof = computeRoomJoinProof(ctx.key, roomId, me);
      if (rs.keyProof !== proof) {
        await logs.append(api, `room/${roomId}`, await signEntry(sk, `room/${roomId}`, app, {
          type: "room_join", roomId, encrypted_key: ctx.room.encrypted_keys?.[me], key_proof: proof,
        }));
        rs.keyProof = proof;
        await save(state);
      }
      if (!rs.announced) {
        await appendChat(api, roomId, net.announcement, ctx.key);
        rs.announced = true;
        await save(state);
      }
      await syncLinks(api, ctx, rs).catch((e) => log(`[bridge] ${roomId}: account links not updated (${e.message}), retry next tick`));
    }
    await publishRevocations(api).catch((e) => log(`[bridge] badge revocation not published (${e.message}), retry next tick`));
  }

  /** Account links (TASK-162): match the codes seen on the other network, then keep this room's `bridge_links` slot right. */
  async function syncLinks(api, { room, entries }, rs) {
    const roomId = room.id;
    const info = foldBridgeLinks(entries, room)[me];
    const snapshot = () => JSON.stringify([rs.links, rs.used, rs.codes, state.revoke]);
    const before = snapshot();
    const fresh = R.settleLinks(state, room, info, { ...linking, now: now() });
    if (snapshot() !== before) await save(state); // before anything is published: a used code stays used after a crash
    for (const { member, h, name } of fresh) {
      const who = `${cleanName(await nameOf(api, member)) || "a member"} (${member.slice(0, 8)})`;
      const text = `${name || "This account"} is now linked to ${who} in Radica. Not you? Send radica-unlink here.`;
      const id = `link_${h.slice(0, 32)}`;
      await matrix.sendText(mxOf.get(roomId), id, text, { [BRIDGE_CONTENT_KEY]: { room: roomId, msg_id: id } }).catch((e) => log(`[bridge] ${roomId}: link notice not sent to ${label} (${e.message})`));
    }
    const body = R.linksBody(rs, roomId, netId);
    if (info?.body === JSON.stringify(body)) return;
    const name = `room/${roomId}`;
    await logs.append(api, name, await signStateEntry(sk, name, app, stateSlotId("bridge_links", ""), body, Math.max(now(), (info?.ts ?? 0) + 1)));
  }

  async function publishRevocations(api) {
    for (const r of [...state.revoke]) {
      const badge = { acct: r.acct, user: "", ts: r.ts };
      const body = { type: "bridge_badge", net: netId, acct: r.acct, badge: { ...badge, sig: linking.sign(bridgeBadgeMessage(me, netId, badge)) } };
      await logs.append(api, "bridge-badges", await signStateEntry(sk, "bridge-badges", app, stateSlotId("bridge_badge", `${netId}|${r.acct}`), body, Math.max(now(), r.ts)));
      state.revoke = state.revoke.filter((x) => x !== r);
      await save(state);
    }
  }

  const imagesPaused = () => state.imageRuns?.n >= IMAGE_CRASHES && now() - state.imageRuns.at < IMAGE_PAUSE_MS;
  /** Run `fn`, which decodes an image, counting the attempt until it returns. */
  async function guarded(fn) {
    state.imageRuns = { n: (state.imageRuns?.n ?? 0) + 1, at: now() };
    try {
      await save(state); // a native crash cannot be caught: only what is on disk stops a restart loop
      return await fn();
    } finally {
      state.imageRuns = null;
      await save(state); // else a plain restart would count as a crash
    }
  }

  /**
   * The picture of a message whose text line is `line`: its `opened` entry and the caption, null = send the text line,
   * undefined = stop this room until the next tick. `read` = when the rooms were last read.
   */
  async function openPhoto(api, roomId, m, plain, line, read) {
    const tag = images && !m.bridged ? images.find(plain) : null;
    if (!tag || imagesPaused()) return null;
    const name = line.slice(0, line.indexOf(":")); // a name never holds one
    const caption = radicaToMatrix({ id: m.id, sender: m.sender, text: tag.rest }, name, roomId)?.content.body ?? name;
    if (caption.length > CAPTION_MAX) return null;
    let photo = opened.get(roomId);
    if (photo?.id !== m.id) {
      let bytes = "";
      try {
        bytes = await guarded(() => images.open(tag, (hash) => logs.getMedia(api, hash)));
      } catch (e) {
        log(`[bridge] ${roomId}: image of ${m.id} not checked (${e.message}), sent as text`);
      }
      if (bytes === null) {
        if (!(now() - waits.get(roomId) <= IMAGE_WAIT_EVERY_MS)) waits.set(roomId, now());
        if (now() - waits.get(roomId) < IMAGE_WAIT_MS) return undefined;
        log(`[bridge] ${roomId}: image of ${m.id} not found, sent as text`);
      }
      photo = { id: m.id, bytes: bytes || "", tries: 0 };
      opened.set(roomId, photo);
      // images are slow: the message may be deleted by now, so the next tick reads the room again
      if (now() - read > KEY_MAX_AGE_MS) return undefined;
    }
    return { photo, caption };
  }

  /** Radica -> Matrix. Stops at the first unsent message so the cursor never passes it. Returns when the rooms were last read. */
  async function pushRadica(api) {
    let read = now();
    const stale = () => images && now() - read > KEY_MAX_AGE_MS; // images are slow: a message may be deleted, a member gone
    for (const roomId of [...ctxs.keys()]) {
      if (stale()) { await refreshRooms(api); read = now(); }
      const ctx = ctxs.get(roomId);
      const mx = mxOf.get(roomId);
      const rs = state.rooms[roomId];
      if (ctx.status !== "on" || !mx || !rs || stopped.has(roomId)) continue;
      const { send, skip } = R.selectOutbound(ctx.entries, ctx.room, rs, me, now());
      const forget = (id) => { if (opened.get(roomId)?.id === id) opened.delete(roomId); };
      let dirty = skip.length > 0;
      for (const id of skip) { R.markSkipped(rs, id); forget(id); }
      for (const m of send) {
        if (stale()) break; // the next tick goes on from here
        const plain = m.text.startsWith("sym:") ? await decryptWithSymmetricKey(ctx.key, m.text) : m.text;
        const line = typeof plain !== "string" || isLinkLine(plain) ? null : m.bridged ? R.crossRelay(plain, label) : { name: await nameOf(api, m.sender), text: plain };
        const req = line ? radicaToMatrix({ id: m.id, sender: m.sender, text: line.text }, line.name, roomId) : null;
        if (!req) { R.markSkipped(rs, m.id); dirty = true; continue; } // sealed with an older key, empty, a link line, or not cross-relayable
        const withPhoto = await openPhoto(api, roomId, m, plain, req.content.body, read);
        if (withPhoto === undefined) break;
        const { photo, caption } = withPhoto ?? {};
        if (!R.takeToken(buckets, `out:${roomId}`, config.matrixMaxPerMin, now())) break;
        try {
          let eventId;
          if (photo?.bytes) {
            eventId = await matrix.sendPhoto(mx, photo.bytes, caption).catch((e) => {
              const refused = e.status === 400 || e.status === 413;
              if (refused || (e.status !== 429 && ++photo.tries >= IMAGE_TRIES)) photo.bytes = "";
              if (!refused) throw e;
              log(`[bridge] ${roomId}: ${label} refused the image of ${m.id} (${e.message}), sent as text`);
            });
          }
          if (!photo?.bytes) eventId = await matrix.sendText(mx, req.txnId, req.content.body, { [BRIDGE_CONTENT_KEY]: req.content[BRIDGE_CONTENT_KEY] });
          R.markSent(rs, m);
          if (eventId) R.remember(rs, eventId, m.id, "out");
          forget(m.id);
        } catch (e) {
          if (e.status === 400 || e.status === 413) { log(`[bridge] ${roomId}: ${label} refused ${m.id} (${e.message}), skipped`); R.markSkipped(rs, m.id); forget(m.id); dirty = true; continue; }
          log(`[bridge] ${roomId}: send to ${label} failed (${e.message}), retry next tick`);
          break;
        }
        // Saved per message: not every network deduplicates a resend (Matrix does, by txnId).
        await save(state);
        dirty = false;
      }
      if (dirty) await save(state);
    }
    return read;
  }

  /**
   * Turn a queued picture into its attachment tag, or its fallback line: from then on the item is plain text, so a failed
   * append never uploads twice. A throw is a temporary failure, the item stays as it is.
   */
  async function settleImage(api, item) {
    const { image } = item;
    let tag = images?.cached(image.uid);
    if (
      tag === undefined && images && image.id && image.tries < IMAGE_TRIES && !imagesPaused() &&
      (image.tries > 0 || R.takeToken(buckets, `img:${item.room}`, IMAGES_PER_MIN, now()))
    ) {
      image.tries++;
      tag = await guarded(() => images.make(image, (bytes) => logs.putMedia(api, bytes)));
    }
    item.text += (parseRelay(item.text)?.text ? "\n" : "") + (tag || image.fallback);
    delete item.image;
    await save(state);
  }

  /** Queue -> Radica, oldest first, per-room rate limit; a failure keeps the item and pauses that room until next tick. */
  async function drainQueue(api) {
    const blocked = new Set();
    const started = now();
    for (const item of [...state.queue]) {
      const ctx = ctxs.get(item.room);
      const drop = ctx?.status === "off" || stopped.has(item.room) || !config.rooms[item.room];
      if (!drop && (ctx?.status !== "on" || blocked.has(item.room))) continue;
      if (!drop && !R.takeToken(buckets, `in:${item.room}`, config.radicaMaxPerMin, now())) { blocked.add(item.room); continue; }
      try {
        if (!drop && item.image) {
          await settleImage(api, item);
          // images are slow: a member may be gone by now, so the next tick reads the room and its key again
          if (now() - started > KEY_MAX_AGE_MS) return;
        }
        if (drop) log(`[bridge] ${item.room}: no longer bridged, dropped a queued ${label} message`);
        else if (item.del) await logs.append(api, `room/${item.room}`, await signEntry(sk, `room/${item.room}`, app, { type: "chat_delete", roomId: item.room, messageId: item.del }));
        else R.remember(state.rooms[item.room], item.eventId, await appendChat(api, item.room, item.text, ctx.key, R.linkedMember(state.rooms[item.room], item.ext)));
        state.queue.splice(state.queue.indexOf(item), 1);
        await save(state);
      } catch (e) {
        log(`[bridge] ${item.room}: ${item.image ? "image" : "append"} failed (${e.message}), retry next tick`);
        blocked.add(item.room);
      }
    }
  }

  /** Reactions, both ways (TASK-176): bring the log, then the other network, to what the other side says now. */
  async function syncReactions(api) {
    for (const [roomId, ctx] of ctxs) {
      const mx = mxOf.get(roomId);
      const rs = state.rooms[roomId];
      if (ctx.status !== "on" || !mx || !rs || stopped.has(roomId)) continue;
      R.pruneReactions(state, roomId);
      const name = `room/${roomId}`;
      try {
        for (const { id, after, body } of R.planReactions(ctx.entries, ctx.room, rs, me)) {
          if (!R.takeToken(buckets, `react-in:${roomId}`, REACTIONS_PER_MIN, now())) break;
          await logs.append(api, name, await signStateEntry(sk, name, app, id, body, Math.max(now(), after + 1)));
        }
      } catch (e) {
        log(`[bridge] ${roomId}: reactions not written (${e.message}), retry next tick`);
      }
      for (const { on, want } of R.selectReactions(ctx.entries, ctx.room, rs, me)) {
        const pick = net.pickReactions(want);
        const had = Object.hasOwn(rs.sentReacts, on) ? rs.sentReacts[on] : {};
        const before = Object.keys(had);
        if (pick.length === before.length && pick.every((emoji) => before.includes(emoji))) continue;
        if (!R.takeToken(buckets, `react-out:${roomId}`, REACTIONS_PER_MIN, now())) break;
        let failed = false;
        try {
          await matrix.react(mx, on, pick, had, rs.reactSeq);
        } catch (e) {
          failed = true;
          log(`[bridge] ${roomId}: reaction to ${label} failed (${e.message}), retry next tick`);
        }
        // Only a removal needs a new number: a failed addition must be repeated with the one it had.
        if (before.some((emoji) => !Object.hasOwn(had, emoji))) rs.reactSeq++;
        if (Object.keys(had).length) rs.sentReacts[on] = had;
        else delete rs.sentReacts[on];
        await save(state);
        if (failed) break;
      }
    }
  }

  async function tick(api) {
    await joinRooms();
    await pullMatrix();
    await refreshRooms(api); // after the long-poll, so the key used below is the newest
    const read = await pushRadica(api);
    if (images && now() - read > KEY_MAX_AGE_MS) await refreshRooms(api); // a slow image: a member may be gone by now
    await drainQueue(api);
    await syncReactions(api); // last: reactions never hold a message
  }

  return { me, startup, tick, get botMxid() { return botMxid; }, stopped, ctxs };
}

export const log = (...a) => console.log(new Date().toISOString(), ...a);

/** Key, persisted state, Freenet logs and the reconnect loop. `keyHint` = where the owner pastes the key. */
export async function run({ config, client, net, images, keyHint = "group -> Add bridge" }) {
  for (const w of config.warnings) log("[config] warning:", w);
  const sk = await loadKey(config.keyFile, log);
  // Printed before any chat network or Freenet call, so the owner can add the bridge even while those are misconfigured.
  log(`[bridge] Radica bridge key (the group owner pastes it in Radica: ${keyHint}):`, publicKeyOf(sk));
  log(`[bridge] Radica app path: ${config.app} (must match the path you open Radica at)`);
  const stateFile = join(config.dataDir, "bridge.json");
  let raw = null;
  try { raw = JSON.parse(await readFile(stateFile, "utf8")); } catch (e) { if (e.code !== "ENOENT") throw e; }
  const state = R.normalizeState(raw);
  client.attach?.(state);
  const logs = await openLogs({ nodeWs: config.freenetWs, app: config.app, logWasm: config.logWasm, feedWasm: config.feedWasm, mediaWasm: config.mediaWasm, log });
  const bridge = createBridge({ config, sk, matrix: client, net, images, logs, state, save: (s) => writeJsonAtomic(stateFile, s), log });
  let started = false;
  for (;;) {
    try {
      const api = await logs.connect();
      log("connected to", config.freenetWs);
      if (!started) { await bridge.startup(api); started = true; }
      while (!api.closed) {
        try {
          await bridge.tick(api);
        } catch (e) {
          if (api.closed) break;
          log("tick failed, retrying in 30s:", e.message || e);
          await sleep(ERROR_WAIT_MS);
        }
      }
      log("Freenet WebSocket closed, reconnecting");
    } catch (e) {
      log("error, retrying in 30s:", e.message || e);
      await sleep(ERROR_WAIT_MS);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const config = loadConfig(process.env);
  await run({ config, client: createMatrixClient({ homeserver: config.homeserver, accessToken: config.accessToken, log }) });
}
