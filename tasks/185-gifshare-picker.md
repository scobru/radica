# TASK-185: GIFs from GIFShare in posts and comments


## Reality check (2027-01-01)
Nothing shipped yet; the spec stands. What the code says, and the requirements it changes:
- **A GIF is scanned on its first frame only.** `analyzeImageFile` calls `createImageBitmap(blob)`. Harmless while a post's GIF
  became a still, but requirement 5 would publish frames nobody checked (comments already do). So `analyzeImageFile` must
  sample a GIF's frames (WebCodecs `ImageDecoder`), worst score wins.
- **Requirement 5, narrowed.** In a post a GIF stays animated when it is at most 768 KB and the browser has `ImageDecoder`.
  Otherwise it becomes a still, as today, and a toast says so. Two stock GIFs are over the cap (`confused-travolta`,
  `cheers-gatsby`). Comments keep today's rule (over 768 KB refused, bytes published as they are); without `ImageDecoder`
  a comment GIF is still checked on its first frame only, as today.
- **Requirement 7, "reported media is refused as today": no upload is refused today.** `reportedMedia` hides a post from
  readers by its media hash (`moderationPolicy.ts`, `postMediaHash`). GIF bytes are published unchanged, so copies of one
  GIF share a hash and that filter works with no new code. It covers post media, not a picture inside a comment.
- **A large GIF must not fall back into the feed.** `mediaRefOf` (`freenet.ts`) keeps the data: URI in the post when offline
  or when the media put fails. Compressed pictures are about 400 KB at most; a 768 KB GIF is 1 MB of base64, over the
  768 KB `media_uri` limit (`feedVerify.ts`). That must fail the publish, not write an invalid post.
- **Existing bug on this path**: picking a picture after a video leaves `stagedVideo` set (only `clearImageBtn` and publish
  reset it), so the video is posted instead. The shared staging function fixes it.
- `freenet.net` is private: the injected read is `freenet.appContract(instance, false, urgent)`, as `musicPage.ts` does.
- The render side needs nothing: feed, carousel and lightbox use `mediaAttr` / `mediaUrl`, whose blob: URLs keep animation.
  The event cover uses the same picker and field, so an event cover can be a GIF too.
- The GIF button in comments shows only when `heavyAvailable("assets")`. The composer button follows the same rule.

## Context & Goal
Maintainer request (2027-01-01): "implement gifshare when I write a comment or a post", with the GIFShare picker guide
attached, and "put something like *by GIFShare* at the bottom".
GIFShare is a Freenet app (web container `gifsKZZ2A8P3KGNRc2KQ1exwEJRJoAbTVqTyePX1131`; the address in `ui/src/apps.json`,
`EwxncCA5…`, redirects to it). Today the GIF picker (`ui/src/gifPicker.ts`) has only stock GIFs and pasted links, and
only comments have a GIF button.

## Requirements
1. The GIF picker gets a **GIFShare** tab, first and open by default. It lists GIFShare's GIFs and pictures, newest first;
   the search box searches their titles. The stock tabs and the pasted link keep working exactly as today.
2. At the bottom of the picker, while the GIFShare tab is open: **by GIFShare**, linking to the GIFShare app on the node.
3. The composer gets a **GIF** button, in the Classic and in the Modern layout, opening the same picker. The comment button
   stays.
4. A chosen GIFShare item is downloaded, checked against its SHA-256, and handed over as a `File`, so it goes through the
   same scan, limits and staging as a file picked from the device. Radica publishes its own copy (media contract).
5. An animated GIF stays animated in a post, chosen from GIFShare or from the device (today it becomes a still WebP).
6. Read only: Radica never writes to GIFShare's contracts, and never loads or runs GIFShare's scripts.
7. Moderation: previews are strangers' pictures. Each is scanned on the device before it is shown: 80%+ is left out,
   50-80% is blurred, and when the scanner is missing the preview stays hidden (fail closed), with Retry. Titles go through
   `maskProfanity` when the reader has it on. Media reported through Radica's moderation is refused as today.
   Report / Hide Author: a GIFShare uploader is not a Radica author, so the footer link to GIFShare is the way there;
   once posted, the post or comment has the usual Report and Hide Author.
8. Loading, empty, no-results and error (with Retry) states. If GIFShare is unreachable the stock tabs still work.
   Closing the picker, or picking something else, drops a download in progress.
9. Text in every interface language; keyboard and phone usable.

Out of scope, to tell the maintainer: GIFShare videos, items over 768 KB (not listed), view counts and votes,
categories, sort by views, the Messenger, the quick composer in Moments and the r/ thread composer (their GIFs stay stills).

## Why not the official picker script
`gifshare-picker.js` calls an HTTP API (`/api?...`). On Freenet that does not exist (404 on the node, checked); GIFShare's
own page reads contracts over the WebSocket (`freenet-api.js`). Loading GIFShare's modules into Radica would run another
app's code next to the user's keys. So Radica reads the same public contracts itself, as it does for Orto and FreeTunes.

## Findings (orchestrator, read from the live app and checked on a real node, 2027-01-01)
Contract key = `BLAKE3(code hash || params)` (`keyOf` in `contractKey.ts`), params = compact JSON, in this key order:
- main code hash `1bef22c00b2114da39e908658258db7f333f7459bce8349dd6895f7299b55d81`
  - root `{"kind":"root","maxSegments":64,"dirSegmentCap":64}`: JSON `{version:2,nextSeq,shardCounts:[7 numbers],…}`
  - shard `{"kind":"shard","category":1..7,"index":n,"capacity":500}`: JSON `{version,category,index,capacity,entries:[]}`;
    there are `shardCounts[category-1]` shards per category
  - blob `{"kind":"blob","sha256":"<hex>","size":n}`: the raw bytes (up to 2 MiB; larger media is chunked)
- preview code hash `e8c946a9bf8995ca6b341b8ca76b29561d80c1b83ea49a9c1847cb3f731a83f5`
  - `{"kind":"preview","sourceSha256":"<hex>","rev":"preview-gif64-img128-v2"}`: `"GSPV2\0"`, u16 LE meta length, JSON meta,
    then GIF bytes (may be empty); without that magic the whole state is a GIF
- entry: `{id,seq,title,tokens,blob,size,width,height,category,uploader_pubkey,delete_sig,…}`. Deleted when `delete_sig` is
  set. Type from `tokens`: `#image` / `#video` / else GIF; format `#fmt:jpg|png|webp|gif`. Older entries have neither.
- Test vectors (hex instance ids):
  - root `23d9c9f4a0bfa2f9db4cbe5ea3636a19cdcac6b7583ccb58575d356d0f132e88`
  - shard category 1 index 0 `eef71eff94f2de743424291e874dcb10f40082d7a11c8011b1377c3ba5610451`
  - blob `cac50eae7043327e13d8f997a7b4a23859c91e49988022a395db41030eec6333`, size 97613:
    `c5198f0b2eb4ab6b51fab2c44c3cbe7fae8c857dc01c85bbe6b3378eac36d9b1`; its preview
    `3f00355098ee910b817159a16d964e97ff55470ac671871e4db1837bcff81c75`
- Live: 38 entries, 26 or so GIFs and pictures under 768 KB. Three blobs fetched, SHA-256 matched; previews 7-38 KB.
- All fields are written by strangers: validate the shape (ids, 64-hex blob, integer size), cap counts, escape titles, and
  give the File a MIME type read from its magic bytes, not from the entry.
- If GIFShare rebuilds its contracts, the two code hashes change and the tab shows its error state until updated.

Radica code to reuse: `freenet.getRaw`-style reads (`network.ts` `getRaw`), `stageCommentFile` and `.comment-btn-gif`
(`main.ts` ~3053, ~5318), the `postFilePicker` change handler (`main.ts` ~5742), `compressPostImageFile` (`avatar.ts`; the
still-WebP cause), comment GIF bytes published as they are (`postActions.ts` ~436), `ml-comp-media-btn`
(`modernLayoutUi.ts`), media contract cap 768 KB.

## Plan
No contract, signed message or wire format changes: a GIF is a `radica-media:<hash>` like any post picture, so old records
and old clients read it as before.

### Interface between core and ui
```ts
// ui/src/gifshare.ts (new, core). No DOM, no import of freenet.ts.
/** State of a contract by instance id, null when the network has none. `urgent` false: background queue, 10 s. */
export type GetContract = (instance: string, urgent?: boolean) => Promise<Uint8Array | null>;
export interface GifShareItem { id: string; seq: number; title: string; blob: string; size: number }
export const GIFSHARE_SITE = "gifsKZZ2A8P3KGNRc2KQ1exwEJRJoAbTVqTyePX1131";
export const gifShareInstances: {                       // instance ids; for the test vectors and the e2e stub
  root(): string; shard(category: number, index: number): string;
  blob(sha256: string, size: number): string; preview(sha256: string): string };
export function listGifShare(get: GetContract): Promise<GifShareItem[]>;             // newest first; throws if unreachable
export function searchGifShare(items: GifShareItem[], query: string): GifShareItem[]; // title, case-insensitive
export function gifSharePreview(get: GetContract, item: GifShareItem): Promise<Blob>; // throws if none
export function gifShareFile(get: GetContract, item: GifShareItem): Promise<File>;    // verified; throws otherwise
export function previewVerdict(scan: ImageModerationResult): "show" | "blur" | "drop" | "unverified";

// ui/src/avatar.ts (core)
export const POST_IMAGE_MAX_CHARS = 400_000;                          // existing, now exported
export function postImageDataUri(file: File): Promise<string>;        // GIF kept as data:image/gif, else compressPostImageFile

// ui/src/gifPicker.ts (ui)
export function openGifPicker(options: { getContract: GetContract; onSelect: (pick: string | File) => void }): void;
```
`onSelect` gets a `File` for a GIFShare item and a string for a stock GIF (`./gifs/...`) or a pasted link, as today.

### Core: `gifshare.ts`, `moderation.ts`, `avatar.ts`, `freenet.ts`
- Keys: `keyOf(codeHash, utf8(JSON.stringify(params))).encode()`, params in the order given in Findings.
- `listGifShare`: root, then the last 2 shards of each category (at most 14 reads, in parallel;
  `shortcut: the newest ~1000 per category, page older shards when GIFShare grows past that`). Check `shardCounts` (7
  integers, clamped to 0..64). One unreadable shard is skipped; root missing or malformed, or every shard failing, throws.
  No shards at all is an empty list.
- Entry kept when: an object, `id` matches `^[\w-]{1,64}$`, `seq` a safe integer >= 0, `blob` 64 lowercase hex, `size` an
  integer 1..768 KB, no `delete_sig`, no `#video` token (`tokens` may be a string or an array of strings). `title` is a
  string cut to 120 characters, else `""`. Dedupe by `blob`, sort by `seq` descending.
- `gifSharePreview`: `get(..., false)`. `GSPV2\0` header: bounds-check the u16 length, take what follows the meta; no magic:
  the whole state. Empty, missing or not an image: the verified full item. Blob type from magic bytes.
- `gifShareFile`: length equals `size`, SHA-256 (`@noble/hashes/sha2.js`; `crypto.subtle` is missing on a plain-HTTP node
  address) equals `blob`, type from magic bytes (GIF, PNG, JPEG, WebP; else throw). File name `GIFShare.<ext>`, never the
  stranger's title.
- `previewVerdict`: `unverified`; `>= NSFW_BLOCK` drop; `>= NSFW_SENSITIVE` blur; else show.
- `analyzeImageFile`: when the Blob's type is `image/gif` and `ImageDecoder` exists, scan up to 6 frames evenly spaced from
  first to last, return the worst, stop at `NSFW_BLOCK`; close decoder and frames. A decode error stays `unverified`. Export
  the pure `sampleFrames(count: number, max = 6): number[]`. Keep the literal text `await getModerator()` exactly once in
  the function: `e2e/moderation.spec.ts` stubs it by text.
- `postImageDataUri`: type `image/gif`, size <= 768 KB and `typeof ImageDecoder !== "undefined"`: the file read as a data: URL.
- `mediaRefOf`: when it would return the data: URI (offline or refused) and `uri.length > POST_IMAGE_MAX_CHARS`, throw. The
  composer's existing catch shows "Could not publish post to Freenet.".

### UI: `gifPicker.ts`, `main.ts`, `index.html`, `modernLayoutUi.ts`, CSS, locales, `updates.ts`
- **Picker**: tab `GIFShare` (`data-cat="gifshare"`, brand name, no `t()`) first and active; `aria-pressed` on all tabs;
  `.gif-picker-tabs` wraps on a phone. A pasted link wins over any tab, as today. Loading stock GIFs must not redraw the
  GIFShare tab.
- List states: loading (`role="status"`), error with Retry, empty, no results. 12 tiles at a time, then the existing
  `Show more ({n} left)` button.
- Tile = `<button class="gif-item" disabled>` with "Checking preview…". Start the batch's downloads together, scan one at a
  time in order with `analyzeImageFile`, then set the image and enable. Never create the `<img>` before the verdict.
  `drop` removes the tile, `blur` adds `.gif-item-blur`, download failure shows "Preview unavailable". Unverified: tile stays
  hidden behind the placeholder, the scan loop stops, and one line under the grid gives the existing "The on-device scanner
  is unavailable, so this image cannot be verified." with Retry when `scanRetry()` is defined. For failed downloads the line
  is "Some previews could not be loaded." with Retry.
- Keep verdict and blob: URL in a module `Map` by `blob`, so reopening does not scan again (never revoked, previews are small).
- Title: `maskText` (`caption.ts`, follows the reader's setting), then `escapeHtml`; also in `alt` and `title`.
- Choosing: tile busy ("Downloading…"), `gifShareFile`, then `onSelect(file)` and close. A counter bumped by close, another
  choice, a tab change and a search drops late results. Failure: toast "This GIF could not be downloaded from GIFShare.",
  picker stays open.
- Footer `.gif-picker-footer`, only on the GIFShare tab: one link with the literal text `by GIFShare` in every language (the maintainer's words), to
  `${nodeOrigin()}/v1/contract/web/${GIFSHARE_SITE}/`, `target="_blank" rel="noopener"`.
- **main.ts**: both callers pass `getContract: (id, urgent) => freenet.appContract(id, false, urgent)`. Comment: string ->
  `stageCommentUrl`, `File` -> `stageCommentFile`.
- Extract the `postFilePicker` change body into `stageComposerFiles(files: File[])`: same checks, `postImageDataUri` instead
  of `compressPostImageFile`, and for pictures reset `stagedVideo`, `stagedVideoPoster`, `revokePosterUrl()`. Toast (warning)
  when a picked `image/gif` did not come back as `data:image/gif`.
- `#composer-gif-btn` opens the picker. On a pick: if the type is `thought`, click the Moment tab (Event stays: the GIF is the
  cover). `File` -> `stageComposerFiles([file])`. `./gifs/...` -> `fetch(heavyUrl(pick))`, check `ok`, `File` of type
  `image/gif`, same function; dropped if `composerMediaSeq` changed meanwhile; failure -> existing "Failed to process
  image: {error}". Link -> set `postMediaUrl.value`, dispatch `change` (today's path for a pasted link).
- **index.html**: `<button type="button" class="btn-secondary btn-sm" id="composer-gif-btn" title="Choose a GIF"
  aria-label="Choose a GIF">GIF</button>` before `#poll-toggle-btn`; `#ml-comp-gif-btn` (`ml-tool-btn`, same title and label,
  text `GIF`) after `#ml-comp-media-btn`. No new dialog: the 16 popups in `popupFocus.test.ts` stay 16.
- **modernLayoutUi.ts**: `#ml-comp-gif-btn` clicks `#composer-gif-btn`, like the poll button; call `syncComposerToolbarState`
  from a click on any `.composer-tab`, since the tab now changes after the pick.
- **20-modern-layout.css**: hide `#composer-gif-btn` beside `#poll-toggle-btn`. Hide both buttons when
  `!heavyAvailable("assets")`.

### New strings (`t()`; add to `locales/{de,es,fr,it,pt}/chat.ts`, the last one to `main.ts`)
| English | Italian |
|---|---|
| `Loading GIFs from GIFShare…` | `Caricamento delle GIF da GIFShare…` |
| `GIFShare could not be reached.` | `Impossibile raggiungere GIFShare.` |
| `There are no GIFs on GIFShare yet.` | `Su GIFShare non ci sono ancora GIF.` |
| `Checking preview…` | `Controllo dell'anteprima…` |
| `Preview unavailable` | `Anteprima non disponibile` |
| `Some previews could not be loaded.` | `Alcune anteprime non sono state caricate.` |
| `Downloading…` | `Download in corso…` |
| `This GIF could not be downloaded from GIFShare.` | `Impossibile scaricare questa GIF da GIFShare.` |
| `The GIF is posted as a still picture: it is too large, or this browser cannot check its frames.` | `La GIF viene pubblicata come immagine fissa: è troppo grande, o questo browser non può controllarne i fotogrammi.` |

Reused: `Choose a GIF`, `Retry`, `by {name}`, `Show more ({n} left)`, `No matching GIFs found.`, the scanner message.
Guide: one new `<li>` in "Other Freenet apps in Radica" (`locales/*/guide.ts`): "<b>GIFShare</b>: the <b>GIF</b> button in the
composer and in comments lists GIFs and pictures from GIFShare. Each preview is checked on your device before it shows, and
Radica publishes its own copy of the one you choose."

### Moderation, 3 layers
1. On device: previews scanned before display, the chosen file scanned again by the normal upload path (all sampled frames),
   titles masked.
2. Curators / WoT / AI helper: GIFShare uploaders are not Radica authors, so nothing applies in the picker. Once posted, the
   usual author, post and media-hash filters apply.
3. Manual: Report and Hide Author on the post or comment; the footer link leads to GIFShare.

## Tasks
File ownership: core has `gifshare.ts`, `moderation.ts`, `avatar.ts`, `freenet.ts`; ui has every other production file named
above, including all of `main.ts` and `gifPicker.ts`; test has `ui/tests/`, `ui/e2e/`, `CHANGELOG.md`, `docs/`.
- [x] [core] core-1: `ui/src/gifshare.ts` with the interface above (keys, list, search, preview, verified file, verdict)
- [x] [core] core-2: `analyzeImageFile` samples GIF frames; `sampleFrames`
- [x] [core] core-3: `postImageDataUri` and the exported cap in `avatar.ts`; `mediaRefOf` refuses an oversize inline fallback
- [x] [ui] ui-1: GIFShare tab, scanned tiles, states, download, footer in `gifPicker.ts`, with CSS and strings (after: core-1 to run; the interface is enough to start)
- [x] [ui] ui-2: `main.ts`: both callers, `stageComposerFiles`, `#composer-gif-btn`; `index.html`, `modernLayoutUi.ts`, modern CSS (after: ui-1, core-3)
  > fixed by ui-4, was: `e2e/i18n.spec.ts:34` "every fixed text … is translated": `it index.html: GIF` (and de, es, fr, pt). The text of `#composer-gif-btn` and `#ml-comp-gif-btn` is not in the catalogues; passes on master. If a key is added, `i18nBuild.test.ts` goes from 3549 to 3550.
- [x] [ui] ui-3: `updates.ts` entry (2027-01-01) and the `#guide-modal` item with its 5 translations (after: ui-2)
- [x] [test] test-1: `tests/gifshare.test.ts`: the 4 key vectors; list order, caps, deleted, video, oversize and malformed entries; one shard failing vs all; preview with magic, without, truncated, empty; file with wrong hash, wrong size, unknown type; verdict thresholds. `sampleFrames` in `moderation.test.ts`; oversize inline fallback throws (after: core-1, core-2, core-3)
- [x] [test] test-2: update what the change moves: `i18nBuild.test.ts` key counts (3540 and 313 today), `getContract` in the `openGifPicker` call of `e2e/popup-focus.spec.ts`; a source check that `gifPicker.ts` scans a preview before creating its image (after: ui-3)
- [x] [test] test-3: `e2e/gifshare.spec.ts`: stub `freenet.appContract` (as `freetunes-feed.spec.ts`) and the scanner (as `moderation.spec.ts`); list, search, blur, drop, scanner down, unreachable, footer; a pick in a comment and in the composer in both layouts; a GIF after a video; an animated GIF keeps its exact bytes in the post (after: ui-2)
- [x] [test] test-4: `npm test`, `npm run build`, e2e; `CHANGELOG.md`, `docs/FEATURES.md`, `docs/ECOSYSTEM.md`; close the spec (after: test-1, test-2, test-3)

## Addendum: Messenger and stricter GIFs (2027-01-01)
Maintainer, 2027-01-01, answered "ok" to: add a **GIF** entry to the Messenger's attach menu in this PR, and refuse GIFs the
scanner rates 50% or more in chats and comments, which have no blur. Photos keep their thresholds. Later the same day the maintainer raised it to **60%**
(`NSFW_GIF_NO_BLUR`), because 4 of 12 harmless GIFs scored 50% or more. This replaces
"the Messenger" in Out of scope.

10. The attach menu (one composer for private chats, groups, community chats and rooms) has **GIF**, which opens the same
    picker. The choice is staged like a photo and sent encrypted as today (`[radica-cm1:img:image/gif:…]`, no new format).
11. A GIF stays animated in chat when it is at most `MAX_CHAT_MEDIA_PLAIN` and the browser has `ImageDecoder`, also when
    picked from the device, pasted or dropped; otherwise it is a still, as today.
12. In chats and comments a GIF, or any item picked from GIFShare, rated `NSFW_GIF_NO_BLUR` or more is refused with "This GIF may
    be sensitive, and it cannot be blurred here." Radica's own stock GIFs keep the 80% limit: the scanner rates 4 of 12
    harmless ones over 50%. Posts keep blur as they are.

### Interface
```ts
// moderation.ts (core): a 4th toast text when limit <= score < NSFW_BLOCK; default unchanged for every other caller
checkUploadImage(file, scan?, limit = NSFW_BLOCK)
// chatMedia.ts (core): GIF bytes kept (requirement 11); default limit is NSFW_GIF_NO_BLUR for image/gif, else NSFW_BLOCK
prepareChatImageFile(file, scan?, limit?)
```
UI: `messengerShell.ts` item `data-attach="gif"` after the photo one (hidden when `!heavyAvailable("assets")`), handled in
`messengerChat.ts`: `openGifPicker` (dependency `getContract`), dropped if the conversation changed while the picker was
open. `File` -> `stageChatImage` with `NSFW_GIF_NO_BLUR`; `./gifs/…` -> fetched as a `File` as in `stageComposerGif` (share the
helper) with `NSFW_BLOCK`; a link -> added to the message text. `main.ts` `stageCommentFile`: limit `NSFW_GIF_NO_BLUR` for
`image/gif` and for picks from GIFShare. Catalogue keys `GIF` (also fixes the i18n e2e failure), and the new toast. Update
the `updates.ts` entry and the Guide item, in every language, to name the Messenger and the refusal.

- [x] [core] core-4: `checkUploadImage` limit, `prepareChatImageFile` keeps GIFs
- [x] [ui] ui-4: attach menu GIF, `stageChatImage` limit, comment limit, `GIF` key, texts (after: core-4)
- [x] [test] test-5: unit and e2e for requirements 10-12 (private chat and a group or room; animated bytes received unchanged; 60-80% refused in chat and comment, stock GIF and photo at 60% accepted); key counts; i18n e2e; docs and changelog (after: ui-4)

## Verification (2027-01-01)
- `tsc` and `npm run build`: pass. `npm test`: 2228 of 2228.
- e2e, whole suite: 170 of 171. `communities.spec.ts:176` fails; it also fails on master without this task.
- Not run: a real node, live GIFShare data, the desktop app, browsers other than Chromium, a GIF in a community chat.

## Status
🟢 DONE (2027-01-01)
