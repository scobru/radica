// Run with: npm test
// TASK-178: `waterPost` reads the author's log before it signs, or a second device would replace today's watering (one
// slot per day). The real `FreenetClient` without network (loader hooks as in calls.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { utcDay, type Watering } from "../src/logfold.ts";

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
delete (globalThis as { BroadcastChannel?: unknown }).BroadcastChannel; // the client singleton would keep the test process open
const { FreenetClient } = await import("../src/freenet.ts");


const ME = "a".repeat(64);
const ANN = "b".repeat(64);

function client(onNetwork: Watering[]) {
  const c = Object.create(FreenetClient.prototype) as Record<string, any>;
  const held: Watering[] = [];
  const sent: any[] = [];
  let loaded = false;
  Object.defineProperties(c, { me: { value: ME }, isConnected: { value: true } });
  Object.assign(c, {
    hasLoadedLog: () => loaded,
    refreshLog: async () => { loaded = true; held.push(...onNetwork); },
    reactionWaterings: () => [[ANN, held]],
    logAppend: async (name: string, body: any) => { sent.push([name, body]); held.push({ by: ME, postId: body.postId, ts: Date.now() }); },
    notifyListeners: () => {},
  });
  return { c, sent };
}

test("waterPost: today's watering from another device is read first, and refuses a second one", async () => {
  const { c, sent } = client([{ by: ME, postId: "one", ts: Date.now() }]);
  assert.equal(await c.waterPost(ANN, "two"), false);
  assert.deepEqual(sent, []);
});

test("waterPost: one a day, never my own post, one at a time", async () => {
  const { c, sent } = client([{ by: ME, postId: "old", ts: Date.now() - 86_400_000 }]);
  assert.equal(await c.waterPost(ME, "mine"), false);
  assert.deepEqual(await Promise.all([c.waterPost(ANN, "one"), c.waterPost(ANN, "one")]), [true, false]);
  assert.equal(await c.waterPost(ANN, "two"), false);
  assert.deepEqual(sent, [[`reactions/${ANN}`, { type: "post_water", postId: "one", day: utcDay(Date.now()) }]]);
});
