process.env.TZ = "Europe/Rome"; // clocks change on 2026-03-29 (23-hour day) and 2026-10-25 (25-hour day)
import test from "node:test";
import assert from "node:assert/strict";
import { buildGrowthSeries, chartPoint, dayAtX, GROWTH_KEYS, readGrowth, renderTreeChartsHtml, yTicks, type GrowthMode } from "../src/treeCharts.ts";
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
  assert.deepEqual(s.values, { people: [0, 1], posts: [0, 1], replies: [0, 0] });
  assert.equal(s.undatedPeople, 0);
});

test("days are local midnights and records keep their day across both clock changes", () => {
  for (const [month, day] of [[3, 29], [10, 25]]) {
    const posts = [post("a", at(month, day - 1, 23)), post("b", at(month, day, 0)), post("c", at(month, day, 23)), post("d", at(month, day + 1, 0)), post("e", at(month, day + 2, 23))];
    const s = buildGrowthSeries(posts, [], at(month, day + 2, 23));
    assert.deepEqual(dates(s.days).map((d) => d.slice(5)), [-2, -1, 0, 1, 2].map((n) => `${String(month).padStart(2, "0")}-${day + n} 00:00:00`));
    assert.deepEqual(s.values.posts, [0, 1, 3, 4, 5]);
  }
});

test("a zone whose clocks change at midnight, so that one day has no 00:00", (c) => {
  process.env.TZ = "America/Santiago";
  c.after(() => (process.env.TZ = "Europe/Rome"));
  const s = buildGrowthSeries([post("a", at(9, 5)), post("b", at(9, 6)), post("c", at(9, 7))], [], at(9, 8));
  assert.deepEqual(dates(s.days), ["2026-09-04 00:00:00", "2026-09-05 00:00:00", "2026-09-06 01:00:00", "2026-09-07 00:00:00", "2026-09-08 00:00:00"]);
  assert.deepEqual(s.values.posts, [0, 1, 2, 3, 3]);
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
  assert.deepEqual(GROWTH_KEYS.map((k) => s.values[k].at(-1)), [1, 1, 1]);
  assert.equal(s.undatedPeople, bad.length);
  assert.equal(buildGrowthSeries([post("p", first)], [], NOW).values.posts.at(-1), 1, "2026-01-01 itself counts");
});

test("deleted replies, replies by hidden authors and FreeTunes stand-ins are not counted", () => {
  // the deps leave a hidden author out of the peers, but not out of other people's comments
  const s = buildGrowthSeries(
    [post("p", at(12, 1), [[BOB, at(12, 2)], [BOB, at(12, 3), ""], [HIDDEN, at(12, 4)]]), post("ft:song", at(11, 1), [[BOB, at(11, 2)]])],
    [peer(ALICE, at(12, 1)), peer(BOB, at(12, 2))],
    NOW,
  );
  assert.equal(dates(s.days)[0], "2026-11-30 00:00:00", "the stand-in does not stretch the axis");
  assert.deepEqual(GROWTH_KEYS.map((k) => s.values[k].at(-1)), [2, 1, 1]);
});

test("a reply to an undated post still counts, on its own day", () => {
  const s = buildGrowthSeries([post("p", 0, [[ALICE, at(12, 30)]])], [peer(ALICE, at(12, 30))], NOW);
  assert.deepEqual(s.values, { people: [0, 1, 1], posts: [0, 0, 0], replies: [0, 1, 1] });
});

test("nothing dated: no days, and the empty state says so", () => {
  const s = buildGrowthSeries([post("ft:x", NOW)], [peer(ALICE, 0), peer(BOB, 0)], NOW);
  assert.deepEqual(s, { mode: "totals", days: [], values: { people: [], posts: [], replies: [] }, max: { people: 0, posts: 0, replies: 0 }, undatedPeople: 2 });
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

const MODES: GrowthMode[] = ["totals", "day", "week"];

test("per day and per week: one person is counted once however much they write", () => {
  const posts = [post("a", at(12, 29), [[ALICE, at(12, 29)], [BOB, at(12, 29)], [BOB, at(12, 30)]]), post("b", at(12, 29, 23)), post("c", at(12, 30))];
  const series = (mode: GrowthMode) => buildGrowthSeries(posts, [peer(ALICE, at(12, 29)), peer(BOB, at(12, 29)), peer(HIDDEN, 0)], NOW, mode);
  assert.deepEqual(series("day").values, { people: [0, 2, 2, 0], posts: [0, 2, 1, 0], replies: [0, 2, 1, 0] });
  assert.deepEqual(series("week").values, { people: [0, 2, 2, 2], posts: [0, 2, 3, 3], replies: [0, 2, 3, 3] });
  assert.deepEqual(buildGrowthSeries(posts, [], NOW), buildGrowthSeries(posts, [], NOW, "totals"), "totals is the default");
  for (const mode of MODES) {
    assert.deepEqual(series(mode).days, series("totals").days, mode);
    assert.equal(series(mode).undatedPeople, 1, mode);
  }
});

test("what is left out of the totals makes nobody active", () => {
  // the undated post's own reply still counts; BOB wrote only a deleted reply and a FreeTunes stand-in's
  const posts = [post("p", 0, [[ALICE, NOW], [BOB, NOW, ""], [HIDDEN, NOW]]), post("ft:x", NOW, [[BOB, NOW]]), post("future", NOW + 1)];
  for (const mode of MODES) {
    const s = buildGrowthSeries(posts, [peer(ALICE, NOW), peer(BOB, 0)], NOW, mode);
    assert.deepEqual(s.values, { people: [0, 1], posts: [0, 0], replies: [0, 1] }, mode);
  }
});

test("a record leaves the week on the 8th day, across a clock change and a new year too", () => {
  for (const [month, day, year] of [[12, 10, 2026], [3, 26, 2026], [10, 22, 2026], [12, 28, 2026]]) {
    const s = buildGrowthSeries([post("a", at(month, day, 23, year))], [], at(month, day + 8, 1, year), "week");
    const week = [0, 1, 1, 1, 1, 1, 1, 1, 0, 0];
    assert.deepEqual([s.values.people, s.values.posts], [week, week], `${month}-${day}`);
  }
});

test("a peak before the last day stays inside the chart", () => {
  const posts = [...Array.from({ length: 7 }, (_, i) => post(`a${i}`, at(12, 20))), post("b", NOW)];
  for (const mode of ["day", "week"] as const) {
    const s = buildGrowthSeries(posts, [], NOW, mode);
    assert.equal(s.max.posts, 7);
    assert.equal(s.values.posts.at(-1), 1);
    const ys = s.days.map((_, i) => chartPoint(s, "posts", i, 360).y);
    assert.equal(Math.min(...ys), 26, "7 of 8"); // 138 - 7/8 * 128
    assert.equal(Math.max(...ys), 138);
    assert.match(renderTreeChartsHtml(s, 360), />8<\/text>/);
  }
});

test("headings, the text beside the figure, the slider's text and the note of each mode", () => {
  const posts = [post("p", at(12, 30), [[BOB, NOW]])];
  const expected = {
    totals: [["People", "Posts", "Replies"], "+0 that day", "People: 2 · Posts: 1 · Replies: 1", /^Rebuilt from .* first post or reply\. 1 known person has/],
    day: [["Active people", "New posts", "New replies"], "that day", "Active people: 1 · New posts: 0 · New replies: 1", /^Each point is one day, .* does not appear\.$/],
    week: [["Active people", "New posts", "New replies"], "in the 7 days to this date", "Active people: 2 · New posts: 1 · New replies: 1", /^Each point covers the 7 days .* does not appear\.$/],
  } as const;
  for (const mode of MODES) {
    const s = buildGrowthSeries(posts, [peer(ALICE, at(12, 30)), peer(BOB, NOW), peer(HIDDEN, 0)], NOW, mode);
    const [headings, beside, valueText, note] = expected[mode];
    const html = renderTreeChartsHtml(s, 360);
    assert.deepEqual([...html.matchAll(/<h4>([^<]*)</g)].map((m) => m[1]), headings);
    assert.match(html.match(/tree-charts-note">([^<]*)</)![1], note);
    const reading = readGrowth(s, 2);
    assert.equal(reading.figures.posts.added, beside);
    assert.equal(reading.valueText, `${reading.date} · ${valueText}`);
  }
  const empty = MODES.map((mode) => renderTreeChartsHtml(buildGrowthSeries([], [peer(ALICE, 0)], NOW, mode), 360));
  assert.match(empty[0], /1 known person/);
  assert.equal(new Set(empty).size, 1, "the empty state is the same in every mode");
});

test("a post without a comments field does not break the charts", () => {
  const bare = { ...post("p", at(12, 31, 0)), comments: undefined } as unknown as Post;
  assert.deepEqual(buildGrowthSeries([bare], [], NOW).values.posts, [0, 1]);
});
