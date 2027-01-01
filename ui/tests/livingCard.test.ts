import { test } from "node:test";
import assert from "node:assert/strict";
import { lifeText, stripHtml, waterButtonHtml, wateredByHtml } from "../src/livingCard.ts";
import type { Life } from "../src/livingPosts.ts";

const H = 3_600_000, D = 24 * H;
const life = (left: number, more: Partial<Life> = {}): Life => ({ state: "alive", end: 0, left, waterers: [], wateredAt: null, mine: false, ...more });

test("living card: the time left in words, and as many leaves as days", () => {
  const said = (left: number) => lifeText(life(left));
  assert.equal(said(7 * D), "Lives 7 more days");
  assert.equal(said(2 * D), "Lives 2 more days");
  assert.equal(said(2 * D - 1), "Lives 1 more day and 23 hours");
  assert.equal(said(D), "Lives 1 more day");
  assert.equal(said(D - 1), "Withers in 23 hours");
  assert.equal(said(H), "Withers in 1 hour");
  assert.equal(said(H - 1), "Withers in less than an hour");
  assert.equal(stripHtml(life(33 * H)).split('"lv-leaf off"').length - 1, 5);
  assert.match(stripHtml(life(9 * H)), /lv-strip dry.*lv-leaf dry/);
  assert.equal(stripHtml(life(0, { state: "withered" })).split('"lv-leaf off"').length - 1, 7);
});

test("living card: water button states, and names escaped", () => {
  const post = { id: "p", author: "a" };
  assert.match(waterButtonHtml(post, life(D), false), />Water</);
  assert.match(waterButtonHtml(post, life(D), true), /aria-disabled="true".*>Tomorrow</);
  assert.match(waterButtonHtml(post, life(D, { mine: true }), true), /aria-disabled="true".*>Watered</);
  assert.equal(waterButtonHtml(post, life(0, { state: "checking" }), false), "");
  const by = wateredByHtml(life(D, { waterers: ["x", "me", "y", "z"] }), "me", () => "<b>");
  assert.ok(by.startsWith("Watered by you, ") && by.endsWith(" and 1 more") && !by.includes("<b>"));
});
