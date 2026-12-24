# TASK-134: fediverse pictures from the bridge's copy on Freenet

## Context & Goal
Maintainer report (2026-12-24): a post by a followed Mastodon account shows "Picture not shown: it could not be checked on
this device". Every fediverse picture does. Approved fix: the bridge copies pictures to Freenet, Radica reads the copy.

## Status
🟢 DONE (2026-12-24). Shows pictures only with a fedlink bridge that makes copies (companion change in `fedlink`).

## Reality check
- freenet-core (`server/client_api.rs`) serves the app frame with `default-src <node> … blob: data:; connect-src <node> blob: data:`.
  `fetchFediMedia` is refused before any request (`network`), the score stays `null`, the gate fails closed. `<img>` is refused too:
  TASK-105's note that `img-src` is open is wrong. Reproduced in Chromium with that header: 0 requests reach the remote server.
- fedlink passes the attachment's URL on the author's server, as documented. Nothing is wrong there, but only the bridge can fetch it.

## Requirements
- `attachments[].contract` (optional): id of a contract whose state is the picture. fedlink puts it in Radica's `media-contract`
  (768 KB cap) for public notes of followed accounts.
- Radica reads it from its node and runs the same on-device check. A value that is not a contract id is ignored.
- Older bridges and notes: no `contract`, same as today.
- Moderation unchanged: layer 1 on every picture (fail closed), layers 2 and 3 work on the note.

## Tasks
- [x] [core] `fedlinkWire.ts` parses `contract`; `fediFeed.ts` validates it, `fediPictureType` types the bytes
- [x] [core] `fediGlue.ts`: `loadPicture` prefers the copy; pictures are remembered by the copy, so a copy that arrives later is tried
- [x] [ui] `fediCard.ts` hint, Settings and guide text, `updates.ts`
- [x] [test] `ui/tests/fediFeed.test.ts`; `CHANGELOG.md`, `README.md`, `CONTEXT.md`, `docs/STACK.md`

## Not done
- Avatars: still the initial. They would need the same copy for every remote actor.
- The testnet's pinned fedlink (`flake.lock`) moves once upstream has the change.
