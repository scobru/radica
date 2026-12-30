// Signed records in the old and the current format, for the TASK-154 tests.
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import {
  bytesToHex, formatCommentSignatureMessage, formatLikeSignatureMessage, formatLogEntryMessage, grindNonce, logMsg2Of, postMsg3,
} from "../src/crypto.ts";
import type { SnapshotFile } from "../src/legacySnapshot.ts";
import type { LogEntry } from "../src/logfold.ts";
import type { Comment, Like, Post, UserIdentity } from "../src/types.ts";

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));
const enc = new TextEncoder();

export function person(seed: number): UserIdentity {
  const secretKey = new Uint8Array(32).fill(seed);
  const pubkey = bytesToHex(ed.getPublicKey(secretKey));
  return { pubkey, secretKey, encPub: pubkey, sign: async (m: string) => bytesToHex(await ed.signAsync(enc.encode(m), secretKey)) };
}

export async function oldEntry(log: string, s: UserIdentity, id: string, body: object | string, ts = 100): Promise<LogEntry> {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return { author: s.pubkey, id, ts, body: text, sig: await s.sign(formatLogEntryMessage(log, s.pubkey, id, ts, text)) };
}

export async function newEntry(log: string, s: UserIdentity, id: string, body: object, ts = 200): Promise<LogEntry> {
  const text = JSON.stringify(body);
  const msgOf = logMsg2Of(log, s.pubkey, id, ts, text);
  const nonce = log.endsWith(`/${s.pubkey}`) ? 0 : grindNonce(msgOf);
  return { author: s.pubkey, id, ts, body: text, sig: await s.sign(msgOf(nonce)), v: 2, nonce };
}

export async function oldComment(s: UserIdentity, post: string, id: string, text = `text ${id}`, timestamp = 100): Promise<Comment> {
  return { id, post_id: post, author: s.pubkey, text, timestamp, sig: await s.sign(formatCommentSignatureMessage(id, post, s.pubkey, text, timestamp)) };
}

export async function oldLike(s: UserIdentity, owner: UserIdentity, post: string, liked = true, ts = 100): Promise<Like> {
  return { liked, ts, sig: await s.sign(formatLikeSignatureMessage(owner.pubkey, post, s.pubkey, liked, ts)) } as Like;
}

export async function newPost(s: UserIdentity, id: string, extra: Partial<Post> = {}): Promise<Post> {
  const p: Post = { id, author: s.pubkey, category: "thought", caption: `post ${id}`, timestamp: 100, sig: "", v: 3, comments: {}, likes: {}, ...extra };
  p.sig = await s.sign(postMsg3(p));
  return p;
}

/** `<author>:<id>` -> record, as contracts keep them. */
export const keyed = <T extends { author: string; id: string }>(...es: T[]): Record<string, T> => Object.fromEntries(es.map((e) => [`${e.author}:${e.id}`, e]));

export const snapshot = (logs: SnapshotFile["logs"] = {}, feeds: SnapshotFile["feeds"] = {}): SnapshotFile => ({ v: 1, made: 1, logs, feeds });
