# TASK-083: Music waveform invisible (bars never drawn)

## Context & Goal
Music page: under each track the waveform area is blank (reported with a screenshot, 2026-12-09). Waveform must show.

## Reality check (2026-12-09)
Reproduced by reading the code: `wavePath` (`ui/src/waveform.ts`) draws each bar as a line (`M x y v h`), but `ui/src/styles/15-music.css` coloured `.music-wave .all` / `.done` with `fill`. A line has no area, so nothing paints. Also, without real `peaks`, `pseudoPeaks` made only 24 bars, too sparse over a full-width wave.

Same screen, second bug: the composer's time input was `width:100%`, `min-height:80px` (`.modal-card input[type="text"]` in `05-flat-panels.css` and `.composer-input` beat `.music-cmt-composer .music-cmt-time`), so the comment input and Post overflowed the card.

## Requirements
- Bars paint (stroke), in muted colour, played part in `--primary`.
- Pseudo bars dense enough to read as a wave.

## Plan / Tasks
- [x] [ui] ui-1: `15-music.css` stroke instead of fill (`non-scaling-stroke`, 2px).
- [x] [core] core-1: `pseudoPeaks` default 96 bars.
- [x] [ui] ui-2: composer inputs `input.music-cmt-time/-input`, `min-height:0`, `width:auto` on the text input.
- [x] [test] test-1: `waveform.test.ts` length 96; `npm test`, `npm run build`; CHANGELOG, updates.

## Status
🟢 DONE (2026-12-09)
