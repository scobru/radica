// TASK-180: a revocation learned while a conversation is open takes the void messages out of it, and nothing is sealed to
// a person who revoked the only key they had. The real `FreenetClient` without network (hooks as in dmWakeup.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as ed from "@noble/ed25519";
import { canonicalCert, CONTENT, enc, state } from "./visoRevocations.helpers.ts";
import { bytesToHex, logMsg2, profileMsg4 } from "../src/crypto.ts";
import type { LogEntry } from "../src/logfold.ts";
import type { UserIdentity } from "../src/types.ts";

registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "@desert-ant-labs/moderator") return { url: "stub:model", shortCircuit: true };
    if (/\.(wasm|css)$|\?url$|\.wasm\?/.test(spec)) return { url: "stub:asset", shortCircuit: true };
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".")) return next(`${spec}.ts`, ctx);
      throw e;
    }
  },
  load(url, ctx, next) {
    if (url === "stub:asset") return { format: "module", source: "export default ''", shortCircuit: true };
    if (url === "stub:model") return { format: "module", source: "export const Moderator = { load: async () => ({ analyze: async () => ({}) }) };", shortCircuit: true };
    return next(url, ctx);
  },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
const { FreenetClient } = await import("../src/freenet.ts");
const { safeStorage } = await import("../src/storage.ts");

const PEER_SK = new Uint8Array(32).fill(7);
const PEER = bytesToHex(ed.getPublicKey(PEER_SK));
const APP_SK = new Uint8Array(32).fill(8);
const APP = bytesToHex(ed.getPublicKey(APP_SK));
const MY_SK = new Uint8Array(32).fill(5);
const ME = bytesToHex(ed.getPublicKey(MY_SK));
const ROOM = ME < PEER ? `${ME}:${PEER}` : `${PEER}:${ME}`;
const sign = (m: string) => bytesToHex(ed.sign(enc.encode(m), APP_SK));
const settle = () => new Promise((r) => setTimeout(r, 50));

function message(id: string, ts: number, certTs: number): LogEntry {
  const body = JSON.stringify({ type: "chat", message: { id, room_id: ROOM, sender: PEER, recipient: ME, text: "x", timestamp: ts, sig: "" } });
  const nonce = 0;
  const e: LogEntry = { author: PEER, id: `e_${id}`, ts, body, sig: "", v: 2, nonce, cert: canonicalCert(PEER_SK, APP, certTs) };
  e.sig = sign(logMsg2(`dm/${ROOM}`, PEER, e.id, ts, body, nonce));
  return e;
}

test("a revocation learned later empties the chat of void messages, and sending says why it cannot", async () => {
  const c = new FreenetClient() as any;
  let answer: Uint8Array | null = null;
  c.visoLookup = { get: async () => answer };
  c.net.getText = c.net.get = async () => null;
  c.net.push = async () => {};
  c.net.legacy = async () => null;
  c.identity = { pubkey: ME, secretKey: MY_SK, encPub: ME, sign: async (m: string) => bytesToHex(ed.sign(enc.encode(m), MY_SK)) } as UserIdentity;
  c.me = ME;
  c.isConnected = true;

  const profile = { display_name: "Ada", bio: "", avatar_url: "", enc_pub: APP, updated_at: 900, sig: "", cert: canonicalCert(PEER_SK, APP, 400), v: 3 };
  profile.sig = sign(profileMsg4(PEER, profile));
  safeStorage.setItem(`freenet_feed_${PEER}`, JSON.stringify({ owner: PEER, posts: {}, following: [], profile }));

  answer = state(PEER_SK, { [`revoked:${APP}`]: [500, CONTENT] });
  const old = message("old", 1000, 400);
  const fresh = message("new", 1001, 600);
  const shown = () => JSON.parse(safeStorage.getItem(`freenet_chat_${ROOM}`) ?? "[]").map((m: { id: string }) => m.id).sort();

  // before Viso answers, both messages are in the conversation
  const entries = Object.fromEntries([old, fresh].map((e) => [`${e.author}:${e.id}`, e]));
  safeStorage.setItem(`freenet_log_dm/${ROOM}`, JSON.stringify(entries));
  c.logs.markLoaded(`dm/${ROOM}`);
  c.applyLog(`dm/${ROOM}`);
  assert.deepEqual(shown(), ["new", "old"]);

  await settle();
  assert.deepEqual(shown(), ["new"]);
  assert.equal(Object.keys(JSON.parse(safeStorage.getItem(`freenet_log_dm/${ROOM}`)!)).length, 2, "hidden, not deleted");

  await assert.rejects(c.sendChatMessage(c.identity, PEER, "hello"), /revoked Radica's access/);
  assert.equal(c.knownPeers[PEER], undefined);
});

test("sessionRevoked: only for the certificate that was revoked", async () => {
  const c = new FreenetClient() as any;
  c.visoLookup = { get: async () => state(PEER_SK, { [`revoked:${APP}`]: [500, CONTENT] }) };
  c.net.getText = c.net.get = async () => null;
  c.isConnected = true;
  c.me = PEER;
  c.identity = { pubkey: PEER, cert: canonicalCert(PEER_SK, APP, 400), sign: async () => "" };
  c.sessionRevoked();
  await settle();
  assert.equal(c.sessionRevoked(), true);
  c.identity = { ...c.identity, cert: canonicalCert(PEER_SK, APP, 600) };
  assert.equal(c.sessionRevoked(), false);
});
