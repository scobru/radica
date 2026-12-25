import test from "node:test";
import assert from "node:assert/strict";
import { setUiLang } from "../src/i18n.ts";
import { formatClock, formatDateSeparator, formatInboxTime, isRoomBridged, isRoomGardenerActive, makeMonogram, senderColor, shownMarker } from "../src/messengerFormat.ts";

test("messengerFormat: makeMonogram strips r/ prefix and falls back to RM", () => {
  assert.equal(makeMonogram("r/foo bar"), "FB");
  assert.equal(makeMonogram(""), "RM");
  assert.equal(makeMonogram("alice"), "AL");
});

test("messengerFormat: senderColor is deterministic", () => {
  assert.equal(senderColor("alice"), senderColor("alice"));
  assert.match(senderColor("bob"), /^#[0-9a-f]{6}$/);
});

test("messengerFormat: time labels and room flags handle empty input", () => {
  assert.equal(formatInboxTime(0), "");
  assert.equal(formatDateSeparator(Date.now()), "Today");
  assert.equal(isRoomBridged(null), false);
  assert.equal(isRoomGardenerActive(null), false);
});

test("messengerFormat: dates and unreadable-message markers follow the interface language", async (t) => {
  t.after(() => setUiLang("en"));
  const old = new Date(2020, 11, 25, 15, 5).getTime();
  const marker = "[Encrypted message - unable to decrypt]";
  assert.equal(formatDateSeparator(old), "December 25, 2020");
  assert.equal(shownMarker(marker), marker);
  await setUiLang("it");
  assert.equal(formatDateSeparator(old), "25 dicembre 2020");
  assert.equal(formatClock(old), "15:05");
  assert.equal(shownMarker(marker), "[Messaggio cifrato: impossibile decifrarlo]");
  assert.equal(shownMarker("Today"), "Today", "a person's own words are never translated");
});
