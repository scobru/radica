# TASK-136: seasonal holiday effects

## Context & Goal
Maintainer request (2026-12-25): small UI touches that switch on by themselves on holidays ("for now Christmas, Easter,
etc."), e.g. small snowflakes falling at Christmas, that can be turned off in Settings, so Radica feels more alive.

## Status
🟢 DONE (2026-12-25)

## Requirements
- A small calendar of holidays, using the device's local date. First version: **Christmas** (20 December to 6 January
  included) with light falling snow, and **Easter** (Good Friday to Easter Monday, Western date, computed for any year)
  with a few falling petals. One shared effect engine: adding a holiday is one entry in one table.
- One canvas, no new dependency, no network, no image files.
- Never in the way: takes no clicks or focus, hidden from screen readers, below modals, calls and full-screen media.
- Light: few particles (fewer on phones), capped frame rate, no work at all outside a holiday, when the tab is hidden or
  when switched off.
- `prefers-reduced-motion: reduce`: no effect; follows a change of that setting without a reload.
- Visible but discreet in both dark and light theme (white snow does not show on a light page).
- **Settings**: a checkbox, on by default, saved on this device, applied at once without a reload.
- No user-generated content involved: the 3 moderation layers do not apply.

### Extension: New Year and Halloween (maintainer request, 2026-12-25: "holidays valid all over the world, for now")
- **New Year**, 31 December and 1 January: falling confetti in a few colours. It wins over Christmas on those two days; snow
  comes back on 2 January until the 6th.
- **Halloween**, 25 to 31 October: a few small bats fluttering down, readable as bats at their size, in both themes.
- Same engine, limits, setting and Messenger rule as above. All user-facing texts name the four holidays and their dates.

## Out of scope
Holidays of a single country or region, choosing an effect by hand, sounds, themed logos or colours, syncing the choice between devices.

## Reality check (2026-12-25)
- Nothing of this has shipped (no seasonal code, no entry in `updates.ts`); no removed feature is involved.
- A plain `safeStorage` key is lost on refresh in Freenet's sandboxed shell, so copying `sound.ts` alone would bring the snow
  back at every reload. The key needs a rule in `storageKeys.ts`: durable and per-device.
- `.roots-fx` has z-index 1100, above modals (1000): not a value to copy.
- Calls open in their own window (`call.html`), which never loads this module.
- Desktop Reels sit in the page with no z-index (only phones use 2600), so they need one to stay above the canvas.
- In Messenger, chat (500) and pages (600) cover the whole window and would hide the canvas: Messenger does not run the
  effect and does not show the setting.

## Plan
No contract, wire-format or signed-message change, so nothing for `legacy.ts`. The 3 moderation layers do not apply.

**`ui/src/seasonal.ts`** (new; importable without a DOM, nothing runs at import). Exports, fixed so `[core]` and `[ui]` can run
in parallel:
```ts
export const SEASONAL_STORAGE_KEY = "radica_seasonal"; // "false" = off, anything else = on
export type Season = "christmas" | "easter";
export function easterSunday(year: number): Date;      // Western date, local midnight
export function seasonOn(date: Date): Season | null;   // local calendar day
export function isSeasonalEnabled(): boolean;
export function setSeasonalEnabled(on: boolean): void; // saves, then refreshSeasonal()
export function refreshSeasonal(): void;               // starts or stops to match date, setting, reduced motion, visibility
```
- One table, one entry per holiday: id, date test, particle shape, light colour, dark colour. No options beyond that.
- `refreshSeasonal` is safe to call repeatedly and does nothing without `document`. Its first call adds the listeners once:
  `visibilitychange` and the reduced-motion `matchMedia` `change`. It runs only when `seasonOn(new Date())` is set, the
  setting is on, motion is not reduced and the tab is visible; otherwise it cancels the frame and removes the canvas.
- The date is read at start and when the tab becomes visible again, with no timer (mark it as a `shortcut:` comment).
- Canvas: class `seasonal-fx`, `aria-hidden="true"`, appended to `body`. A `ResizeObserver` sets its bitmap to
  `clientWidth` x `clientHeight` (also covers a Text Size change). About 40 particles, 18 at 768 px or less; drawing capped
  at 30 fps, speed based on elapsed time.
- Each frame reads `data-theme` on `<html>` for the colour: snow white in dark, soft blue-grey in light; petals pink in both.

**`ui/src/storageKeys.ts`**: `{ prefix: "radica_seasonal", durable: true, perDevice: true }`. On the web the node returns the
choice after sign-in, so with the effect off it may show briefly while loading.

**`ui/src/styles/09-integrations.css`**, next to `.roots-fx`:
- `.seasonal-fx`: fixed, `inset: 0`, the same `--ui-zoom` width and height as `.roots-fx`, `pointer-events: none`,
  `z-index: 19`. That is above cards (up to 10), below chat header and popups (20 to 50), chat drawers (60), phone rail
  (90), navbar and card menus (100 to 102), phone chat (500), modals (1000), player (1150), post (2200), phone Reels
  (2600) and lightbox (2700).
- `.moments-reels-container { position: relative; z-index: 20; }` for desktop; the phone `#moments-reels-container` rule wins
  by specificity.

**`ui/index.html`**: after Audio Chimes, an `.identity-section.messenger-hide` "Seasonal effects" with the checkbox
`#settings-seasonal-toggle` (checked), same markup as the sound one; a sentence in the guide's "Customizing appearance &
shortcuts".

**`ui/src/main.ts`**: a small `syncSeasonal()` that returns if `isMessengerMode()`, else sets the checkbox from
`isSeasonalEnabled()` and calls `refreshSeasonal()`. Call it after `initTheme()` in `init` and after both
`reapplyDurablePreferences()` calls (sign-in, backup import). Checkbox `change` calls `setSeasonalEnabled(checked)`.

**`CONTEXT.md`**: new term **Seasonal effect** (added with this plan).

### Extension
Checked 2026-12-25: neither holiday exists in the code yet. Only `ui/src/seasonal.ts` changes logic; exports other than `Season`,
CSS, `main.ts` and `storageKeys.ts` stay as they are. Still no contract, wire-format or moderation impact.
- `Season` gains `"newyear"` and `"halloween"`. Two rows in `HOLIDAYS`, `newyear` **before** `christmas`: `seasonOn` takes the
  first match (one-line comment on the order). `isChristmas` does not change.
- `light` and `dark` become colour lists (one item for snow and petals). `fillStyle` is set per particle, `colours[i % length]`,
  so a piece keeps its colour.
- **Confetti**: a rectangle `4r` wide and `2r` high, centred, turned by `angle`, in 4 or 5 colours: stronger ones
  in light, brighter ones in dark. Inside the shape: `save`, `translate`, `rotate`, `rect`, `restore`; the path keeps the turn
  and the next `clearRect` is not affected.
- **Bats**: one closed path (two pointed wings with a scalloped lower edge, small body with ears), half wingspan about
  `6 + 2r` px (18 to 26 px across); snow size would read as a dot. `angle` grows without limit, so use it only through `sin`:
  tilt `0.25 * sin(angle)`, never upside down, and wing tips moving with `sin(angle * 12)` (a beat of about 0.8 s). Dark
  purple in light, light purple or orange in dark. Keep it within 10 px above and below its centre, the margin where
  particles leave and re-enter.
- 40 shapes of that size are not "a few": an optional `density` on the row (default 1, Halloween 0.4) scales the particle
  count, giving 16 bats, 7 on phones.

## Tasks
- [x] [core] core-1: `ui/src/seasonal.ts` as above, and the `radica_seasonal` rule in `ui/src/storageKeys.ts`
- [x] [ui] ui-1: the two CSS rules, the Settings checkbox, `syncSeasonal()` wiring in `main.ts`, the guide sentence, the `updates.ts` entry (can start now against the fixed exports; builds after: core-1)
- [x] [test] test-1 (after: core-1): `ui/tests/seasonal.test.ts`: Easter 2024-03-31, 2025-04-20, 2026-04-05, 2027-03-28, 2038-04-25; Christmas edges 19/20 December and 6/7 January; Easter edges Thursday/Good Friday and Monday/Tuesday, at 00:00 and 23:59; setting on by default, off and on again; key durable and per-device; `refreshSeasonal()` harmless without a DOM
- [x] [test] test-2 (after: ui-1): `npm test`, `npm run build`; in a headless browser with the clock set: canvas on 25 December and at Easter in both themes, none on 1 December, with reduced motion (also switched live), with the box off, or in Messenger; clicks pass through; below an open modal and desktop Reels; then `CHANGELOG.md`, `README.md` (section 14), close the spec
- [x] [core] core-2: `ui/src/seasonal.ts` as in Plan, Extension: the two holidays, colour lists, confetti and bat shapes, `density`
- [x] [ui] ui-2: texts only, naming the four holidays and their dates: the Settings paragraph (today without dates) and the guide sentence in `ui/index.html`; reword the existing 2026-12-25 seasonal entry in `ui/src/updates.ts`, no second entry (independent of core-2)
- [x] [test] test-3 (after: core-2): `ui/tests/seasonal.test.ts`: 31 December and 1 January now expect `newyear` (the present Christmas test expects `christmas`); 30 December and 2 January stay `christmas`; Halloween edges 24/25 and 31 October / 1 November; each at 00:00 and 23:59
- [x] [test] test-4 (after: core-2, ui-2, test-3): `npm test`, `npm run build`; in a headless browser with the clock set to 31 December and 28 October, screenshots in both themes at desktop and phone width: confetti in several colours, bats readable, upright and few; snow and petals look as before; no canvas with the box off or in Messenger; then update the existing seasonal lines in `CHANGELOG.md` and `README.md` (section 14), close the spec and its `ISSUES.md` row
