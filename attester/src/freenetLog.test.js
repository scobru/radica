// Publishing an image (TASK-168): the contract `putMedia` writes is the one `getMedia` reads. No Freenet node.
import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { blake3 } from "@noble/hashes/blake3.js";
import { openLogs } from "./freenetLog.js";
import { bytesToHex } from "./core.js";

const wasm = (name) => fileURLToPath(new URL(`../../ui/src/wasm/${name}.wasm`, import.meta.url));
const open = (mediaWasm) => openLogs({ nodeWs: "ws://x", app: "/a/", logWasm: wasm("log"), feedWasm: wasm("contract"), mediaWasm, timeoutMs: 50, log: () => {} });

test("putMedia publishes the bytes under their hash, where getMedia looks", async () => {
  const bytes = Uint8Array.from([1, 2, 3, 250]);
  const logs = await open(wasm("media"));
  let put, get;
  const hash = await logs.putMedia({ put: async (r) => { put = r; } }, bytes);
  assert.equal(hash, bytesToHex(blake3(bytes)));
  assert.deepEqual(await logs.getMedia({ get: async (r) => { get = r; return { state: bytes }; } }, hash), bytes);
  assert.deepEqual(put.container.contract.key, get.key);
  assert.deepEqual([put.container.contract.parameters, put.wrappedState].map((x) => [...x]), [[...blake3(bytes)], [...bytes]]);
});

test("putMedia throws without media.wasm, on a node error and on no answer", async () => {
  await assert.rejects((await open(undefined)).putMedia({}, new Uint8Array(1)), /no media\.wasm/);
  await assert.rejects((await open("/nowhere/media.wasm")).putMedia({}, new Uint8Array(1)), /no media\.wasm/);
  const logs = await open(wasm("media"));
  await assert.rejects(logs.putMedia({ put: async () => { throw new Error("refused"); } }, new Uint8Array(1)), /refused/);
  await assert.rejects(logs.putMedia({ put: () => new Promise(() => {}) }, new Uint8Array(1)), /timeout/);
});
