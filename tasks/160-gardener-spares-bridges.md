# TASK-160: The Gardener must not warn or remove a bridge

## Context & Goal
Found 2026-12-30 while answering Scobru's question about Telegram moderation. Scobru approved fixing it first.
A Matrix or Telegram bridge posts everything it relays under its own key (`room.bridges`). In a group with both a bridge and The Gardener,
`freshRoomMessages` returns those lines with the bridge as sender and `decideRoomAction` gives the bridge the strikes. One spammer on the other
network gets the bridge warned, then kicked with a key rotation (at once for threat, illegal, doxxing), and the bridging stops for everybody.

## Requirements
1. The Gardener never warns, strikes or kicks a bridge of the room, whatever the category, on Matrix and Telegram alike.
2. A relayed line that is flagged and confirmed by the second opinion is still removed from the Radica group (`chat_delete`), nothing else.
3. Several flagged lines relayed in one pass are each handled: they come from different people.
4. Human members and native messages: no behaviour change. Budgets (`requestsLeft`, `reportsLeft`) still apply.
5. Old saved strikes against a bridge have no effect.

Out of scope: acting on the other network (deleting there, warning or banning the Telegram user). That is a later task.

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
Still true, not shipped. Reproduced with `attester/src/moderator.js` on a room log holding a `room_bridge` entry:
- `freshRoomMessages` returns the bridge's lines. `decideRoomAction` gives `warn`, then `kick` (`kick` at once for `threat`).
- `foldRoomState` keeps `room.bridges` (`shared/roomFold.js`), keys lowercase, for Matrix and Telegram alike.
- Clients need no change: `foldChat` (`ui/src/freenet.ts`) accepts `chat_delete` from a room moderator, and `freshRoomMessages` skips the deleted line on later passes.
- `decideRoomAction` has one caller, `roomModPass`.

## Plan
Attester only. No contract or wire change: `chat_delete` already exists, so old records and old clients are unaffected. No new `CONTEXT.md` term.

- `attester/src/moderator.js`: `decideRoomAction(strikes, roomId, sender, category, protectedSet, bridges = {})`. After the `skip` check and before any strike is read, a sender in `bridges` gives `{ action: "delete", nextStrikes: cur }`. Old strikes are therefore ignored.
- `attester/src/main.js`, `roomModPass`: pass `room.bridges`. Add the sender to `actedThisPass` only when the action is not `delete`, so every flagged line of the bridge is handled. For `delete`: count one report in the budget, append the same `chat_delete` as the kick branch, log it. No chat message, no key rotation.
- Moderation layers: 1 (on device) and 3 (Report, Hide author) untouched. Layer 2 is what this fixes.

Known limit, unchanged: when the budget runs out inside a batch, the rest of that batch is marked seen and not retried, as for human members.

## Tasks
- [x] [core] core-1: the `delete` action for bridges in `attester/src/moderator.js` and `attester/src/main.js`, as in the plan.
- [x] [ui] ui-1: `ui/src/updates.ts` entry: in groups with a bridge, The Gardener removes only the flagged message and the bridge stays; it does not act on Telegram or Matrix. No guide change. after: core-1
- [x] [test] test-1: `attester/src/moderator.test.js`: a room with `room_bridge`; two flagged lines of the bridge both give `delete` with strikes unchanged, also for `threat` and with an old strike saved; a human still gets `warn` then `kick`. Read `roomModPass` for the budget and `actedThisPass` (it has no test harness). Run the attester tests, `npm test` and `npm run build` in `ui/`; `CHANGELOG.md` and the Gardener line in `docs/FEATURES.md`. after: core-1, ui-1
