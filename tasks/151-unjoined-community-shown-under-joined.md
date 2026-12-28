# TASK-151: Unjoined active community appears under Joined after sorting

## Context & Goal
Bug reported on `r/radica` by Rownumber420: clicking an unjoined community under **More** on the home/feed sidebar and then changing **Sort communities** moves that unjoined community under the **Joined** heading (and leaving the currently active community likewise keeps it listed under **Joined**).

Fix the sidebar section grouping so only communities where `isJoined(c)` is true appear under **Joined**, while keeping the active community visible and highlighted inside its own section (**Joined** or **More**/**Found**).

## Reality check (2026-12-28)
1. Clicking an unjoined community tile under **More** calls `selectCommunity(comm)` (`ui/src/communities.ts:299`), setting `S.activeCommunity = comm` and toggling `.active` in place without re-rendering the list.
2. Changing `#comm-sort-select` (`ui/src/communities.ts:581-585`) — or any subsequent `renderCommunities()` call (e.g., clicking **Joined** to leave the active community at line 602) — invokes `findCommunities` (`ui/src/communities.ts:263-270`) with `pinned: (c) => isJoined(c) || c.id === S.activeCommunity?.id`.
3. `renderCommunities` (`ui/src/communities.ts:276-291`) slices `joined = found.shown.slice(0, found.pinnedCount)` and labels every pinned item under `<div class="comm-section">Joined</div>`, so an active unjoined community is displayed under **Joined**.
4. Sibling callers checked:
   - `composerCommunitySelect` (`ui/src/communities.ts:313`) intentionally includes `S.activeCommunity` (unlabeled select dropdown for posting in the open community) — keep unchanged.
   - `communitiesRail.ts:270` (`commPagePills`) renders a flat pill bar with no **Joined** header and checks `isJoined(c)` directly for the joined dot (line 281) — already accurate, keep unchanged.

## Requirements
- Only communities where `isJoined(c)` is true may appear under the **Joined** section in the home/feed sidebar.
- An active unjoined community stays under **More** (or **Found** while searching), remaining visible and `.active` even if changing **Sort communities** (which resets `communityTiles = COMMUNITIES_PER_PAGE`) would otherwise cut it off past `limit`.
- Leaving the currently active community immediately moves it out of **Joined** into **More**.
- No changes to WASM contracts, `#guide-modal` (pure bug fix, no new capability), or `communitiesRail.ts` / `composerCommunitySelect`.

## Plan
- `[core]` `ui/src/communityFinder.ts`: add optional `activeId?: string` to `FinderInput`; keep `pinned` strictly for joined items (`pinnedCount = Math.min(pinned.length, shown.length)`). If `input.activeId` matched the query (`matches`) and was cut off by `limit`, keep an active pinned community visible inside `shown.slice(0, pinnedCount)` and keep an active unjoined community visible inside `shown.slice(pinnedCount)` (never inside `pinned` / **Joined**).
- `[ui]` `ui/src/communities.ts`: pass `pinned: isJoined` and `activeId: S.activeCommunity?.id` to `findCommunities` in `renderCommunities()`.
- `[ui]` `ui/src/updates.ts`: prepend `2026-12-28` fix entry to `UPDATES`.
- `[test]` `ui/tests/communityFinder.test.ts`: add regression tests covering unjoined active community across sort changes, 0 joined communities, unjoined active community cut off past `limit`, joined active community cut off past `limit`, non-matching search query, and leaving active community.

## Tasks
- [x] [core] core-1: Add optional activeId visibility handling to findCommunities in ui/src/communityFinder.ts without promoting unjoined communities into pinnedCount
- [x] [ui] ui-1: Pass pinned: isJoined and activeId: S.activeCommunity?.id in ui/src/communities.ts and add 2026-12-28 entry in ui/src/updates.ts (after: core-1)
- [x] [test] test-1: Add regression tests in ui/tests/communityFinder.test.ts (after: ui-1)
- [x] [test] test-2: Run npm test, npm run build, npm run cli:build, check AGENTS.md rules, update CHANGELOG.md, and close TASK-151 in spec & ISSUES.md (after: test-1)

## Status
🟢 DONE (2026-12-28)
