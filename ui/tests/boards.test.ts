import test from "node:test";
import assert from "node:assert/strict";
import {
  addItemToBoard,
  boardPermalink,
  createBoard,
  filterVisibleBoards,
  loadLocalBoards,
  mergeBoards,
  parseBoardHash,
  parseBoardPostCaption,
  removeItemFromBoard,
  saveLocalBoards,
  serializeBoardPostCaption,
  upsertLocalBoard,
  type CuratedBoard,
} from "../src/boards.ts";

test("boards: create, addItemToBoard deduplicates, removeItemFromBoard", () => {
  let b = createBoard("pk1", "Freenet Gems", "Best posts on the network", "public");
  b = addItemToBoard(b, { postId: "p1", author: "pk2", captionPreview: "Hello", addedAt: 100 });
  b = addItemToBoard(b, { postId: "p1", author: "pk2", captionPreview: "Hello", note: "Updated note", addedAt: 101 });
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].note, "Updated note");

  b = addItemToBoard(b, { postId: "p2", author: "pk3", captionPreview: "Second", addedAt: 102 });
  assert.equal(b.items.length, 2);

  b = removeItemFromBoard(b, "pk2", "p1");
  assert.equal(b.items.length, 1);
  assert.equal(b.items[0].postId, "p2");
});

test("boards: serializeBoardPostCaption and parseBoardPostCaption round-trip", () => {
  let b = createBoard("pk1", "Design Refs", "UI inspiration", "public");
  b = addItemToBoard(b, { postId: "p10", author: "pk9", captionPreview: "Clean card", note: "Great spacing", addedAt: 500 });
  const caption = serializeBoardPostCaption(b);
  assert.ok(caption.includes("#board="));
  const parsed = parseBoardPostCaption(caption);
  assert.ok(parsed);
  assert.equal(parsed.id, b.id);
  assert.equal(parsed.title, "Design Refs");
  assert.equal(parsed.items.length, 1);
  assert.equal(parsed.items[0].note, "Great spacing");
});

test("boards: boardPermalink and parseBoardHash round-trip", () => {
  const link = boardPermalink("ownerKey", "brd_123");
  const parsed = parseBoardHash(link);
  assert.deepEqual(parsed, { boardId: "brd_123", owner: "ownerKey" });
  assert.equal(parseBoardHash("#post=abc"), null);
});

test("boards: filterVisibleBoards respects privacy and moderation", () => {
  const pub = createBoard("alice", "Public", "", "public");
  const priv = createBoard("alice", "Secret", "", "private");
  const hidden = createBoard("mallory", "Spam", "", "public");

  const forBob = filterVisibleBoards([pub, priv, hidden], {
    viewerPubkey: "bob",
    hiddenAuthors: new Set(["mallory"]),
  });
  assert.deepEqual(forBob.map((b) => b.id), [pub.id]);

  const forAlice = filterVisibleBoards([pub, priv, hidden], {
    viewerPubkey: "alice",
    hiddenAuthors: new Set(["mallory"]),
  });
  assert.deepEqual(forAlice.map((b) => b.id), [pub.id, priv.id]);
});

// TASK-179: one board at a given time, with items "p0", "p1"… (or the given ids).
const boardAt = (updatedAt: number, items: number | string[] = 1, over: Partial<CuratedBoard> = {}): CuratedBoard => ({
  id: "brd_1",
  owner: "me",
  title: `at ${updatedAt}`,
  description: "",
  visibility: "public",
  items: (typeof items === "number" ? Array.from({ length: items }, (_, i) => `p${i}`) : items).map((postId) => ({ postId, author: "a", captionPreview: "", addedAt: 1 })),
  createdAt: 1,
  updatedAt,
  ...over,
});
const post = serializeBoardPostCaption;
const ids = (b: CuratedBoard) => b.items.map((i) => i.postId);

test("mergeBoards: a board only in my posts is listed, newest first, other posts ignored", () => {
  saveLocalBoards("me", [boardAt(20, 1, { id: "brd_local" })]);
  const merged = mergeBoards(["hello", "", "radica-board:{broken", post(boardAt(10, 1, { id: "brd_old" })), post(boardAt(30))], "me");
  assert.deepEqual(merged.map((b) => b.id), ["brd_1", "brd_local", "brd_old"]);
  assert.deepEqual(mergeBoards([], "nobody"), []);
});

test("mergeBoards: the newest published snapshot wins, whatever the order of the posts", () => {
  saveLocalBoards("me", []);
  const captions = [post(boardAt(10)), post(boardAt(30)), post(boardAt(20))];
  for (const order of [captions, [...captions].reverse()]) assert.deepEqual(mergeBoards(order, "me").map((b) => b.title), ["at 30"]);
});

test("mergeBoards: the local copy wins a tie and against an older snapshot, and loses to a newer one", () => {
  saveLocalBoards("me", [boardAt(20, 30, { title: "local" })]);
  for (const ts of [10, 20]) {
    const [b] = mergeBoards([post(boardAt(ts, 24))], "me");
    assert.equal(b.title, "local");
    assert.equal(b.items.length, 30);
  }
  // under 24 items a snapshot is whole: what it lacks was removed
  assert.deepEqual(ids(mergeBoards([post(boardAt(21, ["p1", "new"]))], "me")[0]), ["p1", "new"]);
});

test("mergeBoards: a newer snapshot cut at 24 items keeps the local items it lacks, after its own", () => {
  saveLocalBoards("me", [boardAt(20, 30)]);
  // 31 items, of which only the first 24 are published
  const newer = boardAt(30, ["new", ...Array.from({ length: 30 }, (_, i) => `p${i}`)]);
  const [b] = mergeBoards([post(newer)], "me");
  assert.equal(b.title, "at 30");
  assert.deepEqual(ids(b), ids(newer));
});

test("mergeBoards: a locally private board stays private and whole against a newer public snapshot", () => {
  const secret = boardAt(10, ["secret"], { visibility: "private" });
  saveLocalBoards("me", [secret]);
  assert.deepEqual(mergeBoards([post(boardAt(99, 24))], "me"), [secret]);
});

test("mergeBoards: the owner is the person asked for, not the one a caption names", () => {
  saveLocalBoards("me", []);
  assert.equal(mergeBoards([post(boardAt(10, 1, { owner: "mallory" }))], "me")[0].owner, "me");
});

test("upsertLocalBoard: replaces by id in place, puts a new one first, keeps the others", () => {
  saveLocalBoards("me", [boardAt(1, 1, { id: "a" }), boardAt(2, 1, { id: "b" })]);
  upsertLocalBoard("me", boardAt(3, 1, { id: "b" }));
  upsertLocalBoard("me", boardAt(4, 1, { id: "c" }));
  assert.deepEqual(loadLocalBoards("me").map((b) => [b.id, b.updatedAt]), [["c", 4], ["a", 1], ["b", 3]]);
  assert.deepEqual(loadLocalBoards("someone"), []);
});
