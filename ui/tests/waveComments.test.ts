import test from "node:test";
import assert from "node:assert/strict";
import { formatAt, parseAt, clampAt, layoutAvatars, MAX_AT_MS } from "../src/waveComments.ts";

test("waveComments: parseAt reads m:ss and plain seconds, rejects the rest", () => {
  assert.equal(parseAt("1:23"), 83_000);
  assert.equal(parseAt("83"), 83_000);
  assert.equal(parseAt(" 0:05 "), 5_000);
  assert.equal(parseAt("0"), 0);
  for (const bad of ["", "  ", "1:75", "-3", "1.5", "a", "1:2:3", "1:", ":30", "9999999"]) assert.equal(parseAt(bad), null, bad);
});

test("waveComments: formatAt and parseAt round trip", () => {
  for (const ms of [0, 5_000, 83_000, 600_000, 3_599_000]) assert.equal(parseAt(formatAt(ms)), ms, String(ms));
  assert.equal(formatAt(83_000), "1:23");
});

test("waveComments: clampAt gives whole ms inside the track", () => {
  assert.equal(clampAt(1234.6, 10_000), 1235);
  assert.equal(clampAt(-5, 10_000), 0);
  assert.equal(clampAt(99_999, 10_000), 10_000);
  assert.equal(clampAt(NaN, 10_000), 0);
  assert.equal(clampAt(Infinity, 10_000), 0);
  assert.equal(clampAt(MAX_AT_MS * 2, 0), MAX_AT_MS); // unknown duration
  assert.equal(clampAt(MAX_AT_MS * 2, MAX_AT_MS * 3), MAX_AT_MS); // never past the fold limit
});

test("waveComments: layoutAvatars places, clamps to the edges and clusters close avatars", () => {
  const dur = 100_000, w = 1000, size = 22;
  const out = layoutAvatars([{ id: "mid", at: 50_000 }], dur, w, size);
  assert.deepEqual(out, [{ leftPct: 50, ids: ["mid"] }]);
  const edge = layoutAvatars([{ id: "a", at: 0 }, { id: "z", at: dur }], dur, w, size);
  assert.equal(edge[0].leftPct, (11 / w) * 100);
  assert.equal(edge[1].leftPct, ((w - 11) / w) * 100);
  // same second: one cluster, ids keep the input order
  const same = layoutAvatars([{ id: "b", at: 5_000 }, { id: "a", at: 5_000 }], dur, w, size);
  assert.deepEqual(same.map((c) => c.ids), [["b", "a"]]);
  // input order does not matter, output is sorted by position
  const sorted = layoutAvatars([{ id: "late", at: 80_000 }, { id: "early", at: 10_000 }], dur, w, size);
  assert.deepEqual(sorted.map((c) => c.ids), [["early"], ["late"]]);
});

test("waveComments: clusters never overlap beyond tolerance and nothing is lost", () => {
  const dur = 200_000, w = 800, size = 22;
  const items = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, at: (i * 3_333) % dur }));
  const out = layoutAvatars(items, dur, w, size);
  assert.equal(out.flatMap((c) => c.ids).length, items.length);
  assert.deepEqual(out.flatMap((c) => c.ids).sort(), items.map((i) => i.id).sort());
  for (let i = 1; i < out.length; i++) {
    const gap = ((out[i].leftPct - out[i - 1].leftPct) / 100) * w;
    assert.ok(gap >= 0.8 * size - 1e-9, `gap ${gap}`);
  }
});

test("waveComments: layoutAvatars waits for a known duration, width and size", () => {
  const items = [{ id: "a", at: 1000 }];
  assert.deepEqual(layoutAvatars(items, 0, 800, 22), []);
  assert.deepEqual(layoutAvatars(items, 10_000, 0, 22), []);
  assert.deepEqual(layoutAvatars(items, 10_000, 800, 0), []);
  assert.deepEqual(layoutAvatars(items, NaN, 800, 22), []);
  assert.deepEqual(layoutAvatars([], 10_000, 800, 22), []);
});
