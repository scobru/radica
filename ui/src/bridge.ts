// Bridge (Matrix, Telegram) view helpers for room chat (TASK-026). Pure: no DOM, no network.
import { sha256 } from "@noble/hashes/sha2.js";
import { cleanBridgeUser, LINK_TTL_MS, linkLine, parseRelay, reactionCount, skipOutbound, type RelayLine } from "../../shared/bridge.js";
import { BRIDGE_ISSUERS, bridgeBadgeMessage, bridgeLinkMessage } from "../../shared/protocol.js";
import { liveBridgeLink, type BridgeBadge, type BridgeLinks } from "../../shared/roomFold.js";
import { bytesToHex, verifySignature } from "./crypto.ts";
import type { LogEntry } from "./logfold.ts";
import type { ModerationPolicy } from "./moderationPolicy.ts";
import type { ChatMessage, PrivateRoom } from "./types.ts";

/** Bridge keys of the room (`room_bridge` members). */
export function roomBridges(room: Pick<PrivateRoom, "bridges"> | null | undefined): string[] {
  return Object.keys(room?.bridges ?? {});
}

/** True when `pk` is a bridge of the room. */
export function isBridgeSender(room: Pick<PrivateRoom, "bridges"> | null | undefined, pk: string): boolean {
  return skipOutbound(pk, room?.bridges);
}

/** `{net, name, text}` for a relay line posted by a bridge of the room; null otherwise (a member cannot pose as a bridged user). */
export function bridgedView(msg: Pick<ChatMessage, "sender" | "text">, room: Pick<PrivateRoom, "bridges"> | null | undefined): RelayLine | null {
  return isBridgeSender(room, msg.sender) ? parseRelay(msg.text) : null;
}

/**
 * Layer 2 room chat filter: hidden/blocked authors (hiding a bridge hides all it relays), curator-reported
 * `<sender>:<msgId>` and AI-held targets. A linked line (TASK-162) is hidden for its member's reasons too.
 * The reader always sees their own messages, and the lines linked to them.
 */
export function isRoomMessageHidden(
  msg: Pick<ChatMessage, "id" | "sender" | "linked">,
  _room: Pick<PrivateRoom, "bridges"> | null | undefined,
  opts: { policy: Pick<ModerationPolicy, "isAuthorHidden" | "isTargetReported">; held?: Set<string>; me?: string | null },
): boolean {
  if (opts.me && (msg.sender === opts.me || msg.linked === opts.me)) return false;
  return [msg.sender, ...(msg.linked ? [msg.linked] : [])].some((author) => {
    const target = `${author}:${msg.id}`;
    return opts.policy.isAuthorHidden(author) || opts.policy.isTargetReported(target) || Boolean(opts.held?.has(target));
  });
}

/** `bridgedView` as `{net, name, text}`, name and text run through `mask` (the reader's bad-word masking, layer 1) when given; null for non-bridge senders. */
export function maskedRelay(
  msg: Pick<ChatMessage, "sender" | "text">,
  room: Pick<PrivateRoom, "bridges"> | null | undefined,
  mask?: ((s: string) => string) | null,
): RelayLine | null {
  const v = bridgedView(msg, room);
  if (!v) return null;
  return mask ? { net: v.net, name: mask(v.name), text: mask(v.text) } : v;
}

/** Name shown for a bridge of the room (member list, its own announcement). */
export const BRIDGE_NAME = "Bridge";

/** `BRIDGE_NAME` when `pk` is a bridge of the room (any case), else `fallback`. */
export function bridgeDisplayName(room: Pick<PrivateRoom, "bridges"> | null | undefined, pk: string, fallback: string): string {
  return isBridgeSender(room, pk) ? BRIDGE_NAME : fallback;
}

/** People behind one emoji of a message: a bridge of the room counts for as many as it says, anyone else for one. */
export function reactionTotal(who: string[], counts: Record<string, number> | undefined, room: Pick<PrivateRoom, "bridges"> | null | undefined): number {
  return who.reduce((sum, pk) => sum + (isBridgeSender(room, pk) ? reactionCount(counts?.[pk]) : 1), 0);
}

// Account links and badges (TASK-162)

export const BRIDGE_BADGES_LOG = "bridge-badges";
export type BridgeNet = "matrix" | "telegram";
export const NET_NAMES: Readonly<Record<BridgeNet, string>> = { telegram: "Telegram", matrix: "Matrix" };

/** `messages` without any `linked` field that is not a live link of the bridge that sent it. */
export function trustedLinks(messages: ChatMessage[], links: Record<string, BridgeLinks>): ChatMessage[] {
  if (!messages.some((m) => m.linked !== undefined)) return messages;
  return messages.map((m) => {
    if (m.linked === undefined || liveBridgeLink(links, m.sender, m.linked)) return m;
    const { linked: _untrusted, ...rest } = m;
    return rest;
  });
}

/** A new one-time code: `line` is for the member only (never stored or logged), `h` and `exp` go in the public request. */
export function createLinkCode(roomId: string, bridge: string, member: string, now = Date.now()): { line: string; h: string; exp: number } {
  const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(16)));
  const h = bytesToHex(sha256(new TextEncoder().encode(bridgeLinkMessage(roomId, bridge, member, secret))));
  return { line: linkLine(secret, h), h, exp: now + LINK_TTL_MS };
}

export interface BridgeAccount {
  bridge: string;
  net: BridgeNet;
  /** This bridge's key is pinned for its network: only then can a badge be offered. */
  pinned: boolean;
  state: "none" | "waiting" | "expired" | "linked";
  /** When the current code stops working. */
  exp: number;
}

/** One row per bridge of the room that supports linking, with the state of `me`'s link. */
export function bridgeAccounts(links: Record<string, BridgeLinks>, me: string, now = Date.now()): BridgeAccount[] {
  return Object.entries(links).flatMap(([bridge, info]) => {
    if (!info.net) return [];
    const req = Object.hasOwn(info.requests, me) ? info.requests[me] : null;
    const state = liveBridgeLink(links, bridge, me) ? "linked" : !req?.h ? "none" : now <= req.exp ? "waiting" : "expired";
    return [{ bridge, net: info.net, pinned: BRIDGE_ISSUERS[info.net] === bridge, state, exp: req?.exp ?? 0 }];
  });
}

type BadgeEntry = { author: string; net: BridgeNet; badge: BridgeBadge | null; after: number };

/** The newest `bridge_badge` entry of each slot: per author and network, and per account too for a bridge's revocations. */
function badgeSlots(entries: LogEntry[]): BadgeEntry[] {
  const newest = new Map<string, { e: LogEntry; b: any }>();
  for (const e of entries) {
    let b: any;
    try {
      b = JSON.parse(e.body);
    } catch {
      continue;
    }
    if (b?.type !== "bridge_badge" || (b.net !== "matrix" && b.net !== "telegram")) continue;
    const k = `${e.author}|${b.net}|${b.acct ?? ""}`;
    const cur = newest.get(k)?.e;
    if (!cur || e.ts > cur.ts || (e.ts === cur.ts && e.sig > cur.sig)) newest.set(k, { e, b });
  }
  return [...newest.values()].map(({ e, b }) => {
    const g = b.badge;
    const ok = g && typeof g.acct === "string" && typeof g.user === "string" && Number.isSafeInteger(g.ts) && typeof g.sig === "string";
    return { author: e.author, net: b.net, badge: ok ? g : null, after: Number.isFinite(b.after) ? b.after : 0 };
  });
}

/** My badge slot of `net`: the badge I publish, if any, and the time a new one must be above (a removed badge stays removed). */
export function badgeSlot(entries: LogEntry[], me: string, net: BridgeNet): { badge: BridgeBadge | null; ts: number } {
  const s = badgeSlots(entries.filter((e) => e.author === me)).find((x) => x.net === net);
  return { badge: s?.badge ?? null, ts: Math.max(s?.badge?.ts ?? 0, s?.after ?? 0) };
}

/** Whether `badge` was signed for `member` by the key pinned for `net`. */
export async function verifyBridgeBadge(member: string, net: BridgeNet, badge: BridgeBadge, issuers: Readonly<Record<BridgeNet, string>> = BRIDGE_ISSUERS): Promise<boolean> {
  return verifySignature(bridgeBadgeMessage(member, net, badge), badge.sig, issuers[net]); // cached there
}

export type BridgeBadges = Partial<Record<BridgeNet, { user: string; ts: number }>>;

/** Telegram / Matrix badges per author, from the `bridge-badges` log: for each outside account the newest valid signature
 *  wins, and when that is the bridge's own revocation nobody has the badge. No trust weight, not a proof of being human. */
export async function verifiedBridgeBadges(
  entries: LogEntry[],
  issuers: Readonly<Record<BridgeNet, string>> = BRIDGE_ISSUERS,
): Promise<Map<string, BridgeBadges>> {
  const slots = badgeSlots(entries).filter((s) => s.badge);
  const valid = await Promise.all(slots.map((s) => verifyBridgeBadge(s.author, s.net, s.badge!, issuers)));
  const winners = new Map<string, BadgeEntry>();
  slots.forEach((s, i) => {
    const k = `${s.net}|${s.badge!.acct}`;
    if (valid[i] && !(winners.get(k)?.badge!.ts! >= s.badge!.ts)) winners.set(k, s);
  });
  const out = new Map<string, BridgeBadges>();
  for (const { author, net, badge } of winners.values()) {
    if (author === issuers[net]) continue;
    out.set(author, { ...out.get(author), [net]: { user: cleanBridgeUser(net, badge!.user), ts: badge!.ts } });
  }
  return out;
}
