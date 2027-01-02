# TASK-189: Save is lost on a post still being published, and does nothing on a post opened from a link

## Context & Goal
Two faults seen while doing TASK-188; the maintainer asked for both to be fixed.

1. **Lost**: a new post of mine is drawn at once with a temporary id (`tempId`, `ui/src/main.ts`). Saved before publishing ends, it is
   stored under that id; the published post then replaces it with another id, so its bookmark is empty and the copy in Saved points to
   a post that does not exist.
2. **Ignored**: the single post view also draws posts from `freenet.peerCache` or read from the author's feed, but the Save
   handler looks only in `timelinePosts`: for a post opened from a link or a profile it does nothing, with no notice. **Board**
   (`.save-to-board-btn`) in the same menu looks there too.

## Requirements
1. A save made while the post is being published moves to the published post, in the same place in the list. If publishing fails, it goes away with the post.
2. In the single post view, Save and Board work on the post being shown, wherever it came from; the icon fills, and the view keeps showing the post after the redraw.
3. No new text. What is already saved is not touched.
4. Tests fail without each fix.

## Status
🟢 DONE (2027-01-02)

## Reality check (2027-01-02)
Both faults are still there; checked by reading the code, not run in a browser.
- **Lost**: the publish `.then` in `main.ts` swaps the post in `timelinePosts` only; nothing touches `radica_saved_posts_<me>`. `.catch` the same.
- **Same fault, other order**: `scheduleRenderTimeline` waits while a "⋯" menu is open or the feed scrolls. If publishing ends meanwhile, the card
  still has the temporary id, which is no longer in `timelinePosts`: Save and Board do nothing.
- **Ignored**: `getFeed` does not fill `peerCache` (only live posts, my published ones and tracked replies do, and it evicts past 400). A post read
  from the author's feed is in neither place, so `renderSinglePostIfOpen` replaces it with "no longer available" at **any** redraw, not only after Save.
- **Communities**: no change. Its own composer shows a post only once published, and its cards come only from `timelinePosts`. A feed-composer post
  shown there with its temporary id is covered by the same publish hook.
- **Out of scope**, also looking only in `timelinePosts`: translate, edit, the lightbox, the media hash and community notice of a report.

## Plan
**`ui/src/savedPosts.ts`**: `replaceSaved(me, id, post?)`. If `me`'s own post `id` is saved, put `post` in its place, or remove it without `post`; do
nothing if it is not saved. Never leave two copies if the real post is already saved. Same size cap as `toggleSaved` (share its trim-and-write lines).

**`ui/src/main.ts`**
- `activeSinglePost` gains `post?: Post`, set by `show` in `openSinglePostModal`.
- `knownPost(id, author)`: `timelinePosts`, else `peerCache`, else `activeSinglePost.post`, always matching id and author. It first maps a temporary id to
  the published one through a small in-memory `publishedIds` map. Used by `renderSinglePostIfOpen`, `openSinglePostModal`, Save and Board.
- `renderSinglePostIfOpen(postId?, deleted?)`: `deleted` clears the remembered post; otherwise, when one is remembered, it is updated to the version found.
  Once cleared it is not set again, as `peerCache` still holds a post for a moment after Delete.
- Publish `.then`: fill `publishedIds`; `replaceSaved(optimisticPost.author, tempId, realPost)` whether or not the post is still in `timelinePosts` (the
  author is captured there, the identity may change); if the single view shows `tempId`, give it the real id and post; then always `scheduleRenderTimeline()`.
- Publish `.catch`: `replaceSaved(optimisticPost.author, tempId)`, then `updateMyPostsAndScopeCounts()` for the Saved count.

**`ui/src/postActions.ts`**: `deletePostFromCard` passes `deleted` in its first `renderSinglePostIfOpen` call (and the dep's type), or my deleted post would stay on screen.

Stored format, wire format, strings, `CONTEXT.md` and guide: no change. Moderation: unchanged, `renderSinglePostContent` checks hidden, reported and
removed posts at every redraw, the remembered one included.

Known limits:
- Closing the page before publishing ends leaves the save under the temporary id.
- **Board** used before publishing ends still stores the temporary id.
- A post its author deletes elsewhere stays in an open single view until it is closed.
- Already so today: a post still publishing carries its picture inline, so saving it can push older saves past the 200 KB cap. Not fixed here.

## Tasks
- [x] [core] core-1: `replaceSaved` in `ui/src/savedPosts.ts`; in `ui/tests/savedPosts.test.ts`: same place in the list, removal, not saved (nothing written), real post already saved (one copy), another identity untouched, size cap.
- [x] [ui] ui-1 (after: core-1): the `ui/src/main.ts` and `ui/src/postActions.ts` changes above; new `ui/src/updates.ts` entry dated 2027-01-02 (fixed: Save on a post just published, Save and Board on a post opened from a link or a profile).
  > fail: `saved-icon.spec.ts:194` expected "This post is no longer available.", the deleted post is still shown (20 s later too). My post published in this session: `renderSinglePostIfOpen(postId, true)` still finds it in `peerCache`, and nothing redraws the view once `freenet.deletePost` has removed it from there. After a page reload (`peerCache` empty) it works. Older than this task: it fails without the changes too.
  > fixed: the view is drawn again once `freenet.deletePost` ends; the e2e case passes.
- [x] [test] test-1 (after: ui-1): extend `ui/e2e/saved-icon.spec.ts`; each case must fail without its fix, except the last, which guards against a regression. Hold `freenet.publishPost` from the page to control when it ends.
  - Saved while publishing, then published: the icon is filled, also after a reload, and the saved id is the published one. Publishing fails: Saved is empty.
  - "⋯" menu opened while publishing, publishing ends, then Save: saved under the published id.
  - Single view of a post in neither `timelinePosts` nor `peerCache`: Save fills the icon, the post stays shown, Board opens its window.
  - Single view of my own post, then Delete: "This post is no longer available."
- [x] [test] test-2 (after: test-1): `npm test`, `npm run build`, the e2e specs `saved-icon`, `communities`, `boards`, `global-search`; `CHANGELOG.md` entry; remove the outdated "a save made then is lost" comment in `saved-icon.spec.ts`; close this spec and its `ISSUES.md` row.
