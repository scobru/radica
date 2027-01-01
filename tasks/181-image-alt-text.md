# TASK-181: Descriptions (alt text) for pictures in posts

## Context & Goal
GitHub issue #629: let people add alt text to the images in their posts, for accessibility. Today every post picture has the generic alt "Post media".

## Requirements
- In the composer, each staged picture (up to `MAX_CAROUSEL`) gets an optional "Description for people who cannot see it" field. A video too, if it costs nothing; else not.
- My own published picture posts can get or change descriptions from the existing **Edit post** box.
- Readers: the description is the `alt` of the picture everywhere a post's picture is drawn with the generic alt (feed card, carousel, single post,
  repost card, Moments grid, communities, lightbox). In the lightbox it is also shown as text, so abusive text in it can be seen and reported.
- No description: same as today.

## Design notes (for the architect to check)
- The feed contract and the signed post do not change (a new signature would re-key every feed), and `media_uri` only takes canonical forms.
- Not in the caption: it would show as raw text on the fediverse, in the Telegram/Matrix bridges and in older clients.
- Instead a signed entry in the `post-edits` log, which every client already loads at start and folds per `<author>:<post id>`:
  `{type: "post_alt", post, alts: string[]}` in picture order, newest wins. `foldPostEdits` ignores other types, so older clients and the attester
  are unaffected. That log is shared (500 entries per author, 10,000 in all, then it refuses): write one only when the text changed and is not empty
  (or clears an earlier one), one entry per post.
- Validate on read: strings, at most `MAX_CAROUSEL`, 500 characters each. Always escaped. Masked with `maskText` like the rest; `okToPublish` covers it at publishing.
- The reader hides and reports the post as today (layers 2 and 3 act on the post). State what layer 1 and the AI helper do with this text.
- The real post id is known only when `publishPost` resolves: append then. If it fails the post stays, with a message.

## Status
🟢 DONE (2027-01-01)

## Reality check (2027-01-01)
Nothing of this has shipped. The design notes hold, with these corrections:
- **One entry per post** comes for free from a **state slot**: `post_alt` in `STATE_SUBJECT` (`logfold.ts`) gives a fixed entry id per post, so a change replaces the earlier entry in the log.
- **Older clients, the attester and the archive** are fine: `foldPostEdits` needs `type: "edit"`; the archive drops any `post-edits` entry whose `post` was deleted or reported.
- **The generic alt is not everywhere**: besides "Post media" there are `alt=""` (feed media grid, Moments grid) and "Post" (profile thumbnails). They get the description too; without one they stay as they are.
- **The lightbox does not know the post** when a feed or community picture is clicked (only grids carry `data-post-id`). It must take the description from the clicked `<img>`.
- **Edit post always writes an edit**, even for an unchanged caption. Changing only a description would mark the post "edited" and use up an entry.
- **Failure**: `logAppend` does not throw when the network refuses; the entry stays on the device and is retried. `hasUnsentLog("post-edits")` tells.
- **Two more places post pictures**: the quick post in Moments and the composer in Communities, one picture each. The requirement names the composer, so they are left out; their posts can get a description from **Edit post**. A video is left out too: what a reader gets is a button, not a picture.

## Plan
No contract or post change. New body in the shared `post-edits` log: `{type: "post_alt", post: string, alts: string[]}`, in `mediaUris` order, `""` for a picture without one, `[]` to clear. Old records are untouched.

**Core**
- `ui/src/logfold.ts`
  - `export const MAX_POST_PICTURES = 10;` and `export const MAX_ALT_CHARS = 500;`
  - `STATE_SUBJECT.post_alt: (b) => b.post`
  - `export function foldPostAlts(entries: LogEntry[]): Map<string, string[]>`, key `<author>:<post id>`, newest wins. An entry with a non-string, more than 10 items or an item over 500 characters is ignored whole.
- `ui/src/freenet.ts`
  - `public postAlts(author: string, postId: string): readonly string[]`: memoized like `postEdit`; the same empty array when there is none.
  - `public async setPostAlts(postId: string, alts: string[]): Promise<void>`: trims, cuts to the limits, drops empty ones at the end, writes nothing when equal to the current ones, else `logAppend("post-edits", ..., { flush: true })`.

**UI**
- `ui/src/main.ts`
  - `MAX_CAROUSEL` becomes `MAX_POST_PICTURES`.
  - `postImagesHtml(uri: string, alts: readonly string[] = []): string`, and one helper for a single picture's attributes, used by all the other places: with a description `alt="<escaped maskText>" data-described`, else the alt of today. Places: feed card and single post, community thread, repost card, feed media grid, Moments grid, the two profile thumbnails.
  - Card signature (`cheap` in `buildPostCardHtml`): add the post's descriptions, or a cached card never shows them.
  - Lightbox: keep the clicked picture's `alt`; pass the descriptions to the carousel. Below the picture, `<div class="lightbox-alt" aria-hidden="true">` with "Image description: {text}" set as `textContent` when the picture on screen has `data-described`; it follows the carousel and is hidden otherwise. (`aria-hidden` because the `alt` already says it.)
  - `renderAltFields(box: HTMLElement, uris: string[], values: readonly string[] = [])`: one thumbnail and one labelled `textarea` (`maxlength` 500) per picture; empty list: hidden. `setExtraMedia` empties the composer's box, the two places that stage pictures (file, pasted address) fill it. The same function serves **Edit post** when the post has pictures.
  - Publish: read the descriptions together with the location, before `okToPublish`, and include them in the checked text. After `publishPost` resolves, if the post has pictures and some description is not empty, `freenet.setPostAlts(realPost.id, alts)` in its own `try`: a failure shows the message below and must not reach the `catch` that removes the post.
  - `saveEditPost`: `okToPublish` on text and descriptions; `editPost` only if the text changed, `setPostAlts` only if the descriptions changed.
  - In both cases, `hasUnsentLog("post-edits")` afterwards shows the existing "Saved locally — syncing to Freenet node when connected."
- `ui/src/communitiesRail.ts`: dep type `postImagesHtml(uri: string, alts?: readonly string[]): string`, call with `freenet.postAlts(post.author, post.id)`.
- `ui/index.html`: empty `<div id="image-alts" class="image-alts" hidden></div>` after `#image-preview-container`; in `#guide-modal`, a paragraph in "Editing and deleting".
- CSS: `.image-alts` rows in `ui/src/styles/09-integrations.css` (beside `.edit-post-box`), `.lightbox-alt` in `05-flat-panels.css` (as `.lightbox-caption`).
- New strings (in `ui/src/locales/{de,es,fr,it,pt}/main.ts`; the guide paragraph in each `guide.ts`):
  - "Description of picture {n} for people who cannot see it (optional)"
  - "Image description: {text}"
  - "Your post is published, but the picture descriptions were not saved: {error}. Add them again with Edit post."
  - Guide: "<b>Picture descriptions</b>: when you add pictures to a post you can describe each one for people who cannot see it. Screen readers read the description, and it shows under the picture when it is opened at full size. To add or change one later, use <b>Edit post</b>."
- `ui/src/updates.ts`: one entry.

**Moderation**
1. Local: pictures are scanned as today; `okToPublish` checks descriptions for personal data; readers see them through `maskText`.
2. Curators and AI helper: hidden authors, reported, removed or held posts disappear with their descriptions, because these are drawn only with the post. The AI helper does not read descriptions: abusive text in one needs a report.
3. Manual: **Report** and **Hide author** on the post; the text is visible in the lightbox so that it can be judged.

New term in `CONTEXT.md`: **Picture description**.

## Tasks
- [x] [core] core-1: `logfold.ts`, `freenet.ts`: constants, state slot, `foldPostAlts`, `postAlts`, `setPostAlts`.
- [x] [ui] ui-1: `main.ts`, `communitiesRail.ts`, CSS: descriptions in every place above, card signature, lightbox. (signatures above, can start in parallel with core-1)
- [x] [ui] ui-2: `main.ts`, `index.html`, CSS: fields in the composer and in Edit post, publishing. after: ui-1
- [x] [ui] ui-3: 3 strings and the guide paragraph in 5 languages, `#guide-modal`, `updates.ts`. after: ui-2
- [x] [test] test-1: `logfold.test.ts`: newest wins, another author's entry does not count, each invalid form ignored, `[]` clears, one slot per post in `compactLog`, `foldPostEdits` unaffected. after: core-1
- [x] [test] test-2: new `ui/tests/postAlts.test.ts` (client set up as in `updateProfile.test.ts`): limits, no write when unchanged or empty, a second change reuses the entry id. after: core-1
- [x] [test] test-3: e2e in `ui/e2e/app.spec.ts`: two pictures with descriptions, the right `alt` on each, the text in the lightbox, HTML in a description shown as text, change one in Edit post without the "edited" mark. after: ui-2
- [x] [test] test-4: `npm test` (i18n coverage), `npm run build`; `CHANGELOG.md`, `docs/FEATURES.md`; close the spec and its `ISSUES.md` row. after: all
