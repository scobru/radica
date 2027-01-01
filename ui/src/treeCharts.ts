// Growth charts of the Living Tree page: totals and activity by day as SVG line charts. No DOM, safe to test under Node.js.
import { escapeHtml } from "./html.ts";
import { FT_TREE_PREFIX } from "./freetunes.ts";
import { msg, t, tn, uiLocale } from "./i18n.ts";
import type { TreePeerInput } from "./treeGraph.ts";
import type { Post } from "./types.ts";

export type GrowthKey = "people" | "posts" | "replies";
/** In drawing order. */
export const GROWTH_KEYS: readonly GrowthKey[] = ["people", "posts", "replies"];

/** Running totals, or what happened on each day or in the 7 days ending on it. */
export type GrowthMode = "totals" | "day" | "week";

export interface GrowthSeries {
  mode: GrowthMode;
  /** local midnights, consecutive; [] when nothing is dated */
  days: number[];
  /** what the chart draws at days[i] */
  values: Record<GrowthKey, number[]>;
  /** highest value, 0 when empty */
  max: Record<GrowthKey, number>;
  /** peers not counted */
  undatedPeople: number;
}

export interface GrowthReading {
  date: string;
  valueText: string;
  /** translated and formatted, plain text */
  figures: Record<GrowthKey, { total: string; added: string }>;
}

const DAY_MS = 86_400_000;
/** Before Radica existed: one record with a false old date would stretch the axis over decades. */
const EARLIEST = Date.UTC(2026, 0, 1);
const HEIGHT = 160;
const PAD = { left: 48, right: 10, top: 10, bottom: 22 };
const BASE_Y = HEIGHT - PAD.bottom;

const TOTAL_LABELS: Record<GrowthKey, string> = { people: msg("People"), posts: msg("Posts"), replies: msg("Replies") };
const ACTIVITY_LABELS: Record<GrowthKey, string> = {
  people: msg("Active people"),
  posts: msg("New posts"),
  replies: msg("New replies"),
};
const NOTES: Record<GrowthMode, string> = {
  totals: msg(
    "Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear. A person counts from their first post or reply.",
  ),
  day: msg(
    "Each point is one day, and today is still under way. An active person wrote at least one post or reply that day. Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear.",
  ),
  week: msg(
    "Each point covers the 7 days ending on that date, and the last one includes today, still under way. An active person wrote at least one post or reply in those days. Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear.",
  ),
};

const eachKey = <T>(make: (key: GrowthKey) => T): Record<GrowthKey, T> => ({
  people: make("people"),
  posts: make("posts"),
  replies: make("replies"),
});

/** Local midnight of the day of `ts`, `shift` days later. */
function midnight(ts: number, shift = 0): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + shift).getTime();
}

export function buildGrowthSeries(
  posts: Post[],
  peers: TreePeerInput[],
  now: number,
  mode: GrowthMode = "totals",
): GrowthSeries {
  const dated = (ts: number) => Number.isFinite(ts) && ts >= EARLIEST && ts <= now;
  const known = new Set(peers.map((p) => p.pubkey));
  const radicaPosts = posts.filter((p) => !p.id.startsWith(FT_TREE_PREFIX));
  const countedPosts = radicaPosts.filter((p) => dated(p.timestamp));
  // the deps drop hidden authors from `peers`, but leave their replies in other people's posts
  const countedReplies = radicaPosts
    .flatMap((p) => Object.values(p.comments ?? {}))
    .filter((c) => c && c.text !== "" && known.has(c.author) && dated(c.timestamp));
  const dates: Record<GrowthKey, number[]> = {
    people: peers.map((p) => p.joinedAt).filter(dated),
    posts: countedPosts.map((p) => p.timestamp),
    replies: countedReplies.map((c) => c.timestamp),
  };
  const undatedPeople = peers.length - dates.people.length;
  const oldest = GROWTH_KEYS.reduce((min, key) => dates[key].reduce((a, b) => Math.min(a, b), min), Infinity);
  const days: number[] = [];
  if (oldest === Infinity) return { mode, days, values: eachKey(() => []), max: eachKey(() => 0), undatedPeople };

  // from the day before the oldest record: every line starts at 0 and has at least two points
  const today = midnight(now);
  for (let day = midnight(oldest, -1); day <= today; day = midnight(day, 1)) days.push(day);
  // rounded: a day is 23 or 25 hours long when the clocks change
  const dayOf = (ts: number) => Math.round((midnight(ts) - days[0]) / DAY_MS);
  const authors = days.map(() => new Set<string>());
  for (const r of [...countedPosts, ...countedReplies]) authors[dayOf(r.timestamp)].add(r.author);

  const values = eachKey((key) => {
    const counts = new Array<number>(days.length).fill(0);
    for (const ts of dates[key]) counts[dayOf(ts)]++;
    if (mode === "totals") {
      for (let i = 1; i < counts.length; i++) counts[i] += counts[i - 1];
      return counts;
    }
    return days.map((_, i) => {
      const from = mode === "week" ? Math.max(0, i - 6) : i;
      if (key === "people") return new Set(authors.slice(from, i + 1).flatMap((a) => [...a])).size;
      return counts.slice(from, i + 1).reduce((a, b) => a + b, 0);
    });
  });
  return { mode, days, values, max: eachKey((key) => values[key].reduce((a, b) => Math.max(a, b), 0)), undatedPeople };
}

/** Whole numbers from 0, the last >= max, at most 5. */
export function yTicks(max: number): number[] {
  let step = 1;
  for (let ten = 1; step * 4 < max; ten *= 10) step = [2, 5, 10].map((n) => n * ten).find((s) => s * 4 >= max) ?? ten * 10;
  return Array.from({ length: Math.max(1, Math.ceil(max / step)) + 1 }, (_, i) => i * step);
}

const ticksOf = (s: GrowthSeries, key: GrowthKey) => yTicks(s.max[key]);
const yOf = (value: number, top: number) => BASE_Y - (value / top) * (BASE_Y - PAD.top);

/** Pixel position on one chart; `pos` is a day index and may be fractional (straight line between days). */
export function chartPoint(s: GrowthSeries, key: GrowthKey, pos: number, width: number): { x: number; y: number } {
  const values = s.values[key];
  const before = values[Math.floor(pos)];
  const value = before + (values[Math.ceil(pos)] - before) * (pos % 1);
  return {
    x: PAD.left + (pos / (s.days.length - 1)) * (width - PAD.left - PAD.right),
    y: yOf(value, ticksOf(s, key).at(-1)!),
  };
}

/** Nearest day index, clamped. */
export function dayAtX(s: GrowthSeries, x: number, width: number): number {
  const last = s.days.length - 1;
  const day = Math.round(((x - PAD.left) / (width - PAD.left - PAD.right)) * last);
  return Math.max(0, Math.min(last, day));
}

const num = (n: number) => n.toLocaleString(uiLocale());
const dateText = (day: number, year: boolean) =>
  new Date(day).toLocaleDateString(uiLocale(), { day: "numeric", month: "short", year: year ? "numeric" : undefined });

/** What the charts say at a whole day index. */
export function readGrowth(s: GrowthSeries, day: number): GrowthReading {
  const date = dateText(s.days[day], true);
  const figures = eachKey((key) => {
    const value = s.values[key][day];
    const added =
      s.mode === "totals"
        ? t("+{n} that day", { n: num(value - (s.values[key][day - 1] ?? 0)) })
        : s.mode === "day"
          ? t("that day")
          : t("in the 7 days to this date");
    return { total: num(value), added };
  });
  const vars = { date, people: figures.people.total, posts: figures.posts.total, replies: figures.replies.total };
  const valueText =
    s.mode === "totals"
      ? t("{date} · People: {people} · Posts: {posts} · Replies: {replies}", vars)
      : t("{date} · Active people: {people} · New posts: {posts} · New replies: {replies}", vars);
  return { date, valueText, figures };
}

function chartHtml(s: GrowthSeries, key: GrowthKey, width: number): string {
  const last = s.days.length - 1;
  const right = width - PAD.right;
  const ticks = ticksOf(s, key);
  const px = (n: number) => n.toFixed(1);
  const grid = ticks
    .map((v) => {
      const y = px(yOf(v, ticks.at(-1)!));
      return `<line class="tree-chart-grid" x1="${PAD.left}" x2="${right}" y1="${y}" y2="${y}"/>
      <text class="tree-chart-axis" x="${PAD.left - 8}" y="${y}" dy="0.32em" text-anchor="end">${escapeHtml(num(v))}</text>`;
    })
    .join("");
  const withYear = new Date(s.days[0]).getFullYear() !== new Date(s.days[last]).getFullYear();
  // three dates with a year do not fit side by side on a phone in every language
  const dates = [...new Set(withYear && width < 400 ? [0, last] : [0, Math.floor(last / 2), last])]
    .map((day) => {
      const anchor = day === 0 ? "start" : day === last ? "end" : "middle";
      const x = px(chartPoint(s, key, day, width).x);
      return `<text class="tree-chart-axis" x="${x}" y="${HEIGHT - 6}" text-anchor="${anchor}">${escapeHtml(dateText(s.days[day], withYear))}</text>`;
    })
    .join("");
  const line = `M${s.days
    .map((_, i) => {
      const p = chartPoint(s, key, i, width);
      return `${px(p.x)} ${px(p.y)}`;
    })
    .join("L")}`;
  const end = chartPoint(s, key, last, width);
  const clip = `tree-chart-clip-${key}`;
  return `<section class="tree-chart" data-chart="${key}">
    <div class="tree-chart-head"><h4>${escapeHtml(t((s.mode === "totals" ? TOTAL_LABELS : ACTIVITY_LABELS)[key]))}</h4><strong data-chart-total></strong><span data-chart-added></span></div>
    <svg class="tree-chart-svg" width="${width}" height="${HEIGHT}" viewBox="0 0 ${width} ${HEIGHT}" aria-hidden="true">
      <defs><clipPath id="${clip}"><rect class="tree-chart-clip" x="0" y="0" width="${width}" height="${HEIGHT}"/></clipPath></defs>
      ${grid}${dates}
      <path class="tree-chart-rest" d="${line}" fill="none"/>
      <g clip-path="url(#${clip})"><path class="tree-chart-area" d="${line}L${right} ${BASE_Y}L${PAD.left} ${BASE_Y}Z"/><path class="tree-chart-line" d="${line}" fill="none"/></g>
      <line class="tree-chart-cursor" x1="${px(end.x)}" x2="${px(end.x)}" y1="${PAD.top}" y2="${BASE_Y}"/><circle class="tree-chart-dot" r="5" cx="${px(end.x)}" cy="${px(end.y)}"/>
    </svg>
  </section>`;
}

/** The headings are empty and the cursor is on the last day: treePage.ts fills and moves them. */
export function renderTreeChartsHtml(s: GrowthSeries, width: number): string {
  const undated = s.undatedPeople
    ? ` ${tn(
        s.undatedPeople,
        "{n} known person has no dated activity and is not counted.",
        "{n} known people have no dated activity and are not counted.",
        { n: num(s.undatedPeople) },
      )}`
    : "";
  if (!s.days.length) {
    const empty = t("Nothing with a date yet. Posts and replies appear here once this device has loaded them.");
    return `<p class="tree-charts-empty">${escapeHtml(empty + undated)}</p>`;
  }
  const note = t(NOTES[s.mode]) + (s.mode === "totals" ? undated : "");
  return `${GROWTH_KEYS.map((key) => chartHtml(s, key, width)).join("")}<p class="tree-charts-note">${escapeHtml(note)}</p>`;
}
