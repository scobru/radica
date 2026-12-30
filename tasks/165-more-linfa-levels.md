# TASK-165: More Linfa and Living Tree levels, with no last one

## Context & Goal
Scobru (2026-12-30): with about 140 people on Radica, both their plant and the Living Tree are already at the maximum level. Their plant: 462.9 Linfa, +60 a week, among the most active.

## Requirements
1. Plant: Millennial tree 1,000, Grove 2,000, Forest 4,000, each visible in the drawing; then a ring every 1,000 Linfa, without end.
2. Living Tree: Majestic Tree 1,500, Sacred Tree 5,000, Ancient Yggdrasil 15,000; then a ring each time the score doubles.
3. No person loses a level; points per act and Greenhouse vote weights stay.
4. No thresholds that follow the size of the network (discussed and dropped: see `CONTEXT.md`, "Fixed level thresholds, no ceiling").

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
- `STAGES` (`linfa.ts`) ended at 300 and `plant.ts` tied the drawing to it: full grown at 700. `TREE_STAGES` (`treeGraph.ts`) ended at 1,500, and 140 people alone are 1,120 points (8 each).
- `linfaGreenhouseWeight` has its own thresholds: new ages do not touch it. Texts that say "Elder tree" weighs 3 now say it holds for older ones too.
- Linfa is recounted from history each time: changing the points would move everybody's level.

## Plan
`stageOf` and `computeNetworkTreeStage` also give the rings past the last level. The plant's life is a table of its own, so its shape at a given Linfa does not change; the later ages add smaller plants, seeded by the same key. The Living Tree's trunk stays within the height it could already reach.

## Tasks
Small change, done by one session in the role order (no separate agents).
- [x] [core] core-1: ages and rings in `linfa.ts`, `treeGraph.ts`.
- [x] [ui] ui-1: drawing, ring badge, texts in every language, Guide, `updates.ts`.
- [x] [test] test-1: `linfa`, `plant`, `treeGraph` tests; `CHANGELOG.md`, `docs/FEATURES.md`, `CONTEXT.md`.

## Verification (2026-12-30)
- `npm run build`; `npm test`: 2045 of 2046 pass, the last one was the fixed count of catalogue keys (`i18nBuild`), updated and run again: pass. e2e "my profile grows a plant": pass.
- Looked at in Italian: the four new plant states, autumn and dormant woods, and the Living Tree panel with 140 made-up personas. Not run: a real node with real totals.
- Found on the way: the season badge used a font variable that does not exist (`--font-body`), now `--font`.
