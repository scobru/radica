# TASK-176: Emoji and reactions through the Telegram and Matrix bridges

## Reality check (2027-01-01)
Nothing of this has shipped, and nothing it rests on was removed. The direction holds; the code made these changes to the proposed design necessary. No product question is open.

1. **Slots: 500 reusable ones, not one per (message, emoji).** The log contract keeps the bridge's 2000 newest entries per group. Reactions, and the "off" entries left behind, would each take one of them for good and push out the relayed messages (against requirement 8). With the cap, at least 1500 entries stay for messages.
2. **No `posted` state.** The bridge's own slots in the log say what Radica was told, as `syncLinks` does for `bridge_links`. There is then no gap between append and save, and the next `ts` comes from the slot.
3. **"Zero people" and "not known any more" must differ.** With flat rows, a row dropped by the cap looks like a removal. `reacts` is keyed by remote event: an empty object = nobody left (publish off), no key = unknown (leave the slot alone).
4. **`sentReacts` is keyed by remote event id, not by Radica message id.** The message id is chosen by its sender: `__proto__` as a key would write into `Object.prototype`. A count cap would also make the bridge send again in a loop; it is pruned with the event maps instead.
5. **Matrix reactions share the 50-event limit of `/sync` with messages**, so a burst could push messages out. The limit becomes 100 (Synapse's default maximum). After a long stop more than 100 events are still lost, as today.
6. **Redacted stickers** arrive with an empty content and would show as `(sticker)`: a sticker needs a `url`.
7. **Telegram event ids**: `sendText` and `sendPhoto` return a bare `message_id` today, which never matches `<chat>:<message_id>`. `photos.test.js` asserts the bare form.
8. **A Matrix `txn` made from log times repeats** after on/off/on when another bridge reuses its slot, and the server would then answer with the old, redacted event. A saved counter is used.
9. **Any emoji means no limit on pills**: today at most 16 kinds fit on a message. The view and the bridge now take the 20 most used.
10. Checked and fine: the two bridges cannot keep each other's reactions alive (Telegram reports no bot reactions, Matrix ones carry the marker and the bot's id); old `bridge.json`; old clients ignore `n` and emoji outside their 16; reactions to a message still queued; repeated updates after a crash.

Known limits, accepted: reactions missed in a Matrix sync gap stay until they change; after `reacts` drops a message, its count restarts from the reactions seen later; someone who reacts on both sides counts twice.

## Context & Goal
Scobru (2027-01-01): emoji and reactions must pass from Telegram to Radica, from Matrix to Radica, and the other way, so that the bridges are complete.
Today no reaction crosses a bridge, a Matrix sticker is dropped without a trace, and `cleanText` removes U+200D (zero width joiner), so joined emoji such as 👨‍👩‍👧, 🏳️‍🌈 or ❤️‍🔥 arrive in pieces.

## Requirements
1. **Joined emoji stay whole** in message text, both networks and both directions: `cleanText` keeps U+200D only between two pictographs (skin tone / U+FE0F before it allowed). Everywhere else it is still removed. `cleanName` unchanged.
2. **Matrix stickers** (`m.sticker`) show in Radica as `<body> (sticker)`, or `(sticker)` with no body, like the Telegram fallback line. Images from Matrix stay out of scope.
3. **Reactions into Radica**: a reaction on a bridged message, of either origin (relayed from the outside, or sent there by the bridge), shows on that Radica message. Changing or removing it updates Radica.
   - The bridge signs one `chat_react` entry per (message, emoji), in one of 500 reusable slots per group: `{type, roomId, messageId, emoji, on, n}`, `n` = how many outside people have it. Old clients read it as one reaction by the bridge.
   - No outside name or id goes in the entry: the room log is public in clear.
   - Radica shows the sum; `n` counts only from a bridge of the room, anyone else always counts one.
4. **Reactions out of Radica**: members' reactions (and another bridge's) show on the outside message.
   - Matrix: one annotation by the bot per emoji, redacted when nobody in Radica has it any more.
   - Telegram: bots can set **one** reaction per message, from Telegram's fixed list. The bot shows the most used one that Telegram has; near ones are mapped (😂 to 🤣, 😮 to 😱, ✅ to 👌, 🥳 to 🎉), an emoji with no equivalent is not sent.
5. **Any single emoji** can be a reaction in Radica's fold and view, not only the 16 of the picker (the picker stays as it is). Still a closed shape: one emoji, never text. U+FE0F variants of the same emoji are one reaction. Custom emoji (Telegram premium, Matrix `mxc://` keys) and text keys are ignored.
6. Loop guards: the bridge ignores its own `chat_react`, its own bot's reactions, and Matrix events carrying `org.radica.bridge`.
7. Only reactions made after the bridge starts with this version are sent out (no burst over old messages). A bridge restart loses or repeats nothing visible. An entry that left the log by eviction is not a removal.
8. Rate limited and coalesced: many changes between two ticks become one entry per (message, emoji). Reactions never delay or drop messages.
9. Telegram: the bot must be a **group admin** to be told about reactions; README says so. No contract change.

## Status
🟢 DONE (2027-01-01). Not tried with a real Telegram group or Matrix room: only the real clients against fake servers.

## Plan

**No contract change, no migration.** Old entries read as before (`n` missing = 1), so `legacy.ts` does not change. Facts on Telegram were checked by the orchestrator on core.telegram.org (2027-01-01).

**Shared (`shared/bridge.js`, `.d.ts`)**
- `reactionEmoji(s)` -> canonical emoji, or "" when `s` is not exactly one. Accepted: a flag, a keycap, the three UK flags, or up to 4 pictographs joined by U+200D, each with an optional skin tone or U+FE0F. Canonical: drop every U+FE0F, then add it after a keycap's base and after each pictograph without `Emoji_Presentation` and without a skin tone. This gives the exact spelling of all 16 `CHAT_REACTIONS` (tried in Node).
- `reactionCount(n)` -> `n` when an integer from 1 to 9999, else 1.
- `cleanText` keeps U+200D inside such a joined sequence only. `matrixToRadica` takes `m.sticker` with a string `url`, same guards as messages.

**State (`bridge.json`, per room; all optional when read, malformed rows dropped; lookups with `Object.hasOwn`)**
- `out: {[on]: msgId}`: what the bridge posted outside, capped like `mx2rad`, never read by `enqueue` (a redaction there must not become a `chat_delete`). `on` = remote event id.
- `reacts: {[on]: {[who]: {[emoji]: ev}}}`: `ev` = the Matrix reaction event, "" on Telegram. At most 2000 people rows: the oldest other `on` goes whole; when one message alone fills it, new people are ignored. `who` is an outside id: like `ext`, it never leaves this file.
- `sentReacts: {[on]: {[emoji]: remoteId}}`, keyed by the Radica emoji; `remoteId` "" = refused or Telegram.
- `reactFloor` (set to now when missing), `reactSeq` (0).
- All are pruned when `on` is in neither `mx2rad` nor `out` (`reacts` also stays while `on` is queued).

**In: outside -> Radica**
1. `net.reaction(event)` -> `{on, who, set: [emoji]}` (Telegram, the whole list) or `{on, who, add: emoji, ev}` (Matrix), else null; emoji through `reactionEmoji`.
2. `R.takeReactions(state, roomId, view, botId, net)` in `pullMatrix`, after `enqueue` and before the save: skips the bot, marked events, events before `floor`, unknown `on`. A redaction removes the row with that `ev`, or the whole `on` when it names a message.
3. `R.planReactions(entries, room, rs, me)`, pure, run on `ctx.entries` after `drainQueue`: wanted pairs for messages that are in the log and not deleted, compared with the bridge's own slots `chat_react:<0-499>`. A known `on` with nobody left gives `on: false`. A pair keeps its slot; a new one takes the lowest slot that is unused, off, or about a message gone from the log, else the one on the oldest message, unless its own message is older still.
4. Append with `signStateEntry`, `ts = max(now, slot ts + 1)`. Own bucket, 10 a minute per group: what does not fit is recomputed next tick, which is the coalescing.

**Out: Radica -> outside**
1. `pushRadica` keeps the id returned by `sendText` / `sendPhoto` in `out`, in the same save as `markSent`.
2. `R.selectReactions(entries, room, rs, me)`: per known `on`, the latest word per (author, emoji) of members except this bridge, `ts >= reactFloor`, message live. Count = 1, or `reactionCount(n)` for a bridge of the room. Sorted by count, then already sent, then log order; first 20. An emoji already sent with no entry left in the log stays, last in the list (eviction or slot reuse is not a removal).
3. `net.pickReactions(want)`: all for Matrix; for Telegram the first one it can show, after the mapping of requirement 4. Telegram's list is compared without U+FE0F.
4. Only when the keys differ from `sentReacts[on]`: `matrix.react(chat, on, want, had, seq)` changes `had` as each request succeeds; save after it, also on a throw; `reactSeq + 1` on success. 400 and 403 = done and logged, never retried; anything else stops that group until the next tick. Own bucket, 10 a minute.
   - Matrix: `PUT .../send/m.reaction/{txn}` with the annotation and the bridge marker, `PUT .../redact/{event}/{txn}`. `txn` = hash of (`on`, emoji, `seq`).
   - Telegram: `setMessageReaction` with one emoji or an empty list.

Messages always go first: both steps run at the end of `tick`.

**Radica client**: `foldChat` keys reactions by `reactionEmoji` and adds `reactionCounts?: {[emoji]: {[author]: n}}` (only where `n` > 1), stripped from incoming messages like `reactions`. `reactionTotal(who, counts, room)` in `ui/src/bridge.ts` counts `n` for bridges of the room and 1 for anyone else. The view uses it for the number, shows the 20 highest, and its title says `Bridge (3)`.

**Files**: core: `shared/bridge.{js,d.ts}`, `bridge-matrix/src/{relay,matrix,main}.js`, `bridge-telegram/src/telegram.js`, `ui/src/{logfold,types,bridge}.ts`. ui: `ui/src/{messengerChat,updates}.ts`, `ui/index.html`, `ui/src/locales/*/guide.ts`, both bridge READMEs.

**Moderation, 3 layers**
1. Local: a reaction is one emoji by shape, never text or an image, so there is nothing to scan. Sticker text is masked like any relayed text.
2. Hidden authors: `foldChat` already drops their reactions; hiding the bridge drops all outside ones. Reactions to a deleted message are not relayed.
3. Manual: Report, Hide author and Hide bridge on the message stay as they are; a reaction has no separate report.

**Privacy**: the log gets emoji and counts, no outside name or id. Outside, the bot reacts in its own name, so Radica members are not named.

## Tasks

- [x] [core] core-1: `shared/bridge.{js,d.ts}`: `reactionEmoji`, `reactionCount`, `cleanText` keeps joined emoji, `m.sticker` in `matrixToRadica`.
- [x] [core] core-2 (after: core-1): `bridge-matrix/src/relay.js`: state fields in `normalizeState` / `roomState` with their comment, pruning, `takeReactions`, `planReactions`, `selectReactions`; share the "deleted" logic of `selectOutbound`.
- [x] [core] core-3 (after: core-1): `bridge-matrix/src/matrix.js`: sync filter with `m.reaction`, `m.sticker` and limit 100; client `react`.
  > note: `reactSeq` grows only when a reaction was removed, not on every success: else a success on one message would change the `txn` of a retry on another. Matrix sends additions before removals for the same reason.
- [x] [core] core-4 (after: core-1): `bridge-telegram/src/telegram.js`: `message_reaction` in `allowed_updates` and `updatesToRooms` (`user` or `actor_chat`, bots ignored, only `type: "emoji"`), `TELEGRAM_NET.reaction` / `pickReactions`, client `react`, `sendText` / `sendPhoto` return `<chat>:<message_id>`.
- [x] [core] core-5 (after: core-2, core-3, core-4): `bridge-matrix/src/main.js`: `MATRIX_NET.reaction` / `pickReactions`, keep `out`, `takeReactions` in `pullMatrix`, the two reaction steps at the end of `tick`.
- [x] [core] core-6 (after: core-1): `ui/src/{logfold,types,bridge}.ts`: `foldChat` with any single emoji and `reactionCounts`; `reactionTotal`.
- [x] [ui] ui-1 (after: core-6): `ui/src/messengerChat.ts`: pills from `reactionEmoji` and `reactionTotal`, 20 at most, title with `bridgeDisplayName` and the count. Picker unchanged.
  > fixed: the row wraps (checked with 20 emoji at 390 and 1280 px, none cut). Was: `.rm-reactions-row` (`ui/src/messengerChat.css:1381`) never wraps and the thread has `overflow-x: hidden`. With 20 emoji, 14 pills are out of reach at 390 px (7 at 1280). On one's own messages the row grows to the left, so the **most used** ones are cut (first cut: 😀30; 13 of 20 at 390 px). Starts at about 7 emoji on a phone. Counts, titles, order and the 20 cap are right.
- [x] [ui] ui-2: `ui/src/updates.ts` entry; guide section "Bridge a group to Matrix or Telegram" in `ui/index.html` and the 5 `locales/*/guide.ts`; both READMEs (Telegram: the bot must be a group admin to see reactions, shows one reaction per message, from Telegram's list; custom emoji ignored; counts are public in the group's log).
- [x] [test] test-1 (after: core-6): `ui/tests/{bridgeRelay,logfold,roomBridge}.test.ts`: the 16 spellings with and without U+FE0F, joined and toned emoji, flags, keycaps, text and two emoji refused; U+200D kept only inside an emoji; stickers, redacted one included; `n` from a bridge, from a member, malformed; forged `reactionCounts`; `CHAT_REACTIONS` entries fold as before.
  > ui: one guide string was added in all 5 locales: `ui/tests/i18nBuild.test.ts:25` must expect 297 guide keys, not 296. `ui/tests/logfold.test.ts:258` still expects the old closed emoji set (💩 is now a valid reaction).
- [x] [test] test-2 (after: core-5): `bridge-*/src/*.test.js`, and update the old assertions (bare message id, `allowed_updates`, sync filter).
  - In: add, change, remove, redaction by event; reaction to a queued message and to one the bridge posted; message deleted or evicted; `reacts` over its cap publishes no removal; 501st pair; slot reuse; crash after an append.
  - Out: on/off/on gives a new txn, a retry the same one; member kicked; entry evicted; reactions before `reactFloor`; 400 not retried, 5xx retried; message id `__proto__`; Telegram mapping, ties and top change.
  - Loop: both bridges on one group, a reaction put and removed on each side leaves nothing behind; old `bridge.json`; a failing or limited reaction delays no message.
- [x] [test] test-3 (after: ui-1, ui-2, test-1, test-2): `npm test`, `npm run build`, both bridges' `npm test`; `CHANGELOG.md`, `docs/FEATURES.md`, `docs/ECOSYSTEM.md`. Real Telegram group and Matrix room: note here if not tried.
  > Done: all suites and the build pass, docs written. Real Telegram group and Matrix room: not tried. Known, rare: a Matrix reaction whose answer is lost just before another message loses one is retried with a new transaction id, and the bot's reaction may then stay.
