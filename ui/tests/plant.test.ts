import test from "node:test";
import assert from "node:assert/strict";
import { lifeOf, linfaPanel, plantSvg } from "../src/plant.ts";
import { STAGES, seasonOf } from "../src/linfa.ts";

const A = "ab".repeat(32);
const B = "7f".repeat(32);
const count = (svg: string, cls: string) => svg.match(new RegExp(`class="${cls}[ "]`, "g"))?.length ?? 0;

test("a plant's life rises with its Linfa, from seed to full grown", () => {
  assert.equal(lifeOf(0), 0);
  assert.equal(lifeOf(-5), 0);
  let last = -1;
  for (let t = 0; t <= 800; t += 0.5) {
    const l = lifeOf(t);
    assert.ok(l >= last && l <= 1, `life at ${t}`);
    last = l;
  }
  assert.equal(lifeOf(5000), 1);
  for (let i = 1; i <= 5; i++) assert.ok(lifeOf(STAGES[i].at) > lifeOf(STAGES[i].at - 0.5)); // each age shows
});

test("the same persona always has the same plant, and another persona another", () => {
  assert.equal(plantSvg(A, 120, 10), plantSvg(A, 120, 10));
  assert.notEqual(plantSvg(A, 120), plantSvg(B, 120));
});

test("no Linfa is a seed in the soil: no stem, no leaf, no root", () => {
  const svg = plantSvg(A, 0);
  assert.match(svg, /linfa-seed/);
  assert.deepEqual([count(svg, "linfa-branch"), count(svg, "linfa-leaf"), count(svg, "linfa-root")], [0, 0, 0]);
  assert.doesNotMatch(plantSvg(A, 1), /linfa-seed/);
});

test("it grows: the first point is a sprout with leaves, a tree has a crown, an elder tree flowers", () => {
  const sprout = plantSvg(A, 1);
  assert.equal(count(sprout, "linfa-branch"), 1);
  assert.ok(count(sprout, "linfa-leaf") >= 2);
  const wood = [1, 12, 40, 120, 300].map((t) => count(plantSvg(A, t), "linfa-branch"));
  assert.deepEqual(wood, [...wood].sort((x, y) => x - y));
  assert.ok(count(plantSvg(A, 300), "linfa-leaf") > 4 * count(plantSvg(A, 40), "linfa-leaf"));
  assert.equal(count(plantSvg(A, 250), "linfa-bloom"), 0);
  assert.ok(count(plantSvg(A, 700), "linfa-bloom") > 0);
});

test("the later ages bring younger trees around it, and its own shape does not change", () => {
  const around = [300, 999, 1000, 2000, 4000, 1e6].map((t) => plantSvg(A, t).match(/linfa-companion/g)?.length ?? 0);
  assert.deepEqual(around, [0, 0, 1, 3, 6, 6]);
  const crown = (svg: string) => svg.slice(svg.lastIndexOf('<g class="linfa-crown">'));
  assert.equal(crown(plantSvg(A, 4000)), crown(plantSvg(A, 700)));
});

test("the panel past the last age: rings, and the way to the next", () => {
  const panel = (total: number) => linfaPanel(A, { total, week: 0, given: total, received: 0, posting: 0, lastActiveTs: Date.now(), season: seasonOf(Date.now()) }, true);
  assert.match(panel(462.9), /537\.1 more to millennial tree/);
  assert.match(panel(4250), /750 more to the next ring/);
  assert.doesNotMatch(panel(4250), /badge rings/);
  assert.match(panel(5000), /🪵 1 ring</);
  assert.match(panel(6100), /🪵 2 rings</);
});

test("only what grew this week is drawn fresh", () => {
  assert.doesNotMatch(plantSvg(A, 120, 0), / fresh"/);
  const svg = plantSvg(A, 120, 30);
  const fresh = svg.match(/linfa-leaf t\d fresh"/g)?.length ?? 0;
  assert.ok(fresh > 0 && fresh < count(svg, "linfa-leaf"));
});

test("every number in the picture is a number, at every Linfa", () => {
  for (const seed of [A, B, "", "x"])
    for (const t of [0, 0.3, 1, 5, 12, 39.9, 40, 119, 300, 699, 700, 1000, 2000, 4000, 1e6]) {
      const svg = plantSvg(seed, t, t / 3);
      assert.doesNotMatch(svg, /NaN|Infinity|undefined/, `${seed.slice(0, 4)} at ${t}`);
      const [, , w, h] = /viewBox="([^"]+)"/.exec(svg)![1].split(" ").map(Number);
      assert.ok(w >= 54 && w === h && w < 400, `frame ${w} at ${t}`);
    }
});

test("seasons: autumn changes tones and sheds leaves, dormancy preserves wood while resting", () => {
  const springSvg = plantSvg(A, 700, 0, { season: "spring", daysInactive: 2, vitality: 1, label: "Active" });
  assert.match(springSvg, /season-spring/);
  assert.ok(count(springSvg, "linfa-bloom") > 0);

  const autumnSvg = plantSvg(A, 700, 0, { season: "autumn", daysInactive: 15, vitality: 0.6, label: "Autumn" });
  assert.match(autumnSvg, /season-autumn/);
  assert.match(autumnSvg, /linfa-leaf t\d autumn/);
  assert.equal(count(autumnSvg, "linfa-bloom"), 0);

  const dormantSvg = plantSvg(A, 700, 0, { season: "dormant", daysInactive: 50, vitality: 0.15, label: "Dormant" });
  assert.match(dormantSvg, /season-dormant/);
  assert.match(dormantSvg, /linfa-leaf fallen/);
  assert.equal(count(dormantSvg, "linfa-branch"), count(springSvg, "linfa-branch"));
  assert.equal(count(dormantSvg, "linfa-root"), count(springSvg, "linfa-root"));
});
