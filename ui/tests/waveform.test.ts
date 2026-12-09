import test from "node:test";
import assert from "node:assert/strict";
import { isPeaks, wavePath, pseudoPeaks, fractionAt } from "../src/waveform.ts";

test("waveform: isPeaks accepts only a base64url string of 8..400 chars", () => {
  assert.equal(isPeaks("AAAAAAAA"), true);
  assert.equal(isPeaks("A".repeat(400)), true);
  assert.equal(isPeaks("A".repeat(401)), false);
  assert.equal(isPeaks("A".repeat(7)), false);
  assert.equal(isPeaks("AAAAAAA+"), false);
  assert.equal(isPeaks('AAAAAAA"><'), false);
  for (const v of [null, undefined, 12345678, ["AAAAAAAA"], {}]) assert.equal(isPeaks(v), false);
});

test("waveform: wavePath draws one bar per char, taller for higher levels, at least 1 high", () => {
  const p = wavePath("A_AAAAAA"); // level 0, level 63, then zeros
  assert.equal((p.match(/M/g) ?? []).length, 8);
  assert.match(p, /^M0\.5 31\.5v1M1\.5 2v60/);
  assert.match(p, /^[Mv\d. -]+$/); // numbers only: nothing from the input can reach the SVG attribute
});

test("waveform: pseudoPeaks is deterministic, valid peaks, one char per bar", () => {
  const a = pseudoPeaks("rel:0:One");
  assert.equal(a, pseudoPeaks("rel:0:One"));
  assert.notEqual(a, pseudoPeaks("rel:1:Two"));
  assert.equal(a.length, 24);
  assert.equal(isPeaks(a), true);
  assert.equal(pseudoPeaks("x", 3).length, 8); // never below the minimum isPeaks accepts
  assert.equal(isPeaks(pseudoPeaks("x", 3)), true);
});

test("waveform: fractionAt clamps to 0..1 and survives an unknown width", () => {
  assert.equal(fractionAt(150, 100, 200), 0.25);
  assert.equal(fractionAt(50, 100, 200), 0);
  assert.equal(fractionAt(900, 100, 200), 1);
  assert.equal(fractionAt(150, 100, 0), 0);
  assert.equal(fractionAt(150, 100, -5), 0);
  assert.equal(fractionAt(150, 100, NaN), 0);
  assert.equal(fractionAt(NaN, 100, 200), 0);
  assert.equal(fractionAt(Infinity, 100, 200), 0);
});
