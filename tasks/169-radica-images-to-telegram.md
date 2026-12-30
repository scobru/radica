# TASK-169: Radica images shown in the bridged Telegram group

## Reality check (2026-12-30)
Nothing of this exists yet and the goal holds: bridge only, no contract, wire or UI logic change. Both bridge suites pass today (Matrix 92 tests, Telegram 70). Corrections, already applied to the requirements below:
- **The caption must be checked where the tag was cut out.** `radica-[radica-cm1:img:...]link <code>` is not a link line today, but becomes one when the tag is removed. So the tag is replaced with a space, never deleted.
- **A held image would make the room key stale.** `drainQueue` uses the key `refreshRooms` read before `pushRadica`; with slow images between the two, a member removed meanwhile could read what is appended. The tick reads the rooms again after a slow push.
- **"Retried for a bounded time" must be bounded per group, not per image.** Twenty tags with an invented hash would otherwise each hold the group for the whole time.
- **A slow upload could block the group for good.** Today every error except 400 and 413 is retried without end. For a photo that needs its own cap (3), then the text line.
- **"Never repeated" cannot be promised for a lost answer.** When Telegram takes the photo but the answer is lost, the whole message is sent again, as with text today (README, Limits). With the cap: at most 3 photos and the text line.

Confirmed:
- **What Radica sends**: `prepareChatImageFile` always re-encodes on a canvas, at most 1280 px and 768 KB sealed: still WebP, or JPEG where the browser cannot write WebP. Text is `caption\n[tag]`. An image is never a chunked manifest; a hand-made one decrypts to something `stillMime` refuses.
- **Telegram limits** (from memory: `core.telegram.org` is blocked here): caption 1024 characters, photo 10 MB, width + height at most 10000, ratio at most 20. Only the ratio can be broken by a normal image (a long thin screenshot). Telegram answers 400, which already means the text line, so there is no check of our own. The size in the tag is written by the sender and is not used.
- **Loops**: `getUpdates` does not return the bot's own messages, and `TELEGRAM_NET.toRadica` drops `sender === botId` anyway, before `imageOf` is read. The other way, `selectOutbound` skips this bridge's own Radica messages. Another bridge's lines have `bridged: true`: always text.
- **Restart**: `cursor` and `seen` are saved after each message, `imageRuns` before each scan. A held image is simply still unsent, so nothing new goes into `bridge.json`.
- **A get that is given up is harmless**: `freenet-stdlib` matches answers by contract key.
- **BLAKE3** cannot be imported from `bridge-telegram/` (packages resolve only under `attester/`): `imageScan.js` exports a helper.

**Not proven, so avoided**: Chrome's images are WebP, and nothing confirms that `sendPhoto` takes a WebP upload. Whatever is not a JPEG is converted to JPEG with `sharp`, before the scan (transparency becomes white). A real `sendPhoto` is still to be tried live (test-3).

## Context & Goal
TASK-168 (PR 620, this branch is stacked on it) shows Telegram stickers and photos in Radica. The other way still gives `[media, open in Radica]`.
An image sent in the Radica group must show as a photo in the bridged Telegram group, with only a Telegram bridge redeploy (no contract, wire or UI logic change).
The idea and the two-way design come from Cyber Circuit's pull request on Radica's Hive repository (branch `feat/telegram-bridge-stickers-images`); credit them in `CHANGELOG.md` and `updates.ts`. That code is not copied: it is based on an older master and has no explicit-content check.

## Requirements
1. The first `[radica-cm1:img:...]` attachment of a group member's message arrives as a Telegram photo captioned `Name: text` (`Name` alone when there is no text). The name is in the same request as the photo.
2. **One Telegram request per Radica message**, so a retry can never repeat a half that already went out (in the Hive version a sticker is sent first and its author after; a failure between the two repeats the sticker). If Telegram's answer is lost the whole message may repeat, as text does today. Further attachments in the same message stay `[media, open in Radica]` in the caption.
3. The bridge scans the image first with the scanner of TASK-168, same limit, same accepted formats (still JPEG, WebP, PNG), and sends exactly the bytes it scanned: a WebP or PNG is converted to JPEG first, and the JPEG is what is scanned and sent. Fails closed (a failed conversion too): the text line of today.
4. The sealed bytes are checked: BLAKE3 equals the hash in the tag, AES-GCM opens with its key, at most 768 KB sealed. Never trust the sender's MIME.
5. Text never waits long for an image: a group waits for missing images at most 60 s in any 10 minutes, then the text line of today goes out. A photo that fails 3 times (network, 5xx) becomes that line too; a 429 is waited for and does not count. A refused photo (400, 413) falls back to that same text line, not to silence. A native crash of the scanner must not become a restart loop (reuse `imageRuns`).
6. A caption over Telegram's 1024 characters: the whole message goes out as today's text line, with no photo. No text is lost and it is still one request.
7. Unchanged: link lines are never relayed, `TELEGRAM_MAX_PER_MIN`, deleted messages, `crossRelay` lines (they stay text), the Matrix bridge, bot token never in a log or an error.
8. `IMAGE_SCAN=0` turns this off too.

Out of scope: real Telegram stickers (`sendSticker` has no caption, see 2), image conversion in WASM or from Telegram to Radica, videos, voice notes, files, GIF animation, images to Matrix.

## Status
🟢 DONE (2026-12-30), except test-3: not tried on a real Telegram group yet

## Plan

**No contract, wire, state file or UI logic change.** Old records are read as they are, `legacy.ts` does not change. The Matrix bridge passes no `images`, so none of the new code runs there.

**`bridge-telegram/src/images.js`**: `createImages` returns two more functions, next to `cached` and `make`.
- `find(text)`: the first image tag, `{hash, key, rest}`, or null. Case-insensitive, 64-hex hash and key; `rest` = the text with that one tag replaced by a space.
- `open({hash, key}, get)`: a Buffer to send, `""` = refused, `null` = not on the node yet. In order: `loadScan()` (none = `""`); `get(hash)` with a 10 s limit (nothing, late or an error = `null`); size over 28 bytes and at most `MAX_IMAGE_BYTES`; BLAKE3; AES-256-GCM; `stillMime`; when not a JPEG, `toJpeg` (a failure = `""`); scan of the resulting JPEG with the 30 s limit; score `>= 0` and `< NSFW_BLOCK`. Any other failure of the bytes is `""`. A scanner error throws.
- Shared with `make`: `stillMime` and one `allowed(bytes, scan)` that holds the scan, its limit and the score test. `withLimit` takes the milliseconds.

**`bridge-telegram/src/telegram.js`**: `sendPhoto(chatId, bytes, caption)`, multipart `FormData` through the existing `call` (which sends a `FormData` as it is, without the JSON header), so 429 waiting, error shape and token scrubbing are the same. No `parse_mode`.

**`bridge-matrix/src/main.js`**
- `guarded(fn)`, taken out of `settleImage`: `imageRuns = {n + 1, now}`, save, run, `null` in `finally`. Both directions share the count and the 24 h pause.
- `pushRadica`, once `req` (today's text line) is ready and before the `out:` token, only when `images` is set, `m.bridged` is not, and `images.find(plain)` finds a tag:
  1. Caption = `radicaToMatrix` of `rest`, or the name alone when that is null (the part of `req` before the first `:`, which a name never holds). Over 1024 (`.length`) or images paused: text line.
  2. `opened`, a Map in memory, room -> `{id, bytes, tries}`: the answer for the message being sent. A retry after a 429 or an error does not download or scan again. Removed once the message is sent or skipped.
  3. Otherwise `guarded(() => images.open(tag, (h) => logs.getMedia(api, h)))`. A throw: log, text line.
  4. `null`: `waits`, a Map in memory, room -> when the wait began. None, or older than 10 minutes: it begins now. Less than 60 s old: stop this room until the next tick. Otherwise: text line.
  5. If this room's push has taken more than `KEY_MAX_AGE_MS` when an image was opened in this pass: keep the answer in `opened` (a give-up too, as `""`) and stop the room. The next tick reads the room again, so a message deleted meanwhile is not sent, and then uses the answer at once.
- Sending: `sendPhoto` when there are bytes. 400 or 413: log, then the text line at once, with the same token. 429: next tick, not counted. Anything else: `tries + 1` and next tick; at `IMAGE_TRIES` (3) the text line. The text line keeps today's error rules. `markSent` and save once, after whichever went out.
- `tick`: with `images`, when `pushRadica` took more than `KEY_MAX_AGE_MS`, `refreshRooms(api)` again before `drainQueue`.

**`attester/src/imageScan.js`**: `export const blake3Hex`, used by its two own places too, and `export toJpeg(bytes)` (`sharp` imported when called: at most 24e6 pixels, rotated, flattened on white, quality 90). `createImages` takes `toJpeg` as an option for tests.

**Worst case**: a missing image holds only its own group's outgoing messages, for about 60 s in 10 minutes; each tick it costs the other groups at most 10 s. After that each missing image costs 10 s. A flagged image costs one scan. The first image ever may wait up to 120 s for the model, once per process.

**After a restart**: the message is still unsent, so it is opened again; `opened`, `waits` and `tries` start from zero. Three crashes in a row turn images into text for 24 h, both ways.

**Moderation, 3 layers**
1. Local: scanned on the bridge's machine before Telegram gets it, same model and 0.8 limit as uploads. The caption is relayed as text is today.
2. Curators and AI: unchanged. Reports and holds in Radica do not reach the bridge, for text or images; a message already deleted is not sent.
3. Manual: Report and Hide author stay on the message in Radica; on Telegram, its own tools. Deleting in Radica does not delete the Telegram copy, as today.

**Privacy**: from the redeploy on, Telegram receives in clear pictures that until now stayed in the group. The README, the guide and `updates.ts` must say it. `IMAGE_SCAN=0` turns it off.

**Files**: core: `attester/src/imageScan.js`, `bridge-telegram/src/{images,telegram}.js`, `bridge-matrix/src/main.js`. ui: `ui/index.html`, `ui/src/locales/{de,es,fr,it,pt}/guide.ts`, `ui/src/updates.ts`. test: `bridge-*/src/*.test.js`, `ui/tests/bridgeRelay.test.ts`, READMEs, `docs/`, `CHANGELOG.md`. `bridge-telegram/src/main.js`, `shared/bridge.js`, `relay.js`, Dockerfiles: no change.

## Tasks

- [x] [core] core-1: `attester/src/imageScan.js` `blake3Hex`; `bridge-telegram/src/images.js` `find` and `open`, sharing `stillMime` and the scan with `make`.
- [x] [core] core-2: `bridge-telegram/src/telegram.js` `sendPhoto`, and `call` accepting a `FormData`.
- [x] [core] core-3 (after: core-1, core-2): `bridge-matrix/src/main.js`: `guarded`, the photo steps in `pushRadica`, the second `refreshRooms` in `tick`; update the `images` type comment.
  > fail: a message deleted while another one's image is slow still reaches Telegram: got `eeeeeeee: deleted during the upload` and `eeeeeeee: deleted during the scan`, expected nothing.
  > `tick` reads all rooms once, then pushes; a scan or an upload in one group makes the read of the rest of that group, and of every later group, up to a minute or more old (it was milliseconds with text only).
  > `KEY_MAX_AGE_MS` stops a group only when its own image was *opened* slowly, not after a slow `sendPhoto`, and not for the other groups.
  > Repro: `cd bridge-telegram && node --test src/photos.test.js`, the `todo` test "a message deleted while another one's image is slow is not sent"; remove its `todo` once fixed.
  > note (minor, not a reason to reopen): `guarded` clears `imageRuns` in memory only, so after a tick that holds a missing image `bridge.json` keeps `n: 1` until the next tick saves. Several quick restarts, each within its first tick, count as crashes and pause images for 24 h with no crash.
  > fixed: `pushRadica` re-reads the rooms before the next group, and stops a group until the next tick, once the last read is over `KEY_MAX_AGE_MS` old; `guarded` saves after clearing `imageRuns`.
- [x] [ui] ui-1: `ui/src/updates.ts` entry: images sent in a bridged group now show as photos on Telegram, with the sender's name, checked for explicit content first; Telegram therefore receives them; whoever runs the bridge must update it; credit Cyber Circuit for the idea. Remove "Images go only from Telegram to Radica, not the other way." from the TASK-168 entry.
- [x] [ui] ui-2: guide "Bridge a group to Matrix or Telegram": replace "From Telegram, stickers and photos arrive as images; everything else is text only." with "With Telegram, stickers and photos from there arrive as images, and images sent in Radica arrive there as photos; everything else is text only." in `ui/index.html`, and in the key and the translation of the 5 `guide.ts` files.
- [x] [test] test-1 (after: core-3): unit tests.
  - `find`: no tag, upper case, voice and file tags, two images, malformed hash; a link command split around a tag is not joined.
  - `open`: a tag sealed by `make` opens to the same bytes, and those are the bytes scanned (JPEG); a real WebP with transparency is converted by `sharp` to a JPEG of the same size, and that JPEG is what is scanned and returned; a failed conversion is refused; one sealed by `sealChatMedia` opens too (in `ui/tests/`); wrong hash, wrong key, over the cap, GIF or animated with a false MIME, scores 0.79 / 0.8 / -1 / NaN, no scanner, get that is empty, late or throws.
  - `sendPhoto`: one multipart request with chat, caption and exact bytes; 429 waits; no token in a log or an error.
  - Loop: with and without caption, second attachment as placeholder, caption of 1024 and 1025, never two accepted requests for one message; missing image that appears before 60 s, and one that never does; several missing in a row wait 60 s in all, and another group goes on; 400, 413, 429, 3 network errors, with one download and one scan each; slow scan with the message deleted meanwhile (not sent), or a member removed (inbound sealed with the new key); process death in `open`, 3 times; cross-relay line, link line and bot's own photo; `images` absent; the Matrix suite unchanged.
- [x] [test] test-2 (after: core-3, ui-2): run `npm test`, `npm run build`, `npm --prefix attester test`, `npm test` in both bridges. Docs: `bridge-telegram/README.md` (intro, privacy warning, "Stickers and photos" with its "Images go one way only" line, limits, `IMAGE_SCAN` row, "Limits (v1)"), `docs/{FEATURES,ECOSYSTEM,SELF-HOSTING,STACK}.md`, `CHANGELOG.md` with the credit to Cyber Circuit; close the spec and its `ISSUES.md` row.
  > done: docs, `CHANGELOG.md`, `npm run build`, all suites (Telegram 90 pass + 1 `todo`, Matrix 92, ui 2063; attester all but `imageScan.native.test.js`, which needs `huggingface.co`, blocked here).
  > open: closing the spec and its `ISSUES.md` row, waiting for core-3.
- [ ] [test] test-3 (after: test-2): on a real Telegram group once deployed: an image sent from Chrome (WebP, converted to JPEG by the bridge) and a JPEG, with and without caption, and a very long thin image. Note in the spec if it was not done.
  > not done: no real Telegram group was available. Whether `sendPhoto` takes these uploads is known only from a fake API.
