# TASK-135: the Moments window marks media sensitive without telling the author

## Context & Goal
Maintainer report (2026-12-24): a harmless video (animated slides, "A Rede Reticulum") carries the **NSFW** label, and a
reader asks why.

## Status
🟢 DONE (2026-12-24)

## Reality check
- A post video is scanned every 2 s and its worst frame decides (`prepareVideo`): one frame at `NSFW_SENSITIVE` (0.5) marks
  the whole video.
- The model's floor on drawings and text is high. Same model file, native build, `quality: "balanced"`: blank white 0.32, the
  reported video's poster 0.30, a crop of its title 0.51, 60 generated slides 1 at or above 0.5 (max 0.53). The original
  video was not available, so which frame crossed 0.5 is not known.
- The main composer shows "Mark as sensitive", which the author can untick. The Moments window (`stageMediaFile`) set
  `is_nsfw` from the score alone: no notice, no choice, against what `#guide-modal` says. Confirmed bug. Which of the two
  composers the reported post came from is not known.

## Requirements
- The Moments window shows the same box, ticked by default, for a possibly sensitive scan.
- Post videos are marked sensitive from 0.6 instead of 0.5 (`NSFW_SENSITIVE_VIDEO`), approved by the maintainer
  (2026-12-24). Trade-off: a nude frame rated 0.5 to 0.6 is no longer blurred by default; not measured on real nudity.
- Pictures (0.5), chat and calls, `NSFW_BLOCK` and fail-closed scans unchanged. Layers 2 and 3 unchanged.

## Tasks
- [x] [core] `isSensitiveScore` in `moderation.ts`, used by both composers
- [x] [ui] box in `#media-quick-post`, `setQuickScore` in `main.ts`, `updates.ts`
- [x] [test] `ui/tests/video.test.ts`, `ui/e2e/moderation.spec.ts`; `CHANGELOG.md`
