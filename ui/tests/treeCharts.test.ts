process.env.TZ = "Europe/Rome"; // clocks change on 2026-03-29 (23-hour day) and 2026-10-25 (25-hour day)
import test from "node:test";
import assert from "node:assert/strict";
import { buildGrowthSeries, chartPoint, dayAtX, GROWTH_KEYS, readGrowth, renderTreeChartsHtml, yTicks } from "../src/treeCharts.ts";
import type { TreePeerInput } from "../src/treeGraph.ts";
import type { Post } from "../src/types.ts";

const ALICE = "aa".repeat(32);
const BOB = "bb".repeat(32);
const HIDDEN = "cc".repeat(32);
const at = (month: number, day: number, hour = 12, year = 2026) => new Date(year, month - 1, day, hour).getTime();
const NOW = at(12, 31);

const peer = (pubkey: string, joinedAt: number): TreePeerInput => ({
  pubkey, joinedAt, name: "<b>name</b>", trustTier: 1, postCount: 0, commentCount: 0, linfaTotal: 0, fresh: false,
});
const post = (id: string, timestamp: number, replies: [author: string, timestamp: number, text?: string][] = []): Post => ({
  id, author: ALICE, category: "thought", caption: "<i>caption</i>", timestamp, sig: "", likes: {},
  comments: Object.fromEntries(replies.map(([author, ts, text = "hi"], i) => [`${author}:${i}`, { id: String(i), author, text, timestamp: ts, sig: "" }])),
});
const dates = (days: number[]) => days.map((d) => new Date(d).toLocaleString("sv-SE"));
const count = (html: string, part: string) => html.split(part).length - 1;

test("one record: from 0 on the day before to 1 today", () => {
  const s = buildGrowthSeries([post("p", at(12, 31, 0))], [peer(ALICE, at(12, 31, 0))], NOW);
  assert.deepEqual(dates(s.days), ["2026-12-30 00:00:00", "2026-12-31 00:00:00"]);
  assert.deepEqual(s.totals, { people: [0, 1], posts: [0, 1], replies: [0, 0] });
  assert.equal(s.undatedPeople, 0);
});

test("days are local midnights and records keep their day across both clock changes", () => {
  for (const [month, day] of [[3, 29], [10, 25]]) {
    const posts = [post("a", at(month, day - 1, 23)), post("b", at(month, day, 0)), post("c", at(month, day, 23)), post("d", at(month, day + 1, 0)), post("e", at(month, day + 2, 23))];
    const s = buildGrowthSeries(posts, [], at(month, day + 2, 23));
    assert.deepEqual(dates(s.days).map((d) => d.slice(5)), [-2, -1, 0, 1, 2].map((n) => `${String(month).padStart(2, "0")}-${day + n} 00:00:00`));
    assert.deepEqual(s.totals.posts, [0, 1, 3, 4, 5]);
  }
});

test("a zone whose clocks change at midnight, so that one day has no 00:00", (c) => {
  process.env.TZ = "America/Santiago";
  c.after(() => (process.env.TZ = "Europe/Rome"));
  const s = buildGrowthSeries([post("a", at(9, 5)), post("b", at(9, 6)), post("c", at(9, 7))], [], at(9, 8));
  assert.deepEqual(dates(s.days), ["2026-09-04 00:00:00", "2026-09-05 00:00:00", "2026-09-06 01:00:00", "2026-09-07 00:00:00", "2026-09-08 00:00:00"]);
  assert.deepEqual(s.totals.posts, [0, 1, 2, 3, 3]);
});

test("records in the future, without a date or from before 2026 are left out", () => {
  const first = Date.UTC(2026, 0, 1);
  const bad = [NOW + 1, 0, NaN, Infinity, -1, at(6, 1, 12, 1999), first - 1];
  const s = buildGrowthSeries(
    [...bad.map((ts, i) => post(`bad${i}`, ts)), post("ok", NOW, [...bad.map((ts): [string, number] => [ALICE, ts]), [ALICE, NOW]])],
    [...bad.map((ts, i) => peer(String(i), ts)), peer(ALICE, NOW)],
    NOW,
  );
  assert.equal(s.days.length, 2);
  assert.deepEqual(GROWTH_KEYS.map((k) => s.totals[k].at(-1)), [1, 1, 1]);
  assert.equal(s.undatedPeople, bad.length);
  assert.equal(buildGrowthSeries([post("p", first)], [], NOW).totals.posts.at(-1), 1, "2026-01-01 itself counts");
});

test("deleted replies, replies by hidden authors and FreeTunes stand-ins are not counted", () => {
  // the deps leave a hidden author out of the peers, but not out of other people's comments
  const s = buildGrowthSeries(
    [post("p", at(12, 1), [[BOB, at(12, 2)], [BOB, at(12, 3), ""], [HIDDEN, at(12, 4)]]), post("ft:song", at(11, 1), [[BOB, at(11, 2)]])],
    [peer(ALICE, at(12, 1)), peer(BOB, at(12, 2))],
    NOW,
  );
  assert.equal(dates(s.days)[0], "2026-11-30 00:00:00", "the stand-in does not stretch the axis");
  assert.deepEqual(GROWTH_KEYS.map((k) => s.totals[k].at(-1)), [2, 1, 1]);
});

test("a reply to an undated post still counts, on its own day", () => {
  const s = buildGrowthSeries([post("p", 0, [[ALICE, at(12, 30)]])], [peer(ALICE, at(12, 30))], NOW);
  assert.deepEqual(s.totals, { people: [0, 1, 1], posts: [0, 0, 0], replies: [0, 1, 1] });
});

test("nothing dated: no days, and the empty state says so", () => {
  const s = buildGrowthSeries([post("ft:x", NOW)], [peer(ALICE, 0), peer(BOB, 0)], NOW);
  assert.deepEqual(s, { days: [], totals: { people: [], posts: [], replies: [] }, undatedPeople: 2 });
  const html = renderTreeChartsHtml(s, 360);
  assert.match(html, /^<p class="tree-charts-empty">Nothing with a date yet\..* 2 known people have no dated activity and are not counted\.<\/p>$/);
  assert.doesNotMatch(renderTreeChartsHtml(buildGrowthSeries([], [], NOW), 360), /known|<svg/);
});

test("y ticks: whole numbers from 0, evenly spaced, at most 5, the last at or over the maximum", () => {
  assert.deepEqual(yTicks(0), [0, 1]);
  assert.deepEqual(yTicks(1), [0, 1]);
  assert.deepEqual(yTicks(7), [0, 2, 4, 6, 8]);
  assert.deepEqual(yTicks(1234), [0, 500, 1000, 1500]);
  for (let max = 0; max <= 5000; max++) {
    const ticks = yTicks(max);
    assert.ok(ticks[0] === 0 && ticks.at(-1)! >= max && ticks.length >= 2 && ticks.length <= 5, String(max));
    assert.ok(ticks.every((v, i) => Number.isInteger(v) && v === i * ticks[1]), String(max));
  }
});

test("chartPoint: the corners, and a straight line between two days", () => {
  const s = buildGrowthSeries([post("a", at(12, 30)), post("b", NOW), post("c", NOW), post("d", NOW)], [], NOW); // 0, 1, 4
  assert.deepEqual(chartPoint(s, "posts", 0, 358), { x: 48, y: 138 });
  assert.deepEqual(chartPoint(s, "posts", 2, 358), { x: 348, y: 10 });
  assert.deepEqual(chartPoint(s, "posts", 1.5, 358), { x: 273, y: 58 }); // 2.5 of 4
  assert.equal(chartPoint(s, "replies", 2, 358).y, 138, "an empty series stays on 0");
});

test("dayAtX: gives back the day of chartPoint, the nearest one, and never leaves the chart", () => {
  const s = buildGrowthSeries([post("a", at(12, 2))], [], NOW);
  const last = s.days.length - 1;
  for (let day = 0; day <= last; day++) assert.equal(dayAtX(s, chartPoint(s, "posts", day, 360).x, 360), day);
  assert.equal(dayAtX(s, chartPoint(s, "posts", 3.4, 360).x, 360), 3);
  assert.equal(dayAtX(s, chartPoint(s, "posts", 3.6, 360).x, 360), 4);
  assert.equal(dayAtX(s, -50, 360), 0);
  assert.equal(dayAtX(s, 9999, 360), last);
});

test("readGrowth: totals and what that day added, the first day included", () => {
  const s = buildGrowthSeries([post("a", at(12, 30)), ...Array.from({ length: 1234 }, (_, i) => post(`b${i}`, NOW))], [peer(ALICE, at(12, 30))], NOW);
  const today = readGrowth(s, 2);
  assert.deepEqual(today.figures.posts, { total: "1,235", added: "+1,234 that day" });
  assert.deepEqual(today.figures.people, { total: "1", added: "+0 that day" });
  assert.match(today.date, /2026/);
  assert.equal(today.valueText, `${today.date} · People: 1 · Posts: 1,235 · Replies: 0`);
  assert.deepEqual(readGrowth(s, 0).figures.posts, { total: "0", added: "+0 that day" });
});

test("the HTML has three charts, one clip id each, a note, and no user text", () => {
  const s = buildGrowthSeries([post("p", NOW, [[ALICE, NOW]])], [peer(ALICE, NOW), peer(BOB, 0)], NOW);
  const html = renderTreeChartsHtml(s, 360);
  assert.deepEqual([...html.matchAll(/data-chart="(\w+)"/g)].map((m) => m[1]), ["people", "posts", "replies"]);
  for (const key of GROWTH_KEYS) {
    assert.equal(count(html, `id="tree-chart-clip-${key}"`), 1);
    assert.equal(count(html, `url(#tree-chart-clip-${key})`), 1);
  }
  assert.equal(count(html, 'width="360" height="160" viewBox="0 0 360 160" aria-hidden="true"'), 3);
  assert.match(html, /<p class="tree-charts-note">Rebuilt from the dates .* 1 known person has no dated activity and is not counted\.<\/p>$/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined|caption|<b>|name/);
});

test("x labels: first, middle and last day; with years there is no middle one below 400px", () => {
  const labels = (s: ReturnType<typeof buildGrowthSeries>, width: number) =>
    [...renderTreeChartsHtml(s, width).split("</section>")[0].matchAll(/text-anchor="(start|middle|end)">([^<]*[a-z][^<]*)</gi)].map((m) => [m[1], /20\d\d/.test(m[2])]);
  const oneYear = buildGrowthSeries([post("a", at(12, 2))], [], NOW);
  const twoYears = buildGrowthSeries([post("a", at(12, 2))], [], at(1, 20, 12, 2027));
  const withYear = [["start", true], ["middle", true], ["end", true]];
  assert.deepEqual(labels(oneYear, 320), [["start", false], ["middle", false], ["end", false]]);
  assert.deepEqual(labels(twoYears, 400), withYear);
  assert.deepEqual(labels(twoYears, 399), [withYear[0], withYear[2]]);
  assert.equal(labels(buildGrowthSeries([post("a", NOW)], [], NOW), 800).length, 2, "two days, two labels");
});
