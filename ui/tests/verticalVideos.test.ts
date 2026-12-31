// TASK-173: which videos are vertical, told by their posters and remembered on the device.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createVerticalVideos } from "../src/verticalVideos.ts";

const memory = (init?: string) => {
  let v: string | null = init ?? null;
  return { getItem: () => v, setItem: (_k: string, n: string) => void (v = n) };
};

test("a tall poster marks its video once; wide and square ones do not", () => {
  const vv = createVerticalVideos(memory());
  assert.equal(vv.measured("tall", 288, 512), true);
  assert.equal(vv.measured("tall", 288, 512), false, "already known: no redraw");
  assert.equal(vv.measured("wide", 910, 512), false);
  assert.equal(vv.measured("square", 512, 512), false);
  assert.deepEqual([...vv.uris], ["tall"]);
});

test("remembered across sessions; damaged or full storage does not break it", () => {
  const store = memory();
  createVerticalVideos(store).measured("tall", 1, 2);
  assert.ok(createVerticalVideos(store).uris.has("tall"));
  for (const bad of ["{", "null", '{"a":1}', "[1,null]"]) assert.equal(createVerticalVideos(memory(bad)).uris.size, 0, bad);
  const full = createVerticalVideos({ getItem: () => null, setItem: () => { throw new Error("quota"); } });
  assert.equal(full.measured("tall", 1, 2), true);
  assert.ok(full.uris.has("tall"));
});

test("keeps the newest 1000", () => {
  const vv = createVerticalVideos(memory());
  for (let i = 0; i <= 1000; i++) vv.measured(`v${i}`, 1, 2);
  assert.equal(vv.uris.size, 1000);
  assert.ok(!vv.uris.has("v0") && vv.uris.has("v1000"));
});
