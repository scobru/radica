# TASK-161: The Spore radio box also for my own station

## Context & Goal
Scobru (2026-12-30) went live with their own profile and saw no box: "I should see the notification of myself online". TASK-157 left the reader's own station out on purpose.

## Requirements
1. When the station linked in my own bio goes on air, show the same box, addressed to me ("You are live on Spore radio: {station}"), in all six languages.
2. If someone I follow links the same station, only mine shows.
3. A broadcaster is usually looking at Spore, so check again as soon as the page is visible, not up to a minute later.
4. The rest of TASK-157 is unchanged (once per broadcast, limits, moderation).

## Plan and tasks
Small change, done by one session in the role order (no separate agents).
- [x] [ui] `main.ts` `checkLiveRadio`: my room first, read from `currentProfile.bio`; own text; also run on `visibilitychange`. Locales, `updates.ts`.
- [x] [test] `e2e/live-radio.spec.ts`: my own station, linked by a followed person too, announced once to me. `CHANGELOG.md`, `docs/FEATURES.md`, `CONTEXT.md`.

## Status
🟢 DONE (2026-12-30)

## Verification (2026-12-30)
- `npm run build`; `npm test`: 2015 pass; `e2e/live-radio.spec.ts`: 8 pass.
- Real contract, throwaway script, not in the repo: Spore's `radio_contract.wasm` on a local `freenet` 0.2.177 node (`freenet local`), written the way Spore writes it and read by Radica's own `FreenetNetwork` and `createLiveRadioWatch`: same contract key; on air read as online and announced once; stop read as offline; on air again read as online.
- Not run: two nodes on the public network, and the Spore app itself.
