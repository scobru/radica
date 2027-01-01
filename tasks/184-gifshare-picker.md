# TASK-184: GIFs from GIFShare in posts and comments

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
categories, sort by views, the Messenger and Moments.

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

## Status
🟡 IN_PROGRESS
