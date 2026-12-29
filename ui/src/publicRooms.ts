// Rooms page (TASK-156): which private rooms and channels were shared publicly by the person who made them.
// Pure: no DOM, storage or network. A share holds the room key (`keyHex`, `link`): memory only, never in markup, logs or the page URL.
import { decryptWithSymmetricKey, hexToBytes } from "./crypto.ts";
import { foldRoom, isPostDeletedInCommunity, type LogEntry } from "./logfold.ts";
import type { ModerationPolicy } from "./moderationPolicy.ts";
import { roomInvitesIn } from "./nativeRooms.ts";
import type { Community, Post } from "./types.ts";

const HEX64_RE = /^[0-9a-f]{64}$/;
const ROOM_ID_RE = /^privroom_\w{1,80}$/; // it becomes a log name
export const MAX_ROOM_READS = 40;
export const MAX_ROOM_READS_PER_SHARER = 10;

const norm = (s: unknown): string => (typeof s === "string" ? s.toLowerCase() : "");

export interface RoomShare {
  roomId: string;
  keyHex: string;
  link: string;
  sharer: string;
  source: "post" | "profile" | "community";
  /** Post id, profile key or community id. */
  sourceId: string;
  ts: number;
}

/** What a room's own log says about it. */
export interface PublicRoom {
  creator: string;
  name_encrypted: string;
  is_channel: boolean;
}

export interface RoomShareSources {
  posts: Iterable<Post>;
  /** The current caption: the newest edit, else the original. */
  captionOf: (post: Post) => string;
  bios: Iterable<[pubkey: string, { bio: string; ts: number }]>;
  communities: Community[];
  policy: Pick<ModerationPolicy, "me" | "isAuthorHidden" | "isTargetReported" | "isPostHidden" | "hiddenCommunities">;
}

/**
 * Every invite whose sharer says they made the room, newest first, minus what moderation hides (my own shares stay).
 * Only a claim: `listPublicRooms` checks it against the room's log.
 */
export function collectRoomShares({ posts, captionOf, bios, communities, policy }: RoomShareSources): RoomShare[] {
  const out: RoomShare[] = [];
  const add = (text: string, author: string, source: RoomShare["source"], sourceId: string, ts: number, allowed?: Set<string>) => {
    const sharer = norm(author);
    if (!HEX64_RE.test(sharer)) return;
    const mine = sharer === policy.me;
    if (!mine && policy.isAuthorHidden(sharer)) return;
    for (const { roomId, keyHex, link, creator } of roomInvitesIn(text)) {
      if (norm(creator) !== sharer || !ROOM_ID_RE.test(roomId) || !HEX64_RE.test(norm(keyHex))) continue;
      if (allowed && !allowed.has(link)) continue;
      if (!mine && policy.isTargetReported(`${sharer}:${roomId}`)) continue;
      out.push({ roomId, keyHex, link, sharer, source, sourceId, ts });
    }
  };
  for (const p of posts) {
    const caption = captionOf(p);
    if (!caption.includes("join_room=")) continue;
    if (norm(p.author) !== policy.me) {
      if (policy.isPostHidden(p, { checkCommunity: true })) continue;
      const comm = p.community_id ? communities.find((c) => c.id === p.community_id || c.slug === p.community_id) : null;
      if (comm && (policy.hiddenCommunities.has(comm.id) || isPostDeletedInCommunity(comm, p))) continue;
    }
    add(caption, p.author, "post", p.id, p.timestamp);
  }
  for (const [pubkey, { bio, ts }] of bios) add(bio, pubkey, "profile", pubkey, ts);
  for (const c of communities) {
    if (norm(c.creator) !== policy.me && policy.hiddenCommunities.has(c.id)) continue;
    // a moderator can edit the description: only links the founder published too count as shared by the founder
    const byFounder = new Set(roomInvitesIn(c.creator_description ?? "").map((i) => i.link));
    add(c.description, c.creator, "community", c.id, c.created_at, byFounder);
  }
  return out.sort((a, b) => b.ts - a.ts);
}

/**
 * The room ids to read next, in the order of `shares`, within the caps of one page opening. `asked`: ids already read or
 * being read since the page opened (they use up the caps). `cached`: ids with a verdict still valid (free).
 */
export function roomsToRead(shares: RoomShare[], asked: ReadonlySet<string>, cached: (roomId: string) => boolean): string[] {
  const perSharer = new Map<string, number>();
  const counted = new Set<string>();
  const count = (s: RoomShare) => {
    counted.add(s.roomId);
    perSharer.set(s.sharer, (perSharer.get(s.sharer) ?? 0) + 1);
  };
  for (const s of shares) if (asked.has(s.roomId) && !counted.has(s.roomId)) count(s);
  const out: string[] = [];
  for (const s of shares) {
    if (asked.size + out.length >= MAX_ROOM_READS) break;
    if (counted.has(s.roomId) || cached(s.roomId) || (perSharer.get(s.sharer) ?? 0) >= MAX_ROOM_READS_PER_SHARER) continue;
    count(s);
    out.push(s.roomId);
  }
  return out;
}

const bodyOf = (e: LogEntry): any => {
  try {
    return JSON.parse(e.body);
  } catch {
    return null;
  }
};

/** A room log entry that decides who made the room, its members or its name (not a message). */
export function isRoomControlEntry(e: LogEntry): boolean {
  return /^(private_room$|room_)/.test(String(bodyOf(e)?.type));
}

/**
 * The room as its log describes it, or null when it has no creator that can be told for sure. Anyone can add a backdated
 * descriptor naming themselves, so two authors of one mean a dispute: not listed. `entries` must be verified.
 */
export function foldPublicRoom(entries: LogEntry[], roomId: string): PublicRoom | null {
  const creators = new Set<string>();
  for (const e of entries) {
    const b = bodyOf(e);
    if ((b?.type === "private_room" || b?.type === "room_invite") && b.room?.id === roomId && norm(b.room.creator) === norm(e.author)) {
      creators.add(norm(e.author));
    }
  }
  if (creators.size !== 1) return null;
  const [creator] = creators;
  try {
    const room = foldRoom(entries, roomId, undefined, creator);
    return room && { creator, name_encrypted: room.name_encrypted, is_channel: !!room.is_channel };
  } catch {
    return null; // a malformed descriptor (signed, but not checked by the contract)
  }
}

/** The room's current name, or null when this key does not open it (rotated after a kick, or a name that is not sealed). */
export async function openRoomName(keyHex: string, name_encrypted: string): Promise<string | null> {
  // decryptWithSymmetricKey returns text that is not sealed as it is, and a placeholder when it fails
  if (typeof name_encrypted !== "string" || !/^sym:[0-9a-f]+:[0-9a-f]+$/i.test(name_encrypted) || !HEX64_RE.test(norm(keyHex))) return null;
  const name = await decryptWithSymmetricKey(hexToBytes(keyHex), name_encrypted);
  return name.startsWith("[Encrypted room message") ? null : name;
}

/** One room per id: the first share whose sharer made the room and whose key opens its current name. `name` is not masked. */
export async function listPublicRooms(
  shares: RoomShare[],
  verdicts: ReadonlyMap<string, PublicRoom | null>,
): Promise<{ share: RoomShare; name: string; is_channel: boolean }[]> {
  const out = new Map<string, { share: RoomShare; name: string; is_channel: boolean }>();
  for (const share of shares) {
    const room = verdicts.get(share.roomId);
    if (!room || out.has(share.roomId) || room.creator !== share.sharer) continue;
    const name = await openRoomName(share.keyHex, room.name_encrypted);
    if (name !== null) out.set(share.roomId, { share, name, is_channel: room.is_channel });
  }
  return [...out.values()];
}
