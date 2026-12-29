// TASK-156: reading a room's log for the Rooms page leaves no trace. The real `FreenetClient` over a fake node (loader hooks as in legacySnapshotClient.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createNativeRoomDescriptor } from "../src/nativeRooms.ts";
import { safeStorage } from "../src/storage.ts";
import { keyed, newEntry, oldEntry, person } from "./legacyFixtures.ts";

const secrets = new Map<string, string>();
(globalThis as any).__node = secrets;
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === "./delegate.ts") return { url: "stub:node", shortCircuit: true };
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
    if (url === "stub:asset") return { format: "module", source: "export default 'data:application/wasm;base64,AA=='", shortCircuit: true };
    if (url === "stub:model") return { format: "module", source: "export const Moderator = { load: async () => ({ analyze: async () => ({}) }) };", shortCircuit: true };
    if (url === "stub:node")
      return {
        format: "module",
        source: `const n = globalThis.__node;
          export const nodeGet = async (k) => n.get(k) ?? null, nodeRead = nodeGet, nodePut = async (k, v) => void n.set(k, v), nodeAppKey = async () => null;`,
        shortCircuit: true,
      };
    return next(url, ctx);
  },
});
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel;
const { FreenetClient } = await import("../src/freenet.ts");

const ID = "privroom_peek1";
const LOG = `room/${ID}`;
const alice = person(1);
const mallory = person(2);
const { room } = await createNativeRoomDescriptor(alice, "Garden", ID, alice.pubkey);
const made = await newEntry(LOG, alice, "d1", { type: "private_room", room });
const forged = { ...(await newEntry(LOG, mallory, "d2", { type: "private_room", room: { ...room, creator: mallory.pubkey } })), author: alice.pubkey };

/** A connected client whose node answers one plain read with `answer`; any other use of the node is recorded too. */
function client(answer: () => Promise<Uint8Array | null>) {
  const c = new FreenetClient() as any;
  const calls: [string, ...unknown[]][] = [];
  c.net = new Proxy({}, {
    get: (_t, name: string) => async (...args: unknown[]) => {
      calls.push([name, ...args]);
      const state = await answer();
      return state && { state, key: args[0] };
    },
  });
  c.isConnected = true;
  return { c, calls };
}
const state = (entries: unknown) => async () => new TextEncoder().encode(JSON.stringify({ entries }));
const stored = () => JSON.stringify([safeStorage.keys().sort().map((k) => [k, safeStorage.getItem(k)]), [...secrets]]);

test("peekRoomLog returns the verified control entries with one plain read: nothing stored, followed, pushed or announced", async () => {
  const chat = await newEntry(LOG, alice, "m1", { type: "chat", text: "secret" });
  const { c, calls } = client(state({ ...keyed(made, chat, await oldEntry(LOG, alice, "old", { type: "private_room", room })), ...keyed(forged), "x:y": made, "z:z": null }));
  const sent: unknown[] = [];
  c.broadcast = (m: unknown) => sent.push(m);
  const before = stored();
  const out = await c.peekRoomLog(ID);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(out.map((e: { id: string }) => e.id), ["d1"]);
  assert.equal(stored(), before);
  assert.equal(calls.length, 1);
  assert.deepEqual(c.logs.entries(LOG), []); // after counting: `entries` itself asks the node for old generations
  assert.deepEqual(c.privateRooms.readRooms(), []);
  assert.deepEqual(sent, []);
  const [name, , watch, urgent, fetchCode, ms] = calls[0];
  assert.deepEqual([name, watch, urgent, fetchCode, ms], ["getRawWithKey", undefined, false, false, 10_000]);
});

test("peekRoomLog: nobody published it or too big gives nothing; a failed read or no node throws", async () => {
  assert.deepEqual(await client(async () => null).c.peekRoomLog(ID), []);
  assert.deepEqual(await client(async () => new Uint8Array(8 * 1024 * 1024 + 1)).c.peekRoomLog(ID), []);
  const many = Object.fromEntries(Array.from({ length: 2_001 }, (_, i) => [`k${i}`, made]));
  assert.deepEqual(await client(state({ ...many, ...keyed(made) })).c.peekRoomLog(ID), []);
  assert.deepEqual(await client(async () => new TextEncoder().encode("{}")).c.peekRoomLog(ID), []);
  await assert.rejects(client(async () => { throw new Error("timeout"); }).c.peekRoomLog(ID), /timeout/);
  const off = client(async () => null);
  off.c.isConnected = false;
  await assert.rejects(off.c.peekRoomLog(ID), /Not connected/);
  assert.equal(off.calls.length, 0);
});

test("peerBios follows the profiles read this session: set, replaced, removed", () => {
  const { c } = client(async () => null);
  const seen = (bio: string, updated_at: number) => c.feeds.deps.onPeerProfile(alice.pubkey, { display_name: "Alice", bio, updated_at });
  seen("one", 1);
  seen("two", 2);
  assert.deepEqual(c.peerBios.get(alice.pubkey), { bio: "two", ts: 2 });
  seen("", 3);
  assert.equal(c.peerBios.has(alice.pubkey), false);
});
