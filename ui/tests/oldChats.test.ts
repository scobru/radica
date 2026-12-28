// TASK-148: old-format messages and rooms are read from the earlier contracts, where log v4 leaves them.
import { it } from "node:test";
import assert from "node:assert/strict";
import type { LogEntry } from "../src/logfold.ts";
import { LogStore } from "../src/logStore.ts";
import { OldChats } from "../src/oldChats.ts";
import { newEntry, oldEntry, person } from "./legacyFixtures.ts";

const [A, B, C] = [person(1), person(2), person(3)];
const DM = `dm/${[A.pubkey, B.pubkey].sort().join(":")}`;
const keyed = (...es: LogEntry[]) => ({ entries: Object.fromEntries(es.map((e) => [`${e.author}:${e.id}`, e])) });
const settle = () => new Promise((r) => setTimeout(r, 50));

function rig(answer: () => { states: { entries: Record<string, LogEntry> }[]; complete: boolean }) {
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
  const at = { now: 1000, on: true, asked: 0, ready: [] as string[] };
  const make = () => new OldChats({ legacy: async () => (at.asked++, answer()), isConnected: () => at.on, storage, onReady: (n) => void at.ready.push(n), now: () => at.now });
  return { mem, storage, at, make };
}

it("only signed old-format entries of the two people count, and they are never stored or pushed", async () => {
  const good = await oldEntry(DM, A, "m1", { type: "chat" });
  const { at, make, mem, storage } = rig(() => ({
    states: [keyed(good, { ...good, id: "forged" }, { ...good, id: "changed", body: "{}" }), keyed()],
    complete: true,
  }));
  const extra = [await oldEntry(DM, C, "m2", { type: "chat" }), await oldEntry(DM, B, "future", { type: "chat" }, 2000), await newEntry(DM, B, "m3", { type: "chat" })];
  const all = rig(() => ({ states: [keyed(good, ...extra)], complete: true }));
  const filtered = all.make();
  filtered.log(DM);
  await settle();
  assert.deepEqual(filtered.log(DM), [good]);

  const old = make();
  const pushed: unknown[] = [];
  const store = new LogStore({
    storage, frozen: (n) => old.log(n), isConnected: () => true, identity: () => null, onApplied: () => {}, onChanged: () => {},
    net: { get: async () => ({ entries: {} }) as never, push: async (_id, v) => void pushed.push(v), liveAge: () => null },
  });
  assert.deepEqual(store.entries(DM), []);
  await settle();
  assert.deepEqual(store.entries(DM), [good]);
  assert.equal(store.entries(DM), store.entries(DM), "one array while unchanged");
  await store.refresh(DM, true);
  assert.deepEqual([pushed, mem.get(`freenet_log_${DM}`) ?? "{}", at.ready, at.asked], [[], "{}", [DM], 1]);
});

it("asks only for conversations and rooms, only when connected, again after no answer, and not again when there are none", async () => {
  let complete = false;
  const r = rig(() => ({ states: complete ? [keyed()] : [], complete }));
  const old = r.make();
  old.log("communities");
  old.log(`inbox/${A.pubkey}`);
  r.at.on = false;
  old.log("room/r1");
  assert.equal(r.at.asked, 0);
  r.at.on = true;
  old.log("room/r1");
  old.log("room/r1");
  await settle();
  assert.equal(r.at.asked, 1);
  r.at.now += 60_000;
  complete = true;
  old.log("room/r1");
  await settle();
  r.make().log("room/r1");
  await settle();
  assert.equal(r.at.asked, 2);
});
