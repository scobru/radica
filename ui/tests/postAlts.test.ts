// Run with: npm test
// TASK-181: what the real `FreenetClient` writes for the picture descriptions of my post (loader hooks as in updateProfile.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as ed from "@noble/ed25519";
import { sha512 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "../src/crypto.ts";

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

ed.etc.sha512Sync = (...m) => sha512(ed.etc.concatBytes(...m));
const secretKey = new Uint8Array(32).fill(9);
const pk = bytesToHex(ed.getPublicKey(secretKey));
const sign = async (m: string) => bytesToHex(await ed.signAsync(new TextEncoder().encode(m), secretKey));

test("setPostAlts: within the limits, one entry per post, nothing written for no change", async () => {
  const c = new FreenetClient() as any;
  c.me = pk;
  c.identity = { pubkey: pk, secretKey, encPub: pk, sign };
  const log = (): { id: string; sig: string }[] => c.logs.entries("post-edits");

  await c.setPostAlts("p1", ["", "  "]);
  assert.equal(log().length, 0);
  assert.equal(c.postAlts(pk, "p1"), c.postAlts("somebody", "else")); // the same empty list: a card is not redrawn for it

  await c.setPostAlts("p1", [" a cat ", "", "x".repeat(600), "", " "]);
  assert.deepEqual(c.postAlts(pk, "p1"), ["a cat", "", "x".repeat(500)]);
  const [first] = log();
  await c.setPostAlts("p1", ["a cat", "", "x".repeat(600)]);
  assert.deepEqual(log(), [first]);

  await c.setPostAlts("p1", Array.from({ length: 12 }, (_, i) => `picture ${i}`));
  assert.equal(c.postAlts(pk, "p1").length, 10);
  assert.deepEqual(log().map((e) => e.id), [first.id]);

  await c.setPostAlts("p2", ["a dog"]);
  await c.setPostAlts("p1", []);
  assert.deepEqual([c.postAlts(pk, "p1"), c.postAlts(pk, "p2"), log().length], [[], ["a dog"], 2]);
  c.logs.dispose();
});
