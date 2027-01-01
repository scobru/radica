# TASK-173: vertical videos only in Moments, not in Tube

## Context & Goal
Maintainer request (2026-12-31): vertical videos should not be in **Tube**, only in **Moments**, so the two pages are not
redundant. Every video stays in the feed and on its author's profile.

## Reality check
- Tube and Moments Reels both list `filterVideoReels(knownPosts())`, so a video left out of Tube is always in Reels.
- A post does not carry its video's shape. Adding it to `media_uri` would break older clients, whose light-client regex
  (`ui/src/feedlight.ts`) accepts only the current form, and would not cover videos already posted.
- The poster is a frame of the video scaled to at most 512px high, with its proportions kept.

## Plan
Read the shape from the poster when one loads anywhere in the app (`verticalVideos.ts`), remember it on the device, and
skip those videos in Tube, channels included. Square videos, and videos without a poster, stay in Tube. Moments is
unchanged: it still shows horizontal videos too. No new moderation surface: same filter, same cards.

## Tasks
Small change, done by one session in the role order (no separate agents).
- [x] [core] `ui/src/verticalVideos.ts`, `skip` in `filterVideoReels`, `radica_vertical_videos` in the key registry
- [x] [ui] Tube wiring in `ui/src/main.ts`, Guide in 6 languages, `updates.ts`
- [x] [test] `ui/tests/{verticalVideos,tubePage}.test.ts`, `ui/e2e/tube-vertical.spec.ts`, build, `CHANGELOG.md`, docs

## Status
🟢 DONE (2026-12-31)
