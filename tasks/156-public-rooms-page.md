# TASK-156: Rooms page: every publicly shared room in one place

## Reality check (2026-12-29)
Nothing of this page exists yet; the parts it needs do. No product question is open. What the code says:

- **Creator check.** `foldRoom` alone cannot do it. The log contract refuses only future dates, so anyone can add a descriptor naming themselves creator, dated 1. Run on `shared/roomFold.js` with a real creator A and a backdated impostor B: no `expectedCreator` gives B, `expectedCreator: B` (the poster) gives B, only `expectedCreator: A` gives A. So neither call proves who made the room.
  **Rule: collect every author of a self-signed descriptor for that room id in the log. Exactly one author, and it is the sharer: verified. Two or more: disputed, not listed.** Then fold with `expectedCreator` = that author.
  - Appending or backdating a descriptor can therefore only take a room off the page (cost: one small proof of work), never list it under the impostor.
  - Left over: the impostor is the only author when the real descriptor is missing from the current log: evicted by flooding (10,000 entries) or by its own author's 2,000-entry cap, still in the pre-v2 format log v4 refuses, or not carried over yet after the 2026-12-30 migration. The impostor needs the link, so already has the key; what is lost is the creator's consent to the listing. Closing this needs a room id bound to its creator (a format change, excluded by requirement 10).
- **Reading without side effects.** `refreshLog("room/<id>")` is not usable: it subscribes, stores `freenet_log_…`, writes `freenet_chat_…`, adds the room to the stored room list and to the node (`applyLog` → `mergeFoldedRoom`), and may push old generations. `getPrivateRooms` hides non-member rooms, so nothing would show, but it all stays. `net.getRawWithKey(key, undefined, false)` is a plain GET: no subscription, store or push.
- **Stale key.** Yes: a kick replaces `name_encrypted` with one sealed by the new key, and AES-GCM fails with the old one. Exception: a kick from an old client carries no new name, so the stale link still passes. Show the decrypted name, never the link's `name`. `decryptWithSymmetricKey` returns its input when it does not start with `sym:` and a placeholder on failure: both must count as "does not open".
- **Reports.** A target is a free string `<64-hex key>:<id>` (`isQueueTarget`); stations and releases already use ids that are not posts. Nothing exists for a bio, and communities are hidden with `hide_community`. One target covers all three sources: `<creator>:<room id>`, through `reportContentTarget(creator, roomId, { label })`.
- **Bios.** `getFeed` and `peerPosts` both start a refresh, and `knownPeers` drops the bio. `FeedStore` already hands every verified profile it reads to `onPeerProfile`: keeping the bio there costs no read.
- **Community descriptions** can be edited by moderators, and the fold does not say who wrote the text. "Creator of the community = creator of the room" would let a moderator list the founder's room, against the consent rule: the fold must keep the founder's own text.
- **Messenger app** hides the whole rail and loads no timeline: Rooms is not offered there, like Tube.

## Context & Goal
Requested by Scobru (2026-12-29): a page called **Rooms** that collects the private rooms and broadcast channels whose invite was shared publicly, so a user can see all the "public" rooms in one place and join. Today such a room is found only by meeting the post, profile or community that carries its link.

An invite link (`#join_room=…&key=…&name=…&creator=…`, `buildPrivateRoomInviteLink`) carries the room key: whoever reads it can already join. The page grants no new access, but a list makes a room much easier to find than one post.

## Requirements
1. Sources, all already public and already read by the app: post captions (the current edit, not the original), community descriptions, profile bios. Never chats, DMs, comments in private rooms, or my own unshared rooms.
2. **Consent rule** (decided by Scobru, 2026-12-29): a room is listed only when its **creator** shared the invite: the signed author of the post / bio, or the creator of the community, is the room's creator.
   - The `creator` in a link is only what the poster claims, and a room id is random (not derived from the creator). Check it against the room's own signed log (`room/<id>`, `foldRoom`) before listing. A link that cannot be verified is not listed.
   - A link whose key no longer opens the room (rotated after a kick) should not be listed, if this can be told cheaply from the same log.
3. One card per room (deduplicated by room id): name, group or channel, who shared it and where (post / profile / community, opens it), Join, or Open when I am already in it. Joining uses the existing path (`handleJoinFromInviteUrl` / `joinPrivateRoomFromInvite`). Nothing is joined or announced by only looking at the page.
4. Search by name; All / Groups / Channels filter. Clear empty state.
5. Removing the post, bio link or community link removes the room from the page.
6. Moderation, all 3 layers (AGENTS.md): hidden authors, reported and AI-held posts dropped (authors still see their own), names go through `maskBadWords`, Report and Hide Author on each card.
7. Never put the invite link or key in the page URL, logs or a `title`. Retired River invites are ignored.
8. Page route `#page=rooms`, rail button, reachable on phone and in Messenger where other rail pages are. Guests can look; joining asks for an identity.
9. All visible text through `t()` with entries in it, de, es, fr, pt.
10. No contract, wire format or invite link change. Number of log reads bounded (cap and reuse).

## Constraints
- Built on PR 594's branch (feed v5 / log v4); merges after it. Do not edit 594's branch.
- Reuse the Tube page pattern (`tubePage.ts`, rail page, `pageHash.ts`), existing card and filter classes.

## Status
🟢 DONE (2026-12-29)

## Plan

### Files
| File | Change |
|---|---|
| `ui/src/publicRooms.ts` (new, pure) | `collectRoomShares(...)`, `foldPublicRoom(entries, roomId)`, `openRoomName(keyHex, name_encrypted)` |
| `ui/src/roomsPage.ts` (new) | `createRoomsPage(deps)`, on the model of `tubePage.ts`; owns the read queue and cache |
| `ui/src/nativeRooms.ts` | `roomInvitesIn(text)`: every native invite in a text (`ROOM_INVITE_TOKEN_RE` + `parseRoomInviteParams`), with its link; River ones skipped |
| `ui/src/logStore.ts` | the entry checks inside `take` become a method that `take` and the new read share |
| `ui/src/freenet.ts` | `peekRoomLog(roomId)`; `peerBios` map filled in `onPeerProfile` before its early return (empty bio deletes) |
| `ui/src/logfold.ts`, `types.ts` | `Community.creator_description?`: the last description the founder published (set on create and on the founder's edits) |
| `ui/src/pageHash.ts` | `"rooms"` in `PAGE_NAMES` |
| `ui/index.html`, `ui/src/main.ts`, `ui/src/styles/16-reels-boards.css`, `ui/src/locales/*`, `ui/src/updates.ts` | page, wiring, text |

### Data flow
1. **Collect** (pure, on each render): post captions (`postEdit` first) from `knownPosts()`, `peerBios`, descriptions from `loadCommunities()` whose link is also in `creator_description`. A share is `{ roomId, keyHex, link, sharer, source: post | profile | community, sourceId, ts }`. Kept only when the sharer is a 64-hex key, the link's `creator` equals the sharer, and the room id matches `/^privroom_\w{1,80}$/` (it becomes a log name). Newest first; bios and communities use their own update/creation time.
2. **Read** (page, only while open): `peekRoomLog` per room id not in the cache. At most 40 rooms per opening, 10 per sharer, 3 at a time, 10 s each, background queue. The verdict per room id (`{ creator, name_encrypted, is_channel } | null`) stays in memory for 10 minutes; a failed read is not cached. Never written to storage.
   - `peekRoomLog` checks signatures only on room control entries (`private_room`, `room_invite`, `room_*`), not on messages, and gives up above 8 MB or 2,000 control entries.
3. **Decide**: verified creator equals the sharer, and the link's key opens the current name. First share per room that passes gives the card. Group or channel comes from the descriptor, not the link.
4. **Join** goes through `handleJoinFromInviteUrl(link)`, after `requireIdentity`; Open when `allPrivateRooms` has the room. Links stay in memory: cards carry an index, never the link, the key or a `title` with them.

No signed message, contract, storage key or link format changes, so old records are read as today.

### Moderation
1. On device: the decrypted name goes through `maskText` (reader's `maskBadWords`), then `escapeHtml`. Room avatars are not shown, so there is no unchecked image. Nothing is uploaded.
2. Curators and AI: drop a share when its sharer is hidden, its post is hidden (`policy.isPostHidden` with `checkCommunity`, or removed by the community's moderators), its community is hidden, or `<creator>:<room id>` is reported. My own shares stay.
3. Manual: Report and Hide author on each card. `showMyPost` with a `privroom_…` id opens the author's profile, so a moderator's **View post** and the report notification lead somewhere.

### Limits accepted
- Only what this device has read this session is searched, as in Tube: the page is not a network-wide directory.
- Rooms with a pre-v2 descriptor, or whose log was not carried over yet, are missing until a member opens Radica (or the creator republishes the room).
- Text a moderator writes in a community never lists a room, even a genuine one of the founder's.

### Order
After PR 594 merges and the 2026-12-30 migration is done: it reads log v4 and adds nothing to the migration itself.

## Tasks
- [x] [core] core-1: `peekRoomLog`, shared entry checks in `logStore.ts`, `peerBios`, `creator_description`, `"rooms"` in `pageHash.ts` (`freenet.ts`, `logStore.ts`, `logfold.ts`, `types.ts`, `pageHash.ts`)
- [x] [core] core-2: `roomInvitesIn` in `nativeRooms.ts` and the pure `publicRooms.ts` (collect, single-creator rule, key check, caps)
- [x] [ui] ui-1: `roomsPage.ts`, `#rooms-modal` and rail button in `index.html` (in **More**, after Communities), wiring in `main.ts` (`railPages`, `railPageNames`, render while open, join/open, sharer links, `showMyPost` guard), CSS reusing the Tube and articles filter classes (after: core-1, core-2)
- [x] [ui] ui-2: `#guide-modal` section, `updates.ts` entry, it/de/es/fr/pt texts (after: ui-1)
- [x] [test] test-1: `publicRooms.test.ts` (backdated and appended impostor, two creators, moderator-edited community, stale key, plain-text `name_encrypted`, bad room id, dedupe, caps, removed or edited post), `roomsPage.test.ts` (moderation, own shares, no key or link in the markup, guest join), additions to `nativeRooms`, `logStore`, `logfold`, `pageHash` tests; `peekRoomLog` leaves storage, subscriptions and room list unchanged; `npm test`, `npm run build`; `CHANGELOG.md`, `docs/FEATURES.md`; close the spec (after: ui-2)
