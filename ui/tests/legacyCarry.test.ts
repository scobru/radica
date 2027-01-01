import { test } from "node:test";
import assert from "node:assert/strict";
import { register } from "node:module";
import { CURRENT, legacyFor } from "../src/legacy.ts";

// Node has no Vite: resolve the `?url` wasm imports to their own specifier
register("data:text/javascript," + encodeURIComponent(`export async function resolve(s, c, next) {
  if (s.endsWith("?url")) return { url: "data:text/javascript," + encodeURIComponent("export default " + JSON.stringify(s)), shortCircuit: true };
  return next(s, c);
}`));
globalThis.fetch = (async (url: string) => new Response(new TextEncoder().encode(String(url)))) as typeof fetch;
// the 30s/45s request timers of network.ts are never cleared: do not let them hold the test process open
const st = globalThis.setTimeout;
globalThis.setTimeout = ((f: () => void, ms?: number) => { const t = st(f, ms); if ((ms ?? 0) >= 8000) t.unref(); return t; }) as typeof setTimeout;
const { FreenetNetwork } = await import("../src/network.ts");
const { safeStorage } = await import("../src/storage.ts");

const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
const gens = legacyFor("log:room/privroom_x");
type Answer = object | "missing" | "timeout" | "empty";
const entry = (k: string, extra: Record<string, unknown> = {}) => ({ entries: { [`${"a".repeat(64)}:${k}`]: { author: "a".repeat(64), id: k, kind: "msg", body: k, ts: 1, sig: "s", v: 2, ...extra } } });

/** A node: `old[i]` answers legacy generation i, `current` the new key; anything else is "not found". */
function node(old: Answer[], { current = "missing" as Answer, failPush = false } = {}) {
  const log: { op: "put" | "update"; keys: string[] }[] = [];
  const asked: string[] = [];
  const changed: string[] = [];
  const keys = (bytes: ArrayLike<number>) => Object.keys(JSON.parse(new TextDecoder().decode(Uint8Array.from(bytes))).entries);
  const send = (op: "put" | "update", bytes: ArrayLike<number>) => {
    if (failPush) throw new Error("refused");
    log.push({ op, keys: keys(bytes) });
  };
  const api = {
    async get(r: any) {
      const code = hex(Uint8Array.from(r.key.code));
      asked.push(code);
      const i = gens.indexOf(code);
      const a = i < 0 ? current : (old[i] ?? "missing");
      if (a === "missing") throw new Error("Contract not found");
      if (a === "timeout") throw new Error("Freenet request timeout");
      return { state: a === "empty" ? new Uint8Array() : new TextEncoder().encode(JSON.stringify(a)) };
    },
    async put(r: any) { send("put", r.wrappedState); },
    async update(r: any) { send("update", r.data.updateData.delta); },
  };
  const net = new FreenetNetwork((id) => changed.push(id));
  net.connect = async () => api as any;
  return { net, log, asked, changed, opts: { set failPush(v: boolean) { failPush = v; } } };
}

const within = <T>(p: Promise<T>) => {
  let t: NodeJS.Timeout;
  return Promise.race([p, new Promise<never>((_, rej) => (t = setTimeout(() => rej(new Error("never settled")), 2000)))]).finally(() => clearTimeout(t));
};
const marked = (id: string) => (safeStorage.getItem(`radica_legacy_probed2:${CURRENT.log}`) ?? "").includes(id);
const tick = () => new Promise((r) => setTimeout(r, 10));

const A = "a".repeat(64);
const B = "b".repeat(64);
const C = "c".repeat(64);

test("(a) new key not found + old state: get resolves and the state is PUT", async () => {
  const { net, log } = node([entry("m1")]);
  const got = await within(net.get<any>("log:room/privroom_a"));
  assert.deepEqual(Object.keys(got.entries), [`${A}:m1`]);
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:m1`] }]);
});

test("(b) pushing a new message in that state resolves and keeps the old one", async () => {
  const { net, log } = node([entry("m1")]);
  await within(net.push("log:room/privroom_b", entry("m2")));
  assert.deepEqual(log.map((l) => l.keys[0]), [`${A}:m1`, `${A}:m2`]);
});

test("(c) failed push: shown, not marked, the next read retries", async () => {
  const id = "log:room/privroom_c";
  const n = node([entry("m1")], { failPush: true });
  assert.ok(await within(n.net.get(id)));
  assert.equal(marked(id), false);
  n.opts.failPush = false;
  await within(n.net.get(id));
  assert.equal(n.log.length, 1);
  assert.equal(marked(id), true);
});

test("(d) newer generation times out, older answers: pushed, not marked", async () => {
  const id = "log:room/privroom_d";
  const { net, log } = node(["timeout", entry("m1")]);
  await within(net.get(id));
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:m1`] }]);
  assert.equal(marked(id), false);
});

test("(e) two generations hold state: both pushed, oldest first", async () => {
  const { net, log } = node([entry("new"), entry("old")]);
  const got = await within(net.get<any>("log:room/privroom_e"));
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:old`] }, { op: "update", keys: [`${A}:new`] }]);
  assert.deepEqual(Object.keys(got.entries), [`${A}:new`]);
});

test("(f) every generation not found or empty: marked, not asked again", async () => {
  const id = "log:room/privroom_f";
  const { net, log, asked } = node(["empty"]);
  assert.equal(await within(net.get(id)), null);
  assert.equal(marked(id), true);
  await within(net.get(id));
  assert.equal(asked.length, gens.length + 2);
  assert.equal(log.length, 0);
});

test("(g) the old radica_legacy_probed mark does not stop a probe", async () => {
  const id = "log:room/privroom_g";
  safeStorage.setItem(`radica_legacy_probed:${CURRENT.log}`, JSON.stringify([id]));
  const { net, log } = node([entry("m1")]);
  await within(net.get(id));
  assert.equal(log.length, 1);
});

test("(h) background carry into a live contract updates it and announces it once", async () => {
  const id = "log:room/privroom_h";
  const { net, log, changed } = node(["timeout", entry("m1")], { current: entry("live") });
  await within(net.get(id));
  await tick();
  await within(net.get(id)); // incomplete probe: runs again, must not announce again
  await tick();
  assert.equal(log[0].op, "update");
  assert.deepEqual(changed, [id]);
});

test("(i) TASK-148: fromLegacy strips non-owner v1, non-participant DM entries, and skips empty log push", async () => {
  const dmId = `log:dm/${A}:${B}`;
  const mixed = {
    entries: {
      [`${A}:good`]: { author: A, id: "good", body: "hi", ts: 1, sig: "s", v: 2 },
      [`${A}:v1`]: { author: A, id: "v1", body: "old", ts: 1, sig: "s" },
      [`${C}:bad`]: { author: C, id: "bad", body: "spam", ts: 1, sig: "s", v: 2 },
    },
  };
  const { net, log } = node([mixed]);
  const got = await within(net.get<any>(dmId));
  assert.deepEqual(Object.keys(got.entries), [`${A}:good`]);
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:good`] }]);

  // All entries filtered -> no PUT
  const onlyV1 = { entries: { [`${A}:v1`]: { author: A, id: "v1", body: "old", ts: 1, sig: "s" } } };
  const n2 = node([onlyV1]);
  assert.equal(await within(n2.net.get("log:room/privroom_only_v1")), null);
  assert.equal(n2.log.length, 0);
});

test("push on a brand-new contract with no old data PUTs, then updates", async () => {
  const { net, log } = node([]);
  await within(net.push("log:room/privroom_new", entry("m1")));
  await within(net.push("log:room/privroom_new", entry("m2")));
  assert.deepEqual(log.map((l) => l.op), ["put", "update"]);
});

test("push on an existing contract updates", async () => {
  const { net, log } = node([], { current: entry("live") });
  await within(net.push("log:room/privroom_live", entry("m1")));
  assert.deepEqual(log, [{ op: "update", keys: [`${A}:m1`] }]);
});

test("push after the lookup timed out PUTs (the node merges)", async () => {
  const { net, log } = node([], { current: "timeout" });
  await within(net.push("log:room/privroom_slow", entry("m1")));
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:m1`] }]);
});

test("a presence log (TASK-172) is asked for under the current contract only, and leaves no mark", async () => {
  const id = `log:presence/${A}` as const;
  const { net, log, asked } = node(gens.map(() => entry("old")));
  await within(net.get(id)).catch(() => {}); // not there yet
  await within(net.push(id, entry("beat")));
  await tick();
  assert.equal(new Set(asked).size, 1);
  assert.ok(!gens.includes(asked[0]));
  assert.deepEqual(log, [{ op: "put", keys: [`${A}:beat`] }]);
  assert.ok(!marked(id));
});
