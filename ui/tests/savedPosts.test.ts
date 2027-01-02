import { test } from "node:test";
import assert from "node:assert/strict";
import { isSaved, replaceSaved, savedPosts, toggleSaved } from "../src/savedPosts.ts";
import { safeStorage } from "../src/storage.ts";

const post = (id: string, caption = "hi") => ({ id, author: "a", caption, timestamp: 1, category: "thought" }) as any;

test("saving toggles, newest first, per identity, and drops the oldest past the size cap", () => {
  assert.equal(toggleSaved("me", post("1")), true);
  assert.equal(toggleSaved("me", post("2")), true);
  assert.deepEqual(savedPosts("me").map((p) => p.id), ["2", "1"]);
  assert.equal(isSaved("me", post("1")), true);
  assert.equal(isSaved("other", post("1")), false);
  assert.equal(toggleSaved("me", post("1")), false);
  assert.deepEqual(savedPosts("me").map((p) => p.id), ["2"]);
  for (let i = 0; i < 80; i++) toggleSaved("big", post(`b${i}`, "x".repeat(4000)));
  const kept = savedPosts("big");
  assert.ok(kept.length < 80 && kept[0].id === "b79", `kept ${kept.length}`);
});

test("replaceSaved moves a save to the published post, or removes it", (t) => {
  const mine = (me: string, id: string, caption = "hi") => ({ ...post(id, caption), author: me });
  const ids = (me: string) => savedPosts(me).map((p) => p.id);
  for (const me of ["r1", "r2"]) for (const id of ["old", "temp", "new"]) toggleSaved(me, mine(me, id));

  replaceSaved("r1", "temp", mine("r1", "real", "published"));
  assert.deepEqual(ids("r1"), ["new", "real", "old"], "same place");
  assert.equal(savedPosts("r1")[1].caption, "published");
  assert.deepEqual(ids("r2"), ["new", "temp", "old"], "another identity untouched");

  const write = t.mock.method(safeStorage, "setItem");
  replaceSaved("r1", "temp", mine("r1", "other"));
  replaceSaved("r1", "temp");
  assert.equal(write.mock.callCount(), 0, "not saved: nothing written");
  write.mock.restore();

  replaceSaved("r2", "temp", mine("r2", "old"));
  assert.deepEqual(ids("r2"), ["new", "old"], "already saved: one copy");
  replaceSaved("r2", "new", mine("r2", "new"));
  assert.deepEqual(ids("r2"), ["new", "old"], "same id: kept");
  replaceSaved("r2", "new");
  assert.deepEqual(ids("r2"), ["old"], "removed");

  // Someone else's post with the same id is not mine.
  toggleSaved("r2", post("temp"));
  replaceSaved("r2", "temp");
  assert.deepEqual(ids("r2"), ["temp", "old"]);

  toggleSaved("r3", mine("r3", "old", "x".repeat(100_000)));
  toggleSaved("r3", mine("r3", "temp"));
  replaceSaved("r3", "temp", mine("r3", "real", "x".repeat(150_000)));
  assert.deepEqual(ids("r3"), ["real"], "size cap drops the oldest");
});
