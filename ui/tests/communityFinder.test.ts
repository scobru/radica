import test from "node:test";
import assert from "node:assert/strict";
import { findCommunities, slugOf, type CommunitySort } from "../src/communityFinder.ts";
import type { Community } from "../src/types.ts";

const comm = (slug: string, members: number, created_at = 1, name = slug, description = ""): Community =>
  ({ id: `c_${slug}`, slug, name, description, created_at, members: Array.from({ length: members }, (_, i) => `m${i}`) }) as unknown as Community;

const all = [comm("dev", 5, 3), comm("art", 9, 1, "Art Studio"), comm("music", 2, 2, "Music", "songs and bands"), comm("zen", 9, 5)];
const find = (query: string, sort: CommunitySort = "members", pinned: string[] = [], limit = 50, postsIn = new Map<string, number>()) =>
  findCommunities({ communities: all, query, sort, pinned: (c) => pinned.includes(c.slug), postsIn, limit });
const slugs = (r: ReturnType<typeof find>) => r.shown.map((c) => c.slug);

test("finder: matches slug, name and description, ignoring case and a leading r/", () => {
  assert.deepEqual(slugs(find("R/DE")), ["dev"]);
  assert.deepEqual(slugs(find("studio")), ["art"]);
  assert.deepEqual(slugs(find("bands")), ["music"]);
  assert.deepEqual(slugs(find("")), ["art", "zen", "dev", "music"]);
});

test("finder: joined communities stay above the rest, each group in the chosen order", () => {
  const r = find("", "members", ["music", "dev"]);
  assert.deepEqual(slugs(r), ["dev", "music", "art", "zen"]);
  assert.equal(r.pinnedCount, 2);
});

test("finder: sort by popularity (posts seen, then members), newest and name", () => {
  assert.deepEqual(slugs(find("", "popular", [], 50, new Map([["c_music", 4]]))), ["music", "art", "zen", "dev"]);
  assert.deepEqual(slugs(find("", "newest")), ["zen", "dev", "music", "art"]);
  assert.deepEqual(slugs(find("", "name")), ["art", "dev", "music", "zen"]);
});

test("finder: the limit cuts the list and counts what is left", () => {
  const r = find("", "name", [], 3);
  assert.deepEqual(slugs(r), ["art", "dev", "music"]);
  assert.equal(r.more, 1);
});

test("finder: a name nobody has offers to create it, one that exists does not", () => {
  assert.equal(find("Fresh Idea!").create, "freshidea");
  assert.equal(find("r/dev").create, undefined);
  assert.equal(find("DEV").create, undefined);
  assert.equal(find("").create, undefined);
  assert.equal(find("!!!").create, undefined);
  assert.equal(find("de").create, "de"); // "de" matches dev, but is not a community itself
});

test("finder: slugOf is what createCommunity makes", () => {
  assert.equal(slugOf(" r/My Club-9_x "), "myclub9_x");
  assert.equal(slugOf("x".repeat(60)).length, 40);
});

test("finder: unjoined active community stays in More across all sort orders and when 0 are joined (TASK-151)", () => {
  for (const sort of ["popular", "members", "newest", "name"] as CommunitySort[]) {
    const withJoined = findCommunities({
      communities: all,
      query: "",
      sort,
      pinned: (c) => c.slug === "dev",
      activeId: "c_music",
      postsIn: new Map([["c_music", 10]]),
      limit: 50,
    });
    assert.deepEqual(withJoined.shown.slice(0, withJoined.pinnedCount).map((c) => c.slug), ["dev"], sort);
    assert.ok(withJoined.shown.slice(withJoined.pinnedCount).some((c) => c.slug === "music"), sort);

    const noneJoined = findCommunities({
      communities: all,
      query: "",
      sort,
      pinned: () => false,
      activeId: "c_music",
      postsIn: new Map(),
      limit: 50,
    });
    assert.equal(noneJoined.pinnedCount, 0, sort);
    assert.ok(noneJoined.shown.some((c) => c.slug === "music"), sort);
  }
});

test("finder: active community cut off past limit stays visible in its own group without duplicates (TASK-151)", () => {
  // Unjoined active cut off when More slots exist
  const restCut = findCommunities({
    communities: all,
    query: "",
    sort: "name",
    pinned: (c) => c.slug === "art",
    activeId: "c_zen",
    postsIn: new Map(),
    limit: 2,
  });
  assert.equal(restCut.pinnedCount, 1);
  assert.deepEqual(slugs(restCut), ["art", "zen"]);
  assert.equal(restCut.more, 2);

  // Unjoined active cut off when all limit slots are occupied by Joined communities
  const allSlotsJoined = findCommunities({
    communities: all,
    query: "",
    sort: "name",
    pinned: (c) => c.slug === "art" || c.slug === "dev",
    activeId: "c_zen",
    postsIn: new Map(),
    limit: 2,
  });
  assert.equal(allSlotsJoined.pinnedCount, 2);
  assert.deepEqual(allSlotsJoined.shown.slice(0, allSlotsJoined.pinnedCount).map((c) => c.slug), ["art", "dev"]);
  assert.deepEqual(allSlotsJoined.shown.slice(allSlotsJoined.pinnedCount).map((c) => c.slug), ["zen"]);
  assert.equal(allSlotsJoined.more, 1);

  // Joined active cut off past limit stays inside Joined
  const joinedCut = findCommunities({
    communities: all,
    query: "",
    sort: "name",
    pinned: (c) => c.slug === "art" || c.slug === "dev" || c.slug === "music",
    activeId: "c_music",
    postsIn: new Map(),
    limit: 2,
  });
  assert.equal(joinedCut.pinnedCount, 2);
  assert.deepEqual(slugs(joinedCut), ["art", "music"]);
  assert.equal(joinedCut.more, 2);

  // Non-matching search query never injects activeId
  const noMatch = findCommunities({
    communities: all,
    query: "art",
    sort: "name",
    pinned: () => false,
    activeId: "c_zen",
    postsIn: new Map(),
    limit: 2,
  });
  assert.deepEqual(slugs(noMatch), ["art"]);
});
