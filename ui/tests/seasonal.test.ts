import test from "node:test";
import assert from "node:assert/strict";
import { easterSunday, isSeasonalEnabled, refreshSeasonal, seasonOn, SEASONAL_STORAGE_KEY, setSeasonalEnabled } from "../src/seasonal.ts";
import { safeStorage } from "../src/storage.ts";
import { isDurableStorageKey, isPerDeviceStorageKey } from "../src/storageKeys.ts";

test("seasonal: Easter Sunday, Western date, at local midnight", () => {
  for (const [y, m, d] of [[2024, 3, 31], [2025, 4, 20], [2026, 4, 5], [2027, 3, 28], [2038, 4, 25]]) {
    assert.equal(easterSunday(y).getTime(), new Date(y, m - 1, d).getTime(), `Easter ${y}`);
  }
});

/** The season must be the same for the whole local day. */
function assertDay(y: number, m: number, d: number, season: ReturnType<typeof seasonOn>) {
  assert.equal(seasonOn(new Date(y, m - 1, d, 0, 0)), season, `${y}-${m}-${d} 00:00`);
  assert.equal(seasonOn(new Date(y, m - 1, d, 23, 59, 59)), season, `${y}-${m}-${d} 23:59`);
}

test("seasonal: Christmas runs from 20 December to 6 January included, except the two New Year days", () => {
  assertDay(2026, 12, 1, null);
  assertDay(2026, 12, 19, null);
  assertDay(2026, 12, 20, "christmas");
  assertDay(2026, 12, 25, "christmas");
  assertDay(2026, 12, 30, "christmas");
  assertDay(2026, 12, 31, "newyear");
  assertDay(2027, 1, 1, "newyear");
  assertDay(2027, 1, 2, "christmas");
  assertDay(2027, 1, 6, "christmas");
  assertDay(2027, 1, 7, null);
});

test("seasonal: Halloween runs from 25 to 31 October included", () => {
  assertDay(2026, 10, 24, null);
  assertDay(2026, 10, 25, "halloween"); // clock-change day in Europe
  assertDay(2026, 10, 31, "halloween");
  assertDay(2026, 11, 1, null);
});

test("seasonal: Easter runs from Good Friday to Easter Monday, also across a month end or a clock change", () => {
  // [Thursday, Good Friday, Sunday, Monday, Tuesday]; 2024-03-31 and 2027-03-28 are clock-change days in Europe
  const years: [number, [number, number][]][] = [
    [2024, [[3, 28], [3, 29], [3, 31], [4, 1], [4, 2]]],
    [2026, [[4, 2], [4, 3], [4, 5], [4, 6], [4, 7]]],
    [2027, [[3, 25], [3, 26], [3, 28], [3, 29], [3, 30]]],
  ];
  for (const [y, days] of years) {
    days.forEach(([m, d], i) => assertDay(y, m, d, i === 0 || i === 4 ? null : "easter"));
  }
});

test("seasonal: on by default, off and on again", () => {
  safeStorage.removeItem(SEASONAL_STORAGE_KEY);
  assert.equal(isSeasonalEnabled(), true);
  setSeasonalEnabled(false);
  assert.equal(isSeasonalEnabled(), false);
  assert.equal(safeStorage.getItem(SEASONAL_STORAGE_KEY), "false");
  setSeasonalEnabled(true);
  assert.equal(isSeasonalEnabled(), true);
  safeStorage.removeItem(SEASONAL_STORAGE_KEY);
});

test("seasonal: the choice survives a reload and stays on this device", () => {
  assert.equal(isDurableStorageKey(SEASONAL_STORAGE_KEY), true);
  assert.equal(isPerDeviceStorageKey(SEASONAL_STORAGE_KEY), true);
});

test("seasonal: refreshSeasonal does nothing without a DOM", () => {
  assert.equal(typeof document, "undefined");
  assert.doesNotThrow(() => { refreshSeasonal(); refreshSeasonal(); });
});
