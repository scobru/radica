# TASK-163: Member buttons cover the names in the group info drawer

## Context & Goal
Scobru (2026-12-30, screenshot): in a group's member list, seen as the founder, the action buttons sit on top of names, badges and handles.

(162 is left for the account linking work, which runs in parallel.)

## Requirements
1. Name, badges and handle are never covered, in the 318px side panel and on phones.
2. Every action stays visible and reachable; no action is added, removed or moved into a menu.
3. Buttons added to a row later must not bring the bug back.

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
Reproduced on `master` (971fa2e) with the new e2e test: at 1275px every member row but my own is covered, and a long name without spaces also leaves the row. Cause: `.rm-member-actions` has `flex-shrink: 0` and is about as wide as the space left for the name, while `.rm-member-meta` may shrink to 0. `.rm-member-row` is used only by this list.

## Plan
CSS only (`ui/src/messengerChat.css`): the row wraps, `.rm-member-meta` asks for 130px (a shortened public key on one line), the actions stay right aligned and wrap too. Where there is room (tablet, most phones) the row stays on one line. No new text, no moderation or contract change, no new `CONTEXT.md` term, the Guide stays as is.

## Tasks
Small change, done by one session in the role order (no separate agents).
- [x] [ui] ui-1: member row layout, `updates.ts`.
- [x] [test] test-1: `e2e/chat-modals.spec.ts`: no button over a name, nothing outside the row, at 1275, 800, 412 and 320px. `CHANGELOG.md`.

## Verification (2026-12-30)
- The new test fails on `master`'s CSS (all four rows covered) and passes with the fix.
- `npm run build`; `npm test`: 2017 pass; e2e `chat-modals`, `communities` and `mobile`: all pass.
- Looked at in Italian at 1275, 800, 412 and 320px. Not run: a real group on a node.
