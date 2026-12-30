# TASK-168: Telegram stickers and photos as images in Radica

## Reality check (2026-12-30)
Nothing of this exists yet; the spec holds and stays bridge only. Checked in the code (both bridge suites pass today). Corrections to the first design notes, already applied below:
- **`content.image` would be a hole.** `planInbound` is shared, and on Matrix `content` is written by the sender: anyone could send an `image` with a hand-made `fallback` tag. The image goes on the event itself and only `TELEGRAM_NET.imageOf` reads it; the Matrix net has no such function.
- **Stripping tags before `cleanText` is not enough.** `[radica-<zero-width>cm1:...]` becomes a tag once `cleanText` drops the invisible character, and deleting an inner tag can join an outer one. So: after `cleanText`, replace the opening bracket of every `[radica-cm1:` with `(`. Nothing is removed, so nothing can join.
- **`tries` alone does not stop a restart loop.** A scanner that always crashes would cost three restarts per image, for every image. A crash count for the whole bridge is needed too (`imageRuns`).
- **`mediaWasm` does not belong in `sharedConfig`.** The Matrix bridge's own Dockerfile has no `media.wasm`, so it would log an error at each start. It goes in `loadTelegramConfig`.
- **Only the first frame is scanned.** An animated WebP or PNG could hide the rest, so only JPEG, still WebP and still PNG are accepted (JPEG and WebP are what Telegram serves for photos, static stickers and previews). A PNG that contains an `acTL` chunk is animated: refused, fallback line.
- `sealWithKey` cannot be imported: `fecWorker.ts` is TypeScript and pulls `freenet-blob`, which `attester/` lacks. The format is small: 12-byte IV, then AES-256-GCM ciphertext with its tag; hash = BLAKE3 of all of it; at most 768 KB sealed, so 768 KB - 28 plain.

Confirmed:
- **Link codes and captions**: `takeLinkLines`, `planInbound` and `isLinkLine` read `content.body`, so a caption there needs no change: a code is used up, a photo with a link line is not relayed at all. `linkedMember` uses `ext`, unchanged. An empty body gives `null` in `toRadica` today, so image events need their own case.
- **Moderation**: `moderation.js` already reads captions. Its redaction finds the message by `eventId` in the queue, or in `mx2rad` once relayed, so a flagged photo's Radica copy goes too. No change. A sticker has no text, so it is not judged.
- **`normalizeState`** keeps queue items whole, so `image` survives but is not checked: a malformed one must drop the item. New top-level state needs a line there.
- **Display**: `[Telegram] Bob: ` followed by only a tag passes `parseRelay`, gives one item and an empty caption in `parseChatMedia`, and crosses to Matrix as `[media, open in Radica]`. Bad-word masking did not alter any of 200,000 random tags.
- **Environment**: `Dockerfile.caprover` already has `media.wasm`, `attester/src`, the npm packages and libcurl (through `curl`). `imageScan.js` resolves its packages from `attester/node_modules`. No Dockerfile, `package.json` or `start.sh` change. Model cache: `DATA_DIR/models`, so `/data/telegram/models`, a second download next to the attester's.
- **Guide**: "Text only on Telegram." becomes false. One sentence to change in `ui/index.html` and in the 5 `guide.ts` files (the whole paragraph is the translation key). No new section.

Known, not changed here: a link code in the caption of a video or a file is still not seen by the bridge, so it is not used up (as today).

## Context & Goal
The Telegram bridge relays text only: a sticker or a photo sent in the Telegram group does not appear in Radica at all. Asked by a member of the bridged group. Stickers and photos must show as images in the Radica group chat, with only a bridge redeploy (no contract or UI change).

## Requirements
1. A static sticker shows as an image. An animated or video sticker shows its still preview (the Bot API `thumbnail`); with no preview, its emoji.
2. A photo shows as an image, with its caption. A caption is treated as text everywhere text already is: link lines are never relayed, a live code in it is used up, a leading `>` is kept.
3. Before anything is published the bridge scans the image on its own machine with the attester's scanner. Score of `NSFW_BLOCK` or more, an undecodable image, or no scanner: no image, only the fallback line (`<emoji> (sticker)` / `sent a photo (not shown)`, plus the caption). Fails closed.
4. The image is sealed as chat attachments are (AES-256-GCM, fresh key, `media-contract`, `[radica-cm1:img:...]` in the room-encrypted message). Existing clients show it unchanged.
5. Relaying text never breaks because of an image: bounded download time and size, at most a few attempts, then the fallback line. A native crash of the scanner must not become a restart loop.
6. The same sticker is uploaded once per run. At most 10 new images a minute per group, then the fallback line.
7. The bot token never appears in a log or an error, the download URL included.
8. Nobody on Telegram can write a `[radica-cm1:...]` tag by hand and have it relayed as an attachment that skipped the scan. Same for Matrix.
9. `IMAGE_SCAN=0` (already the attester's switch) turns bridge images off.

Out of scope: Radica to Telegram images, videos, files, voice notes, Matrix images, edits.

## Design notes (corrected by the architect)
- `updatesToRooms`: also `m.sticker` and `m.photo` (not an empty array). `content.body` = caption or "". The event gets `image = {id, uid, fallback, w, h}` (Telegram file ids, never a URL). Photo: the largest size whose `file_size` is unknown or fits. Animated or video sticker: its `thumbnail`. No usable file: still an event with its fallback line, `id` "".
- The queue item carries `image`, so an image waits like text. Once settled, the tag or the fallback is written into `item.text` and `image` is removed and saved: from there it is an ordinary text item, and a failed append never uploads twice.
- Cost to state in the docs: about 290 MB of memory in the bridge process (TASK-068), from the first image; twice that when the attester's own scanner runs in the same container.

## Status
🟢 DONE (2026-12-30), except test-3: not tried on a real Telegram group yet

## Plan

**No contract, wire or UI logic change.** Old records and old clients are untouched: the tag and the media contract are the ones chats use today, so `legacy.ts` does not change.

**State (`bridge.json`)**
- Queue item: `{room, eventId, text, ext?, image?: {id, uid, fallback, w, h, tries}}`, `tries` starting at 0. `normalizeState` drops an item whose `image` is malformed: `id`, `uid`, `fallback` strings (`fallback` not empty), `w`, `h` finite, `tries` an integer of 0 or more.
- `imageRuns: {n, at} | null`: image attempts started and never finished, that is, crashes. A malformed value reads as `null`.

**Settling an image** (`drainQueue`, after the `in:` rate token, before the append)
1. `images.cached(uid)` has an answer: use it (a tag, or "" = refused before).
2. Fallback at once when: no `images` (`IMAGE_SCAN=0`), `id` is "", `tries` is 3, or `imageRuns.n` is 3 or more and less than 24 h old; on the first try only, also when the `img:<room>` bucket (`R.takeToken`, 10 a minute) is empty.
3. Otherwise `tries + 1`, `imageRuns = {n + 1, now}`, **save**, then `images.make(image, putMedia)`. Any return or throw sets `imageRuns` to `null`: only a dead process leaves it. After 24 h one attempt is allowed again, so a scanner that always crashes costs one restart a day.
4. A throw is a temporary failure: log it, keep the item, pause that room until the next tick, as a failed append does. "" is a refusal: fallback.
5. `item.text` gets the tag or the fallback, after a newline when there is a caption, directly after `Name: ` when there is none. Remove `image`, save, append.
6. When images have taken more than 10 s in this tick, stop there: the settled item goes out next tick, with the room and its key read again, so a member removed meanwhile cannot read it.

**`bridge-telegram/src/images.js`**: `createImages({fetchFile, loadScan, log})` returns `{cached(uid), make(image, put)}`.
- `make`: load the scanner (null = refusal), download, check by bytes (JPEG, WebP without the animation flag, or PNG without an `acTL` chunk), scan with a 30 s limit, seal with a fresh key, `put`, build the tag. A score passes only if it is `>= 0` and `< NSFW_BLOCK`, so -1 and NaN are refused.
- Answers, refusals included, stay in a `Map` of at most 500, oldest out. "No scanner" is not kept there; `loadScanner` tries once per process.
- The bytes published are exactly the bytes scanned.

**`fetchFile(id, maxBytes)`** on the Telegram client: `getFile`, check `file_path` (`[\w./-]+`, no `..`), then GET `/file/bot<token>/<path>`, 15 s for each request, no redirects, stop reading past the cap. Errors are `TelegramError` with a status or `e.name` only, never the URL.

**Worst case for text**: a failing image holds a tick for under 2 minutes, at most 3 times; the first image may also wait up to 120 s for the model, once per process.

**Files**: core: `shared/bridge.js`, `attester/src/freenetLog.js`, `bridge-matrix/src/{main,relay}.js`, `bridge-telegram/src/{images (new),telegram,main}.js`. ui: `ui/index.html`, `ui/src/locales/{de,es,fr,it,pt}/guide.ts`, `ui/src/updates.ts`. test: `bridge-*/src/*.test.js`, `ui/tests/bridgeRelay.test.ts`, READMEs, `docs/`, `CHANGELOG.md`.

**Moderation, 3 layers**
1. Local: the bridge scans before publishing, same model and 0.8 limit as uploads. Captions are masked by the reader's bad-word setting, as relayed text is.
2. Curators and AI: unchanged, `isRoomMessageHidden` works on the message whatever it holds. The Gardener reads the caption, not the picture.
3. Manual: Report, Hide bridge and Hide author are already on every relayed message; a moderator's delete removes it, tag and key included. The sealed file may stay on nodes, as for any deleted chat attachment.

## Tasks

- [x] [core] core-1: `shared/bridge.js`: `relayText` replaces the bracket of every `[radica-cm1:` (any case) with `(` after `cleanText`. `attester/src/freenetLog.js`: `putMedia(api, bytes)` next to `getMedia`, same key, returns the BLAKE3 hex, throws when there is no `media.wasm`.
- [x] [core] core-2: `bridge-matrix/src/relay.js`: `planInbound` takes an optional `imageOf(ev)` and puts `{...image, tries: 0}` on the item; `normalizeState` checks `image` and reads `imageRuns`; update its state comment.
- [x] [core] core-3 (after: core-1, core-2): `bridge-matrix/src/main.js`: optional `images` in `run` and `createBridge`, `net.imageOf` passed to `planInbound`, `mediaWasm: config.mediaWasm` to `openLogs`, the settling steps in `drainQueue`. The Matrix bridge behaves as before.
- [x] [core] core-4 (after: core-2): `bridge-telegram/src/telegram.js`: sticker and photo events, `TELEGRAM_NET.imageOf`, `toRadica` for an image with no caption, `fetchFile`, config `mediaWasm` (`MEDIA_WASM` or `ui/src/wasm/media.wasm`) and `imageScan` (`IMAGE_SCAN !== "0"`). Sticker emoji through `cleanText`, at most 16 characters; with none the line is `(sticker)`.
- [x] [core] core-5 (after: core-1, core-4): `bridge-telegram/src/images.js` as planned, and wire it in `bridge-telegram/src/main.js` with `loadScanner(join(config.dataDir, "models"), { log })`.
- [x] [ui] ui-1: `ui/src/updates.ts` entry: stickers and photos from a bridged Telegram group now show as images, moving ones as a still picture or their emoji, checked for explicit content by the bridge first; whoever runs the bridge must update it.
- [x] [ui] ui-2: guide "Bridge a group to Matrix or Telegram": replace "Text only on Telegram." with "From Telegram, stickers and photos arrive as images; everything else is text only." in `ui/index.html`, and in the key and the translation of the 5 `guide.ts` files.
- [x] [test] test-1 (after: core-5): unit tests.
  - `relayText`: tag typed by hand, upper case, split by a zero-width character, nested; from Telegram and Matrix. A Matrix event with an `image` field is relayed as plain text.
  - Mapping: static, animated and video sticker, no thumbnail, photo sizes, empty `photo`; caption with a link line or a live code.
  - `normalizeState`: good and malformed `image` and `imageRuns`, kept across a restart.
  - `images.js` with fakes: score 0.79 / 0.8 / -1 / NaN, no scanner, animated WebP, still PNG (accepted), PNG with `acTL` (refused), over the size cap, second use of a sticker not uploaded again, refusal remembered.
  - Loop: tag and fallback, with and without caption; 3 tries then fallback; 11th image in a minute; append failure after upload does not upload twice; process death during `make` (saved state, new bridge) and the pause after 3; later text still relayed; redaction of a queued and of a relayed photo; cross relay shows the placeholder.
  - Token in no log or error, download URL included.
  - The sealed bytes open with `openChatMedia` and the tag parses with `parseChatMedia` (in `ui/tests/`).
- [x] [test] test-2 (after: core-5, ui-2): run `npm test`, `npm run build`, `npm --prefix attester test`, and `npm test` in both bridges (root `npm test` may not include them). Then docs: `bridge-telegram/README.md` (limits, `IMAGE_SCAN` and `MEDIA_WASM`, memory, model download from `huggingface.co` and licence requests to `events.desertant.com`, model tried once per start, "In an album..." line still true; both bridges need the update), `docs/{FEATURES,ECOSYSTEM,SELF-HOSTING,STACK}.md`, `CHANGELOG.md`; close the spec and its `ISSUES.md` row.
- [ ] [test] test-3 (after: test-2): what no unit test shows, on a real Telegram group once deployed: a static, an animated and a video sticker, a photo with and without caption. Note in the spec if it was not done.
  > note (tester, 2026-12-30): not done, there is no Telegram bot or group here. To do after the bridge is redeployed.
  > Also not run here: the real model (`huggingface.co` is blocked, so `attester/src/imageScan.native.test.js` fails here; CI runs it) and a real Freenet node. The tests use a fake scanner and a fake log API.
