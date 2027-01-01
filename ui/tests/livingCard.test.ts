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

test("living card: what the card cache compares changes with the time left, a watering and the day spent", () => {
  const post = { id: "p", author: "a" };
  const sig = (l: Life, spent = false) => stripHtml(l, wateredByHtml(l, "me", (k) => k)) + waterButtonHtml(post, l, spent);
  const base = life(5 * H);
  const seen = [base, life(5 * H - 1), life(30 * H), { ...base, waterers: ["x"] }, { ...base, mine: true }, { ...base, state: "withered" as const, left: 0 }].map((l) => sig(l));
  assert.equal(new Set([...seen, sig(base, true)]).size, 7);
  assert.equal(sig(life(5 * H + 1)), sig(base), "and not with every millisecond");
});
