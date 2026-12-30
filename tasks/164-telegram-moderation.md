# TASK-164: The Telegram bridge moderates the Telegram group

## Reality check (2026-12-30)
Nothing of this exists yet; the spec holds. Found in the code:
- The Telegram client asks only for `message` and `my_chat_member`; only `message.text` is read. Edits and captions never reach the bridge.
- `attester/src/moderator.js` has no network and imports only `shared/roomFold.js`: the bridge can import it. `Dockerfile.caprover` already copies `attester/src`, `shared` and `bridge-telegram/src`, and `start.sh` passes the whole container environment on, so `OPENROUTER_API_KEY` and `MOD_MODEL` arrive. Neither file changes.
- `askRaw` lives in `attester/src/main.js`, which starts the attester when imported: it must move to its own file.
- The bridge reads `bridge.json` through `normalizeState`, which drops unknown fields: new state needs a line there.
- **Two saves at once are unsafe**: every save writes the same `bridge.json.tmp.<pid>`.
- A redaction event already does what requirement 3 needs in Radica: it drops a line still queued, or queues `{del}` for a relayed one.
- **The flood case fails as is**: `parseVerdicts` answers `[]` when more than half of 4 or more posts are flagged. Ten spam lines in a quiet group would all stay, silently.

Read narrowly: requirement 5 says "admins, the linked channel": **every** message sent as a channel is skipped, because a foreign channel cannot be told from an admin's own.

## Context & Goal
Scobru (2026-12-30): let the Telegram bridge bot moderate the Telegram group the way The Gardener does in Radica, starting with warn and delete, bans left to human admins.
Since TASK-160 The Gardener removes a flagged relayed line from Radica only; the original stays on Telegram.

## Requirements
1. **Off by default.** The operator turns it on with one setting of the Telegram bridge; it also needs `OPENROUTER_API_KEY` and the bot to be an admin with "Delete messages". Missing right: log it once, delete nothing, keep bridging.
2. Reuse the rules of `attester/src/moderator.js` (prompt, checked verdicts, second opinion before acting, anti "flag everything" guard). No second copy of them.
3. A flagged and confirmed message is deleted on Telegram and its Radica copy is removed too (existing `del` queue). First time: the bot also posts a short warning in the group. Later: delete, no ban, no mute, ever.
4. Counted per Telegram user, not per bridge. The id stays in the state file, never in a Radica log or a log line.
5. Never act on group admins, anonymous admins, the linked channel, or the bot itself. When the admin list cannot be read, do nothing.
6. Edited messages and captions are judged too, so an edit cannot slip by. An edit already relayed is not re-relayed (as today).
7. Own daily request limit, separate from The Gardener's, small by default: the free models share one quota per key. Out of budget or model down: bridging goes on, nothing is deleted.
8. Moderation never delays or blocks relaying. A message is relayed at once and removed later if flagged.
9. When it is on, the bot says so once in the Telegram group: an AI service (OpenRouter) reads the messages to find spam and abuse.
10. Avoid double work: with The Gardener in the same Radica group, a line judged by both must not break anything (a second delete is harmless).
11. Bridge README, SELF-HOSTING, updates, changelog, tests.

Out of scope: Matrix moderation, images, bans and mutes, blocklists shared across groups, acting on Telegram when a Radica moderator deletes the copy.

## Status
🟢 DONE (2026-12-30)

## Plan

**Shape.** The Telegram client does it all; the bridge loop does not know about it. Each `sync` hands the new updates to a moderator, starts judging in the background without waiting, and adds the finished removals to its own result as ordinary `m.room.redaction` events.

**Files**
- `attester/src/openrouter.js` (new): `askRaw({ key, model }, messages)` moved from `attester/src/main.js`, with `DEFAULT_MODEL`. The attester imports it, same behaviour.
- `bridge-telegram/src/moderation.js` (new): `createModerator({ call, ask, chats, requests, log, now })` -> `{ attach(state), see(updates), takeRemoved() }`. It imports `buildMessages, parseVerdicts, confirmsHold, budget, BATCH` from `attester/src/moderator.js`.
- `bridge-telegram/src/telegram.js`: config; the client builds the moderator only when it is on; `edited_message` is added to `allowed_updates` only then. `updatesToRooms` is unchanged, so an edit is never relayed.
- `bridge-telegram/src/main.js`: passes the setting to the client.
- `bridge-matrix/src/main.js`, `run()`: one line, `client.attach?.(state)`. `bridge-matrix/src/relay.js`, `normalizeState`: keeps `mod` when the file has a valid one.

**Settings**
- `TELEGRAM_MODERATION=1` turns it on. Any other value is off; a value other than empty or `0` gives a warning.
- Without `OPENROUTER_API_KEY`: a warning, moderation off, bridging on. The key is non-enumerable in the config, like `botToken`.
- `TELEGRAM_MOD_DAILY_REQUESTS`, default 10 (The Gardener's is 40). `MOD_MODEL` is shared with the attester.

**What is judged.** Only chats listed in `TELEGRAM_ROOMS`. From `message` and `edited_message`: `text ?? caption`, first 1000 characters, then the addresses hidden behind words (`text_link` entities of the text or caption), 1500 characters in all, more than 2 characters. Skipped: `sender_chat` (anonymous admins, channels), `from.is_bot`, and a text that is only a link command. Long hex runs are cut out of every text, because a live link code must not reach OpenRouter; the rest is judged, so adding `radica-link` to spam does not hide it. A newer edit replaces the same message still waiting. At most 200 messages wait, in memory, oldest dropped first.

**One pass** (one at a time, a `busy` flag; started from `sync` when a chat has 10 lines waiting or its oldest has waited 15 minutes, The Gardener's pace):
1. Fewer than 2 requests left today: empty the waiting list, log once that day, stop. A flag needs its second opinion, so the last request is never spent on a first look.
2. `getChatMember` for the bot itself: not an administrator with `can_delete_messages` -> log once for that chat, drop its waiting lines. `getChatAdministrators`: drop the admins' lines before anything is sent to the model. Either call fails: drop the lines, do nothing.
3. Not yet announced in this chat: post the notice (requirement 9). If it cannot be posted, nothing is sent to the model.
4. Build the batch (see Flood), ask, `parseVerdicts`. For each flagged item ask again alone and require `confirmsHold`. Each request is counted before it is sent. Model down or unreadable answer: that batch is let go, no retry, as in The Gardener's rooms.
5. `deleteMessage` for each copy. Success: hand over the Radica removal and, if this person was never warned in this chat, post one short warning and remember it. HTTP 400 (already deleted, or too old): only the Radica removal. Any other error: log, nothing else.

The warning carries the category only. It names nobody, because a name can itself be the advert, and never repeats the model's own words: the message may have steered them. No ban or mute method is called anywhere. Log lines carry chat id and category, never a user id, a name or the text.

**Flood.** Two rules before the batch is built; `parseVerdicts` is untouched:
- identical texts become one item, whoever sent them; the verdict applies to all copies;
- at most 2 different texts per person per batch; the rest waits for the next one. Two flagged out of 4 or more never pass one half, so a single flooder cannot trip the guard.

**Limits, for the README**: a raid by several people with different texts can still fill more than half of a batch, and that batch is then left to human admins (Telegram's slow mode helps). A flood of different texts from one person costs about 1.5 requests per text (one look per 2 texts, one second opinion each): 10 different lines need 15, more than the default day. Lines waiting when the bridge restarts are not judged. In an album only the message with the caption is deleted. Messages sent as a channel and images are not judged.

**State file and races.** The background pass never saves and never touches `state.queue` or `state.rooms`:
- it changes only `state.mod`, in single synchronous steps, and the loop's save at the end of every `pullMatrix` writes it. `JSON.stringify` is synchronous, so a save never sees half a change, and there is never a second writer;
- removals wait in memory until `sync` returns them, so `planInbound` / `enqueue` handle them inside the loop. They are taken only after `getUpdates` succeeded and appended after the new messages, with `origin_server_ts` = now (older than the room's `floor` would be dropped). Because the original was handed over in an earlier or the same `sync`, a line still queued is dropped before it is relayed;
- a crash before the next save can repeat a notice or a warning, or leave a copy in Radica. Nothing else.
The pass catches its own errors: no unhandled rejection may stop the bridge.

**Data shape.** `bridge.json` gains an optional `mod: { used: {day, requests, …}, announced: [chatId], warned: ["<chatId>:<userId>"] }`, `warned` kept to the newest 2000. Created only when moderation is on: with it off the file is as today. Old files have no `mod` and load as they are; an older bridge drops it, and people are only warned once more. No contract, log or signed message changes: the Radica removal is the existing `chat_delete` by the bridge of its own message, and a second one from The Gardener is harmless.

**Turning it off / bridge removed.** Moderation follows the operator's settings, not the Radica group's consent: removing the bridge in Radica stops relaying, not moderation. Unset `TELEGRAM_MODERATION`, remove the pair, or take the bot's right away.

**Moderation, 3 layers (AGENTS.md).** Nothing new is published or shown in Radica. Local masking, curator / Gardener filtering, Report and Hide on relay lines stay as they are; this only removes lines earlier.

**New term** in `CONTEXT.md`: Telegram moderation.

**Not checked**: `core.telegram.org` is unreachable from here. `getChatAdministrators` is believed to leave bots out, hence the separate `getChatMember` for the bot's own right. Try it once in a real group before announcing.

## Tasks
- [x] [core] core-1: `attester/src/openrouter.js`: move `askRaw` out of `attester/src/main.js` (key and model as arguments, `DEFAULT_MODEL`), attester behaviour unchanged
- [x] [core] core-2 (after: core-1): `bridge-telegram/src/moderation.js`: what is judged, waiting list, one pass, flood rules, budget, notice, warning, removals; own errors caught
- [x] [core] core-3 (after: core-2): wiring: config in `telegram.js`, `allowed_updates`, `see` / `takeRemoved` in `sync`, `bridge-telegram/src/main.js`, `client.attach?.(state)` in `run()`, `mod` in `normalizeState`
- [x] [core] core-4 (after: core-3): `bridge-telegram/README.md`: section "Moderate the Telegram group" (turn on, admin right, what the AI service reads, no bans, limits above, turning off), settings table, `bridge.json` now also holds ids of warned people, correct "No attester setting (… `OPENROUTER_API_KEY` …) is needed"
- [x] [ui] ui-1: `ui/src/updates.ts` entry; `ui/index.html` guide, "Bridge a group to Matrix or Telegram": one paragraph (operator turns it on, spam and abuse deleted on both sides, first time a warning, never a ban, messages read by an AI service); the same string in `ui/src/locales/{de,es,fr,it,pt}/guide.ts`
- [x] [test] test-1 (after: core-3): `bridge-telegram/src/moderation.test.js` with fake `call` / `ask` / clock: flagged and confirmed -> deleted, copy removed, one warning, second time no warning; unconfirmed -> nothing; admin, anonymous admin, channel, bot, bare link command and link code never sent to the model; admin list or own right unreadable or missing -> nothing sent, logged once; edit and caption judged; 10 identical spam lines are removed with 2 requests, 10 different ones from one person with a budget that allows it; raid limit; budget end, new day, model down; HTTP 400 and 429 on delete; notice before the first request; no id, name, text, token or key in logs
- [x] [test] test-2 (after: core-3): off = same `allowed_updates`, same `bridge.json`, no extra calls; `createBridge` run with a model that never answers still relays; flagged line still queued is never relayed, a relayed one gets one `chat_delete`; `mod` survives `normalizeState`, old files load; config cases and key never printed
- [x] [test] test-3 (after: core-4, ui-1, test-1, test-2): `node --test` in `attester`, `bridge-matrix`, `bridge-telegram`; `npm test` and `npm run build` in `ui`; `docs/{SELF-HOSTING,FEATURES,ECOSYSTEM,STACK}.md`, `CHANGELOG.md`; close the spec
  > note (ui-1): one new guide string, so `refGuideKeys.length` in `ui/tests/i18nBuild.test.ts` line 25 went from 287 to 288 (done).
