# TASK-175: Charts tab on the Living Tree page

## Reality check (2026-12-31)
Nothing of this has shipped. The spec holds, with these corrections from the code (no product decision needed):
- **Hidden authors**: `collectTreePosts()` drops only posts *by* hidden authors; their replies under other people's posts stay in `post.comments`. `getPeers()` does drop them and holds every other reply author, so Charts counts a reply only if its author is in `peers`. The tree still draws those leaves, so its reply total can be higher.
- **Same totals, not the same animation**: the tree spreads posts by rank as well as date (`postAppearThresholdMap`). At one slider position the two tabs can show different counts; Charts follows the dates.
- **Two tests must change**: `a11yQuickFixes.test.ts` lists the allowed tablists, and `i18nBuild.test.ts` counts the catalogue keys.
- The time slider has 101 positions, too few to reach every day of a long history. In Charts its range becomes the number of days.

## Context & Goal
Scobru (2026-12-31) wants the growth of Radica (members, posts) as classic XY line charts with a line that scrolls through time: what the Living Tree shows, in a more usual form. Approved: a second tab on the Tree page, "Tree | Charts".

## Requirements
1. Tabs **Tree** and **Charts** in the Tree page header (`#tree-modal`), Tree by default, real `role="tablist"` with arrow keys. No new rail entry.
2. Charts shows three line charts, one under the other on a phone, with the same time axis and each its own y axis from 0 (never two scales on one chart): **People**, **Posts**, **Replies**, running totals by day in the reader's local time.
3. **The existing time bar drives them** (`#tree-time-slider`, `#tree-play-growth-btn`): the line is drawn up to the chosen moment, the rest stays as a faint line, a vertical cursor and a dot mark the point. Each chart's heading shows the total at that date and how many were added that day. Play makes it scroll. Pointer hover or drag on a chart moves the same cursor on all three. The date shows in `#tree-time-label`.
4. The tree's own controls (lens, scope, community, search, repulsion, stage pill, inspector) are hidden in Charts, and the tree is not redrawn while Charts is open.
5. **Counts match the tree's definitions**: people from `getPeers()` with `joinedAt > 0` (first post or reply still visible); replies with `text !== ""`; hidden authors already dropped by the deps. FreeTunes stand-in posts (`FT_TREE_PREFIX`) are not Radica posts and are left out. Records dated in the future or without a date are left out.
6. **Say what the history is**: a note in the tab says it is rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear; a person counts from their first post or reply; and how many known people have no dated activity.
7. Empty state when nothing is dated. Works with one record only, in both themes, at phone width, with reduced motion, and by keyboard (the slider gives every value: `aria-valuetext` with date and three totals).
8. All text in every locale; Guide, updates, changelog, docs, CONTEXT; unit tests and one e2e.

9. **Ups and downs** (Scobru, 2026-12-31, same PR: totals can only rise). A choice above the charts, **Totals | Per day | Per week**, Totals by default. In the last two the same three charts show **Active people** (distinct authors of a counted post or reply), **New posts** and **New replies**: that day, or in the 7 days ending that day (rolling, so the current calendar week does not look like a drop). Same days, slider, cursor and Play. Per day, the last point is today so far: the tab says so.

Only totals are shown, no user content: moderation layers 1 and 3 do not apply, layer 2 is the author filter of the existing deps.

Out of scope: likes, per-community charts, date range presets, stored daily snapshots, chart library.

## Design notes
- `ui/src/treeCharts.ts` (new, pure, DOM-free, like `treeGraph.ts`): `buildGrowthSeries(posts, peers, now)`, value lookup at a time, y ticks, `renderTreeChartsHtml` / SVG path. Escape everything through `html.ts`.
- `treePage.ts` stays the controller. In Charts the time bar maps linearly from the first record to **now**; data collected once per opening, refresh or replay, not per frame; moving the cursor changes attributes and text, it does not rebuild the SVG.
- One series per chart: a single accent from the theme variables, 2px line, about 10% area wash, 1px solid gridlines, dot with a surface ring, text in text colours. Readable at 360px wide (SVG text must not shrink: size the viewBox to the real width).

## Status
🟢 DONE (2027-01-01)

## Plan
No contract, storage, signed message or dependency change. No change to `livingTree.ts` or `treeGraph.ts`.

### Files and owners
- **core**: `ui/src/treeCharts.ts` (new), nothing else.
- **ui**: `ui/index.html`, `ui/src/treePage.ts`, `ui/src/styles/13-tree.css`, `ui/src/locales/{de,es,fr,it,pt}/{static,pages,guide}.ts`, `ui/src/updates.ts`.
- **test**: `ui/tests/{treeCharts (new),a11yQuickFixes,i18nBuild}.test.ts`, `ui/e2e/tree-charts.spec.ts` (new), `CHANGELOG.md`, `docs/{FEATURES,DEVELOPMENT}.md`.

### `treeCharts.ts` (pure, no DOM)
```ts
export type GrowthKey = "people" | "posts" | "replies";
export const GROWTH_KEYS: readonly GrowthKey[];            // drawing order
export interface GrowthSeries {
  days: number[];                                          // local midnights, consecutive; [] when nothing is dated
  totals: Record<GrowthKey, number[]>;                     // running total at the end of days[i]
  undatedPeople: number;                                   // peers not counted
}
export function buildGrowthSeries(posts: Post[], peers: TreePeerInput[], now: number): GrowthSeries;
export function yTicks(max: number): number[];             // whole numbers from 0, last >= max, at most 5; max 0 gives [0, 1]
/** Pixel position on one chart; `pos` is a day index and may be fractional (straight line between days). */
export function chartPoint(s: GrowthSeries, key: GrowthKey, pos: number, width: number): { x: number; y: number };
export function dayAtX(s: GrowthSeries, x: number, width: number): number;  // nearest day index, clamped
export interface GrowthReading {
  date: string;                                            // for #tree-time-label: day, short month, year
  valueText: string;                                       // for aria-valuetext: date and the three totals
  figures: Record<GrowthKey, { total: string; added: string }>;             // translated and formatted, plain text
}
export function readGrowth(s: GrowthSeries, day: number): GrowthReading;    // day: whole index
export function renderTreeChartsHtml(s: GrowthSeries, width: number): string;
```
- **Days**: the first is the day *before* the oldest record, with all totals 0, the last is today. So there are always at least two, one record still draws a line, and no code divides by zero. Step with `new Date(y, m, d + 1)`; index a timestamp with `Math.round((its midnight - days[0]) / 86_400_000)`, which is right across clock changes. Bucket, then accumulate.
- **Counted**: dates finite, from 2026-01-01 (before Radica existed: a false date would stretch the axis) and `<= now`. People: `joinedAt`; peers failing the date check go to `undatedPeople`. Posts: id not starting with `FT_TREE_PREFIX`. Replies: `text !== ""` and author in `peers`.
- **Geometry**: height 160, padding left 48, right 10, top 10, bottom 22. `chartPoint`, `dayAtX` and the render share these constants. Y goes from 0 to the last tick.
- **Text**: numbers and dates through `uiLocale()`; x labels at the first, middle and last day, with the year when the first and last years differ (then no middle label below 400px). Labels in a constant with `msg()`, `t()` only when drawing. All output through `escapeHtml`.

### Markup
`index.html`, between `.tree-page-header` and `.tree-toolbar` (reuses the Greenhouse tab classes, no new tab CSS):
```html
<div class="gh-tabs" id="tree-tabs" role="tablist" aria-label="Tree views">
  <button type="button" role="tab" class="gh-tab" id="tree-tab-tree" data-tree-tab="tree" aria-controls="tree-workspace" aria-selected="true" tabindex="0">Tree</button>
  <button type="button" role="tab" class="gh-tab" id="tree-tab-charts" data-tree-tab="charts" aria-controls="tree-charts" aria-selected="false" tabindex="-1">Charts</button>
</div>
```
Add ids `tree-toolbar`, `tree-growth-bar`, `tree-workspace` to those existing elements and `tree-repulsion` to the repulsion label. `#tree-workspace` gets `role="tabpanel" aria-labelledby="tree-tab-tree"`. After it: `<div id="tree-charts" class="tree-charts" role="tabpanel" aria-labelledby="tree-tab-charts" hidden></div>`.

`renderTreeChartsHtml` returns, for each key:
```html
<section class="tree-chart" data-chart="people">
  <div class="tree-chart-head"><h4>People</h4><strong data-chart-total></strong><span data-chart-added></span></div>
  <svg class="tree-chart-svg" width="W" height="160" viewBox="0 0 W 160" aria-hidden="true">
    <defs><clipPath id="tree-chart-clip-people"><rect class="tree-chart-clip" x="0" y="0" width="W" height="160"/></clipPath></defs>
    <!-- .tree-chart-grid lines, .tree-chart-axis texts, .tree-chart-rest: the whole line, faint -->
    <g clip-path="url(#tree-chart-clip-people)"><!-- .tree-chart-area, .tree-chart-line --></g>
    <line class="tree-chart-cursor" .../><circle class="tree-chart-dot" r="5" .../>
  </svg>
</section>
```
then `<p class="tree-charts-note">`: the history note and, when `undatedPeople > 0`, its sentence. With no days it returns only `<p class="tree-charts-empty">` plus the undated sentence. The cursor is drawn on the last day and the headings are empty: `treePage.ts` places and fills them straight away. SVG is `aria-hidden` because headings and slider say the values.

### `treePage.ts`
State: `tab: "tree" | "charts"`, `chartSeries`, `chartWidth`, `chartDay`. `timeProgress` stays the one shared position (0 to 1).
- `setTab(next, focus)`: stop the animation; update `aria-selected`, `tabindex`, focus; set `hidden` on `#tree-toolbar`, `#tree-workspace`, `#tree-repulsion`, `#tree-stage-pill` (Charts) and `#tree-charts` (Tree); then draw the tab once. Click, Left/Right, Home/End as in `greenhousePage.ts`. `openTreePage()` always starts on Tree, so "Explore Living Tree Graph" never lands on Charts.
- `renderCharts()`: collect (`deps.getPosts()`, `deps.getPeers()`, `Date.now()`), then `drawCharts()`. `drawCharts()`: write the HTML at `#tree-charts.clientWidth`, set slider `max = days.length - 1`, reset `chartDay`, call `placeCursor()`. With no days, hide `#tree-growth-bar`; show it again on Tree and when data arrives.
- `placeCursor()`: `pos = timeProgress * (days.length - 1)`, rounded to a whole day unless Play is running without reduced motion. Per chart set the clip width, cursor x and dot position from `chartPoint`. Only when the rounded day changes, write headings, `#tree-time-label`, slider value and `aria-valuetext` from `readGrowth`.
- **Existing paths**:

| Path | Tree | Charts |
|---|---|---|
| `renderTreeView` | as now | returns at once: first line `if (!deps \|\| tab !== "tree") return;` (also covers the delayed search timer) |
| `refreshTreePageIfOpen`, language change, end of `openTreePage` refresh | `renderTreeView()` | `renderCharts()` |
| Slider `input`: `timeProgress = value / Number(slider.max)` | `renderTreeView()` | `placeCursor()` |
| Play start | collect `cachedData`, restart from 0.02 | `renderCharts()` once, no `cachedData`, restart from 0 |
| Play frame and last frame | `renderTreeView(...)` | `placeCursor()`, after `stopGrowthAnimation()` on the last |
| `runSim` tick | as now | stops |

- `updateTimeControls` (Tree) sets slider `max` to 100 *before* the value and removes `aria-valuetext`.
- Pointer, delegated on `#tree-charts`: over a `.tree-chart-svg`, `pointerdown` stops Play and moves the cursor; `pointermove` moves it unless Play is running. `timeProgress = dayAtX(...) / (days.length - 1)`. The cursor stays where the pointer left it.
- One `ResizeObserver` on `#tree-charts`: `drawCharts()` when Charts is open and the width changed. It does not collect again.

### CSS (`13-tree.css`, beside the other tree rules)
- `.tree-page-card [hidden] { display: none; }`: the hidden parts have their own `display`.
- `.tree-charts` one column at every width, so the time axes line up. `.tree-chart-svg { display: block; touch-action: pan-y; }`: sideways drags move the cursor, vertical ones scroll.
- Line `var(--primary)` 2px; rest the same at 0.3 opacity; area at 0.1; grid `var(--border-light)` 1px; cursor `var(--text-muted)`; dot `var(--primary)` with a 2px `var(--card-bg)` stroke; axis text 11px `var(--text-muted)`; headings `var(--text-main)`, tabular figures. Tokens cover both themes: no dark overrides, no transitions.

### Texts (all five languages)
"Tree", "People" and "Posts" already exist: do not add them again.
- `static.ts` (2): `Charts`, `Tree views`.
- `pages.ts`, Living Tree block (6):
  - `Replies`
  - `+{n} that day`
  - `{date} · People: {people} · Posts: {posts} · Replies: {replies}`
  - `Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear. A person counts from their first post or reply.`
  - `tn`: `{n} known person has no dated activity and is not counted.|{n} known people have no dated activity and are not counted.` (French and Portuguese keep `{n}` in the first form)
  - `Nothing with a date yet. Posts and replies appear here once this device has loaded them.`
- `guide.ts` (1), a new `<p>` after "Music Bough & Moments Carousel" in `#guide-modal`:
  `<b>Growth charts</b>: open <b>Tree</b> and choose <b>Charts</b> to see people, posts and replies as lines over time. Move the time bar, press <b>▶ Watch Grow</b> or point at a chart to read any day. The charts use only what this device has loaded, so deleted content does not appear.`

### Moderation
Only totals are shown. Layers 1 and 3 do not apply. Layer 2: hidden authors' posts and people are dropped by the deps, their replies by the `peers` check.

## Tasks
- [x] [core] core-1: write `ui/src/treeCharts.ts` with the signatures, counting rules, markup and `pages.ts` keys above.
- [x] [ui] ui-1: `index.html` tabs, ids and Guide paragraph; `13-tree.css`; all catalogue entries; `updates.ts` entry dated 2026-12-31.
- [x] [ui] ui-2 (after: core-1, ui-1): `treePage.ts` tabs, chart drawing, cursor, Play, pointer and resize; `npm run build`.
- [x] [test] test-1 (after: core-1): `ui/tests/treeCharts.test.ts` in a fixed time zone with clock changes: one record; days and totals across a clock change; future, zero and NaN dates; empty-text replies; hidden reply author; `ft:` posts; `undatedPeople`; nothing dated; `yTicks` for 0, 1, 7 and 1234; `chartPoint` between days and `dayAtX` round trip and clamping; HTML with one clip id per chart, the note and the empty state.
- [x] [test] test-2 (after: ui-2): add `tree-tabs` to the tablists in `a11yQuickFixes.test.ts`; `i18nBuild.test.ts` counts 3413 to 3421 (app) and 290 to 291 (guide). `ui/e2e/tree-charts.spec.ts` (sign in and receive a post as in `global-search.spec.ts`): Tree is the default; arrow key opens Charts and hides the tree controls; slider at the end shows 1 post, ArrowLeft shows 0 and changes `aria-valuetext`; hover moves all three cursors; Play ends on today; back on Tree the slider max is 100; no sideways overflow at 360px.
- [x] [test] test-3 (after: test-2): `npm test`, `npm run build`, the new e2e plus `i18n.spec.ts` and `popup-focus.spec.ts`; screenshots at 360px and desktop in both themes; `CHANGELOG.md`, `docs/FEATURES.md` (Living Tree section), `docs/DEVELOPMENT.md` (file list); close the spec and its `ISSUES.md` row.

## Plan 2 (requirement 9)
From the code:
- `drawCharts()` replaces the whole content of `#tree-charts`, so the mode buttons need a sibling element for the charts.
- Every window includes today, so the last weekly point can also dip while today is under way (a partial day replaces a full one). The weekly note says so.

### `treeCharts.ts` (core)
```ts
export type GrowthMode = "totals" | "day" | "week";
export interface GrowthSeries {
  mode: GrowthMode;
  days: number[];
  values: Record<GrowthKey, number[]>;                     // was `totals`: what the chart draws at days[i]
  max: Record<GrowthKey, number>;                          // highest value, 0 when empty; computed once, used by ticksOf
  undatedPeople: number;
}
export function buildGrowthSeries(posts: Post[], peers: TreePeerInput[], now: number, mode: GrowthMode = "totals"): GrowthSeries;
```
All other signatures, `GrowthReading` and the chart markup stay as they are.
- `days` and `undatedPeople` come from the same dates in every mode, so a day index means the same day in all three.
- Window of day `i`: `day` is `i`; `week` is `max(0, i - 6)` to `i`. Posts and replies: sum of the daily counts. People: distinct authors of counted posts and replies in the window, never a sum of daily people.
- `figures[key].total` is the value. `figures[key].added` is the text beside it:

| | `totals` | `day` | `week` |
|---|---|---|---|
| Headings | `People`, `Posts`, `Replies` | `Active people`, `New posts`, `New replies` | same as `day` |
| `added` | `+{n} that day` | `that day` | `in the 7 days to this date` |
| `valueText` | as now | `{date} · Active people: {people} · New posts: {posts} · New replies: {replies}` | same as `day` |
| Note | as now, with the undated sentence | day note | week note |

- Day note: `Each point is one day, and today is still under way. An active person wrote at least one post or reply that day. Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear.`
- Week note: `Each point covers the 7 days ending on that date, and the last one includes today, still under way. An active person wrote at least one post or reply in those days. Rebuilt from the dates of what is still on the network and loaded by this device, so deleted content does not appear.`
- The undated sentence appears only in `totals` and in the empty state.

### Page (ui)
`index.html`, inside the existing `#tree-charts` panel:
```html
<div class="tree-pill-group" id="tree-chart-modes" role="group" aria-label="What the charts show">
  <button type="button" class="tree-filter-btn active" data-chart-mode="totals" aria-pressed="true">Totals</button>
  <button type="button" class="tree-filter-btn" data-chart-mode="day" aria-pressed="false">Per day</button>
  <button type="button" class="tree-filter-btn" data-chart-mode="week" aria-pressed="false">Per week</button>
</div>
<div class="tree-charts" id="tree-charts-body"></div>
```
- `13-tree.css`: `#tree-chart-modes { align-self: flex-start; }`. The active pill is white on `--primary`, unreadable in the dark theme: change `.tree-filter-btn.active` to `color: var(--on-primary)`, which also fixes the tree's own pills.
- `treePage.ts`: `let chartMode: GrowthMode = "totals"`, passed by `renderCharts()`. A click sets it, updates `active` and `aria-pressed`, and calls `renderCharts()`. `timeProgress` is not touched, so the cursor stays on its day and a running Play goes on. The choice lasts until the page is reloaded.
- `drawCharts()` writes to `#tree-charts-body` and hides `#tree-chart-modes` when there are no days. Width, pointer and `ResizeObserver` stay on `#tree-charts`.

### Texts (five languages)
- `static.ts` (4): `Totals`, `Per day`, `Per week`, `What the charts show`.
- `pages.ts` (8): `Active people`, `New posts`, `New replies`, `that day`, `in the 7 days to this date`, the new `valueText`, the day note, the week note.
- `guide.ts`: replace the key and its translations, no new entry:
  `<b>Growth charts</b>: open <b>Tree</b> and choose <b>Charts</b> to see people, posts and replies as lines over time. <b>Totals</b> only grow; <b>Per day</b> and <b>Per week</b> show the ups and downs: active people, new posts and new replies. Move the time bar, press <b>▶ Watch Grow</b> or point at a chart to read any day. The charts use only what this device has loaded, so deleted content does not appear.`
- `updates.ts`: rewrite the existing 2026-12-31 charts entry:
  `**See Radica grow in charts**: the **Tree** page has a new **Charts** tab with three line charts: people, posts and replies. **Totals** shows how many there are; **Per day** and **Per week** show the ups and downs, with active people, new posts and new replies. Move the time bar, press **▶ Watch Grow** or point at a chart to read any day on all three. The charts are rebuilt from the dates of what is still on the network and loaded by your device, so deleted content does not appear.`

## Tasks 2
- [x] [core] core-2: `ui/src/treeCharts.ts` as in Plan 2.
- [x] [ui] ui-3 (build after: core-2): `index.html`, `treePage.ts`, `13-tree.css`, the catalogues and the `updates.ts` entry as in Plan 2; `npm run build`.
- [x] [test] test-4 (after: core-2, ui-3): `treeCharts.test.ts`: `totals` to `values`; same `days` in all modes; one author with several posts and replies is one active person per day and per week; a record leaves the week on the 8th day; week across a clock change; a peak before the last day stays inside the y axis; headings, `added`, `valueText` and note per mode. `i18nBuild.test.ts` app count 3421 to 3433, guide stays 291. `tree-charts.spec.ts`: the three buttons change headings and `aria-pressed`, the cursor day stays, buttons hidden in the empty state, no overflow at 360px. `npm test`, build, `i18n.spec.ts`, screenshots in both themes; update the existing entries in `CHANGELOG.md` and `docs/FEATURES.md`; close the spec and its `ISSUES.md` row.
