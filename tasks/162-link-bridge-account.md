# TASK-162: Link a Telegram or Matrix account to a Radica account

## Reality check (2026-12-30)
Not shipped; nothing in `git log`, `updates.ts` or the code does this. No contract change needed. No product question blocks the build. Limits and corrections:
- **The external side rests on the bridge's word.** The member's signature proves the Radica side to everyone. That the code came from the right Telegram/Matrix account is seen only by the bridge
  (and, on Matrix, vouched for by the sender's homeserver). A dishonest bridge can attribute lines to members who asked *that bridge* for a link, and to nobody else. So "via ..." always stays visible.
- **Expiry and one-time use are enforced by the bridge**, not by clients: an entry `ts` is chosen by its author. No rule may rely on an entry `ts` (backdating); the signed `exp` is used.
- **A hash of the code alone is unsafe.** A second member could read the code in the outside group, publish a request with its hash, and win if the bridge reads that request first: the victim's account
  would be linked to them. The hash is bound to member, bridge and room, and the pasted line carries part of that hash, so the line itself says which request it serves.
- **"Whoever copies it gets nothing" needs ordering.** It holds because the bridge takes code lines in network order. After a gap (`limited` Matrix sync, bridge inactive in the room) the first line seen
  may be the copy, so requests made before the gap are refused.
- **Log caps**: 64 KB per entry and 2,000 entries per author in `room/`. A bridge writes one entry per relayed line, so its confirmation would be evicted. It is one replaceable slot, rewritten when missing.
  The member's request can be evicted too: the client renews it.
- **Who can read**: `room/<id>` metadata is clear to anyone knowing the room id (current and former members, invite links, and everybody for a room listed publicly). "Group members only" would be false text.
- **Badges cannot use the `poh` log**: `foldPohProofs` takes each author's latest entry of any type, so in old clients a new type there would erase the GitHub/Google badge. A separate shared log is needed;
  a room log is no use either, profile visitors do not have it.
- **Requirements 4 and 5 meet on Matrix**: there the shown name *is* the external id. So requirement 4 has one exception: with the second choice on, the username or Matrix id is public, in clear, in both logs.
- **Usernames change hands** on Telegram. A shown username means "checked on <date>", and the profile must say so.
- **Phishing is possible**: someone can be tricked into sending another member's code. Hence two small additions to the spec: the bridge answers in the outside group, and that account can send `radica-unlink`.
- **Third-party and old bridges** (e.g. maplesyrup) would relay the code in clear. The button appears only for a bridge that announces support.
- Room key rotation does not touch links (this metadata is not sealed). A new bridge key is a new bridge: people link again, and the pinned key needs an app release.

## Context & Goal
Scobru (2026-12-30): let a person link their Telegram profile to their Radica account, the same for Matrix, and show a linked account on the Radica profile.
Today a bridged line shows only the name typed on the other network, which anyone can copy.

## Requirements
1. **Linking, same flow on both networks.** In a bridged group (Info), a member presses "Link my Telegram / Matrix account". Radica makes a random one-time
   code and publishes a request in the room log signed by the member (only a hash of the code, the bridge key, an expiry of about 10 minutes). The member sends the code from
   their Telegram/Matrix account in the bridged group. The bridge matches it, stores the link, never relays that line, and publishes a signed confirmation.
   Both sides are proven: Radica by the signature, the other network by the sender id. No private chat with the bot: Matrix direct chats are
   often end-to-end encrypted and the bridge cannot read them, and one flow is less code.
2. A code works once, only in that room, only before expiry. Someone who copies it from the group afterwards gets nothing. One external account links to one Radica key at most.
3. Later lines from that external account show in the Radica room with the member's Radica name and avatar, always with "via Telegram" / "via Matrix". Accept it only when the
   sender is a bridge of the room and the named member has a valid link request of their own to that bridge and has not unlinked. Old clients keep showing the plain relay line.
4. **The external id never goes in a log.** It stays in the bridge's state file. The fact that a member is linked is visible to who can read the log: say so before linking.
5. **Profile badge** (Telegram / Matrix), next to GitHub and Google. Off by default: the person turns it on while linking, with a second choice, also off, to show the public
   username / Matrix id. A badge counts only when signed by a bridge key pinned in Radica (like `RECEIPT_ISSUERS`): anyone can run a bridge and could vouch for anything.
   The pinned list ships filled with Scobru's two bridges (2026-12-30), each key vouching for its own network only: Matrix
   `9ce92944af4b0aec84c6f5b6262d6bd03b43639f6c9a1f66ccd1f5e1ea268be0`, Telegram `5efefe9c0764923f9ebddb74ef09d435dc65ce37592494272a666630b40a1ba5`.
   In a group whose bridge is not pinned the badge choice is hidden.
6. **Unlink** by the person at any time: names go back to the plain relay form, badge and username disappear from the profile. Say plainly that signed entries already on the network cannot be erased for sure.
7. Hide, Block and Report on a linked member's lines act on that member as well as on the bridge line. Bad-word masking stays. A member removed from the room is no longer shown as linked there.
8. **Both bridges in one group** (production: both serve the same two groups). The member chooses which network to link, one link per network. A code line is never
   relayed or cross-relayed. A linked line that the other bridge forwards keeps the plain `<name> (<Net>)` form there.
9. Interface text in all locales, The Guide, both bridge READMEs, tests.

Out of scope: Telegram moderation (next task), several groups sharing one link, posting on the other network under the person's own account.

## Status
🟢 DONE (2026-12-30)

## Plan

### Wire format (clear JSON, all in `room/<id>` unless said; no contract or `legacy.ts` change)
| Entry | Author, slot | Body |
|---|---|---|
| Request / unlink | member, one per bridge | `{type:"bridge_link", roomId, bridge, h, exp, badge?:true, user?:true}`; unlink is the same slot with `h:""` |
| Confirmation | bridge, one per room | `{type:"bridge_links", roomId, net, links:{[member]:{h, badge?}}}`; written even when `links` is empty: it announces support and the network |
| Linked line | bridge | today's `chat` entry, relay text unchanged, plus `message.linked = <member pk>`. Covered by the log entry signature, not by `message.sig` |
| Badge | member, one per network, shared log `bridge-badges` | `{type:"bridge_badge", net, badge:{acct, user, ts, sig}}`; removal is `badge:null, after:<ts of the removed badge>` |
| Badge revocation | bridge, one per `acct`, same log | same shape, signed over the bridge's own key as member |

- Secret: 16 random bytes `r`, hex. `h = sha256(lp("radica/bridge-link/v1", [roomId, bridge, member, r]))`. Line to paste: `radica-link <r><first 16 hex of h>` (48 hex). 128 bits: no brute force from the public hash.
- `exp` = now + 10 min, set by the client; the bridge accepts only `now <= exp <= now + 20 min` (10 min clock tolerance).
- `badge.sig` = bridge key over `lp("radica/bridge-badge/v1", [member, net, acct, user, ts])`. `acct` = first 32 hex of `HMAC-SHA256(bridge seed, "radica/bridge-acct/v1|<net>|<external id>")`: an opaque name, it lets
  clients see that two badges are the same account without exposing the id. `user` is `""` unless the member chose to show it.
- **Old clients and records**: unknown entry types are ignored by `foldRoom`/`foldChat`, and `message.linked` is ignored, so the plain relay line stays. Old relay lines have no `linked` and render as today.
- New state slots `bridge_link` (subject: bridge) and `bridge_badge` (subject: net) in `STATE_SUBJECT`; the bridge uses `signStateEntry`.

### Rules
**Client: a link is live** when the bridge is in `room.bridges`, the member is in `room.members` and is not a bridge, the member's newest request to that bridge has `h !== ""`, and that bridge's newest `bridge_links` lists
the member with the same `h`. One shared fold decides it, used by UI and bridge. `getPrivateRoomChatMessages` deletes `linked` from any message whose sender does not have a live link with that member, so all later code
(thread, inbox, notifications, moderation) can trust the field. Removing the member or the bridge ends it at once; unlinking changes past lines too.

**Bridge**
1. A line matching `/radica-(un)?link/i` is never relayed, in either direction, valid or not, whichever bridge it was meant for. It never enters the Radica log, so it cannot be cross-relayed. The other network's bridge drops it too: `h` is bound to one bridge.
   The client also refuses to send such a code into a Radica room.
2. Code lines are kept in arrival order in the room state (at most 50, new ones refused when full, dropped after 20 min) and tried after each room log read, so a line may arrive before its request.
3. Match: a current member's newest request to this bridge, recomputed `h` equal, prefix equal, `exp` valid, `h` not already used by that member, `exp - 10 min` later than the room's last gap. First match in order wins.
4. The last used `h` per member is kept for good, also after an unlink. A renewed request keeps its original `exp`, so an old code never comes back to life.
5. One external id, one Radica key: a new link removes that id from any other member, in every room of this bridge. A new link by the same member replaces the old one.
6. Refused senders: Telegram `sender_chat` (anonymous admins and channels share one id), bots, the bridge itself, Matrix edits and notices.
7. The link goes when the member's newest request has another `h` (unlink or new request), or the linked account sends `radica-unlink`. A missing request (evicted) or a member who left does not delete it: clients already ignore it.
8. After a link it writes in the outside group, best effort: `<external name> is now linked to <Radica name> (<first 8 of key>) in Radica. Not you? Send radica-unlink here.`
9. A badge is signed only if the request asks for it. Whenever a link with a badge ends or moves, a revocation (newer `ts`) is queued in the state file and published. Badge timestamps only grow.
10. Desired `bridge_links` is compared with its newest own entry at every tick; appended when missing or different, with `ts` above the previous one. New links are refused when the body would pass 60 KB (`shortcut:` comment; about 140 members with a badge).
11. Queue items keep the external id, and `linked` is decided when the line is appended.

**Badges**: signature checked against `BRIDGE_ISSUERS[net]` over the entry's own author, memoised like `verifiedPohBadgesByAuthor`. For each `(net, acct)` the newest valid `ts` wins, including a revocation; the winner shows a badge.
`user` must match the network's username format, else it is dropped. A member copying someone's badge entry fails the author check. The client publishes the badge from the confirmation while the link is live and its `ts` is above my slot's
(`after` included). Unlink withdraws it; it can also be removed from Identity, without the group. A badge says "owns this account", so leaving a group does not remove it. It gives no trust weight and does not count as a human proof.

**Renewal**: when a room is refreshed and my live request is older than 7 days, the client appends the same body again (`shortcut:` more than 2,000 own entries within 7 days drops the link; link again).

### Moderation (all 3 layers)
1. Bad-word masking stays on relay name and text (`maskedRelay`). The Radica display name follows its existing path. No new image input; usernames are format-checked.
2. `isRoomMessageHidden` also checks the linked member: hidden or blocked author, `<member>:<msgId>` reported or held. Lines linked to the reader stay visible to them. Hidden authors' profile pages behave as today.
3. Report on a linked line writes both `<bridge>:<msgId>` and `<member>:<msgId>`. "Hide author" hides the member; "Hide bridge" stays separate, because it hides everybody relayed. Block is reached through the member's profile, now openable from the line.

### Cross relay
`selectOutbound`/`crossRelay` do not change: the other bridge forwards `<external name> (Telegram): text` from the plain relay text. This is the safe degradation: it makes no identity claim and needs no trust between bridges.
Radica shows only the original line, linked. Each network has its own request, code and badge.

### Files
- core: `shared/{bridge,roomFold,protocol}.{js,d.ts}`; `bridge-matrix/src/{main,relay}.js`, `bridge-telegram/src/telegram.js`, both READMEs; `ui/src/{bridge,logfold,privateRooms,freenet,types,stateBackup}.ts`.
- ui: `ui/src/{messengerChat,messengerDrawer,chatGlue,badges,icons,main,updates}.ts`, `ui/src/locales/*`, `ui/index.html`, CSS.
- `CONTEXT.md` terms added: Account link, Link code, Bridge badge.
- Release: both production bridges must be redeployed; until then no link button shows.

## Tasks
- [x] [core] core-1: `shared/`: `bridgeLinkMessage`, `bridgeBadgeMessage`, `BRIDGE_ISSUERS` (`{matrix, telegram}`), link-line pattern and parser, `foldBridgeLinks(entries, room)` (newest requests, network and live links per bridge), all `.d.ts`
- [x] [core] core-2 (after: core-1): `bridge-matrix/src/relay.js`: state (`links`, `used`, `codes`, last gap, pending revocations; all kept by `normalizeState`), code matching, relink/unlink rules, desired `bridge_links` body; pure functions, `now` passed in
- [x] [core] core-3 (after: core-2): `bridge-matrix/src/main.js`, `bridge-telegram/src/telegram.js`: detect and drop code lines both ways, gap marks, publish slot/badge/revocation, `message.linked` on append, answer in the outside group, Telegram username and `sender_chat`/bot flags
- [x] [core] core-4 (after: core-1): `ui/src`: `bridge.ts` (code creation, `linked` in `isRoomMessageHidden`, badge verify), `types.ts`, state slots, `privateRooms.ts`/`freenet.ts` (request, unlink, renew, strip untrusted `linked`, refuse sending a code, read/publish/withdraw `bridge-badges`, load it in `connectSocial`), `stateBackup.ts` shared log
- [x] [core] core-5 (after: core-3): both bridge READMEs: linking, what is stored in `bridge.json` (external ids, back it up, keep it private), `radica-unlink`, redeploy note
- [x] [ui] ui-1 (after: core-4): Info, "Linked accounts": one row per supporting bridge with its network, Link / Unlink, waiting and expired states, Copy line. Text before linking says who can see the link, that the outside group sees it too, that the line goes only in that group, that signed entries cannot surely be erased. Badge and username choices, both off, only for a pinned bridge of that network
  > builder: `freenet.startBridgeLink` returns the line once and nothing stores it: keep it in the drawer state for "waiting" and Copy. `sendPrivateRoomChatMessage` / `editChatMessage` throw a plain English error on a link code (a new `t()` needs the 5 locales): check `linkCodes(text).length` from `shared/bridge.js` first and show a translated toast.
- [x] [ui] ui-2 (after: core-4): linked lines: member name, avatar, profile opening, "via ..." always, quotes and pinned message too; never shown as my own message (no edit/delete); Hide author and double Report (`chatGlue.ts`)
  > builder: `messengerInbox.ts` filters previews with `isRoomContentHidden(room, sender, id)` (built in `chatGlue.ts`), which drops `linked`: pass it on, or a hidden member's linked line still shows in the chat list. `freenet.visibleChat` already strips untrusted `linked`.
- [x] [ui] ui-3 (after: core-4): Telegram / Matrix badges beside GitHub and Google (`badges.ts`, `main.ts`, icons); username with "checked on <date>" on the profile only; Remove in Identity
- [x] [ui] ui-4 (after: ui-1, ui-2, ui-3): all 5 locales, The Guide (bridge section), `updates.ts`
- [x] [test] test-1 (after: core-1, core-4): `ui/tests/bridgeLink.test.ts`: live-link rule (pending, unlinked, other bridge, kicked member, kicked bridge, member posing as bridge, forged `linked` on a normal message, old lines), slots, hide/report on both, renewal keeps `exp`, badges (wrong network key, copied entry, newer owner wins, revocation, removed badge not republished, bad username), GitHub/Google badges unaffected
- [x] [test] test-2 (after: core-3): bridge tests in `bridge-matrix` and `bridge-telegram`: replayed code, copy by a second account, second member with a hash of the same secret, expired/far-future `exp`, line before request, gap then copy, full code list, relink across rooms, `radica-unlink`, evicted slot rewritten, restart keeps used codes, `sender_chat` refused, malformed code not relayed, no external id in any appended entry, both bridges in one room (code not cross-relayed, linked line forwarded plain)
  > builder: smoke checks already in `bridge-matrix/src/{relay,main}.test.js` ("account link"): used-up codes (refused sender, edit, far-future `exp`, full list), restart, one full link and unlink run.
- [x] [test] test-3 (after: all): `npm test`, `npm run build`, both bridge test suites, attester tests; `CHANGELOG.md`, `docs/FEATURES.md`; close the spec
  > tester (2026-12-30): each security rule was removed once in a copy (61 changes): every one makes a test fail. Added `ui/e2e/bridge-link.spec.ts` (linked line, Report and Hide author, Info).
  > tester: one attester test, `imageScan.native.test.js`, fails here only because huggingface is blocked. Not run: a real Telegram group or Matrix homeserver, and the headless testnet.
  > note, known limits: a code pasted by mistake in the *other* network's group can be copied from there to the right one while it is valid; a code first shown in a Telegram photo caption or in a Telegram edit is not seen by the bridge, so it is not used up. In both, `radica-unlink` or Unlink ends the wrong link.
  > note, not from this task: `LogStore.take` (`ui/src/logStore.ts`) can drop an entry appended while it is checking signatures, for good if sending that entry also fails. It needs its own task.
  > note, not from this task: an open group is redrawn from the room it was opened with (`ui/src/main.ts`, `syncBody`: `selectPrivateRoom(activeChatPrivateRoom, true)`), so a bridge or member added meanwhile, and its "Linked accounts" row, show only after opening the group again. Removals do show at once. This is what made "two bridges added, one kept" look like lost data: both are stored.
