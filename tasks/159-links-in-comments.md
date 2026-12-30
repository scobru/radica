# TASK-159: Links in comments are shown as plain text

## Context & Goal
Reported by the maintainer on 2026-12-30 with a screenshot: a reply containing `[radica-apps](http://127.0.0.1:7509/v1/contract/web/<key>/#/h/…)` shows the raw Markdown, nothing is clickable, and the long address is cut off at the right edge of the card. The same text in a post or in chat is a link.

`renderComment` (`ui/src/caption.ts`) passes the text to `withTags`, which handles #tags, mentions and Markdown but not links; posts and chat go through `render`, which adds them. `.comment-text` (`ui/src/styles/03-posts.css`) has no `overflow-wrap`.

## Requirements
- In comments and replies, `[label](url)` and bare addresses are links with the same rules as in posts (safe schemes only, contract links open on the reader's node, trailing punctuation left out). This holds wherever `renderComment` is used: feed cards, single post, communities, and the comment drawn right after sending.
- Clicking such a link opens it, through the same handler as links in posts, in all of those places.
- Images, GIFs, mentions, #tags and Markdown in comments behave as before. A `#` or `_` inside an address is not a tag or italic.
- A long word or address wraps inside the card.
- No link preview card in comments.
- Out of scope: posts whose first bare link moves from the sentence into the card below (`renderPost`, by design since TASK-123); to be decided with the maintainer.

## Status
🟢 DONE (2026-12-30)

## Reality check (2026-12-30)
Confirmed: `renderComment("[radica-apps](http://127.0.0.1:7509/v1/contract/web/<key>/#/h/a_b_c)")` returns the raw Markdown; `renderCaption` returns the anchor. Nothing shipped yet, no product decision needed.

- **Click handling.** Feed cards, single post and the comment drawn right after sending sit inside a container bound by `bindPostCardListeners`, which sends `.post-link` to `openPostLink` (`ui/src/main.ts:4940`). No earlier branch catches a comment link, and `openPostLink` stops propagation, so document listeners do not run twice.
- **Missing in Communities**: the click listener of `redditThreadsContainer` (`ui/src/communitiesRail.ts:953`) has no `a.post-link` branch, unlike the hero (`:765`) and sidebar (`:1060`). Links in thread bodies there have the same gap today, and the same branch fixes them.
- **Post links in Single Post View**: `openPostLink` calls `showMyPost` (`ui/src/main.ts:4768`) without closing the modal, so the post opens in the feed behind it. The board chip (`:4991`) closes it first.
- **Media runs first and stays as is**: `[x](https://a/b.png)` is not media and becomes a link; `![alt](https://…)` and a bare image address stay images. If a comment has a Markdown image, a second bare image address (plain text today) becomes a link.
- **Masking**: `render` does not mask the label of a `[label](url)` link (`ui/src/caption.ts:257`, `md(escape(res.label))`). Comments mask that text today, so switching them to `render` alone would unmask it.
- **FreeNames**: `fillFreenames` runs on the whole container (`main.ts:3542`, `main.ts:3967`, `communitiesRail.ts:583`), so comment links resolve as in posts. The comment drawn right after sending is not filled until the next redraw; until then the click resolves the name (`handleFreenameLink`).
- **Wrapping**: only `.comment-text` lacks it; `.reddit-comment-body` already has `overflow-wrap: anywhere`.
- **Profile, Comments tab** already uses `renderCaption` with its own handler (`main.ts:7372`): no change.
- **Existing tests**: with the core change tried on a copy, `caption.test.ts` and `commentThread.test.ts` pass unchanged, `![bad](javascript:alert(1))` included.
- **Known limit, same as posts**: an address inside `` `code` `` or a code block, plain code in comments today, becomes a link, and bold or code around a link shows its markers. Fixing it means changing `render` for posts and chat too: not in this task.

## Plan
- `ui/src/caption.ts`: `renderComment` renders its text with `renderCaption(cleanText, nameOf)`. In `render`, the Markdown link label goes through `escMd` instead of `md(escape(...))`, so the reader's word masking also covers labels (posts and chat gain it too). Remove the stale "no links or tags, as before" comment above `MD_IMG_RE`. `renderPost` and `linkCard` do not change.
- `ui/src/communitiesRail.ts`, `ui/src/main.ts`: the two click fixes above.
- `ui/src/styles/03-posts.css`: `overflow-wrap: anywhere` on `.comment-text`.
- Data, signed messages, contracts: unchanged. Old comments gain links when drawn.
- Moderation: layer 1 is the label masking above; layers 2 and 3 are unchanged (hidden comments are filtered before `renderComment`, Report and Hide stay where they are).
- No new `CONTEXT.md` term, no guide section (bug fix).

## Tasks
- [x] [core] core-1: `ui/src/caption.ts`: the `renderComment`, label masking and stale comment changes in the Plan.
- [x] [ui] ui-1: `ui/src/communitiesRail.ts:953`: first branch of the `redditThreadsContainer` click listener sends `a.post-link` to `openPostLink`, as at `:1060`. `ui/src/main.ts:4768`: `closeSinglePostModal()` before `showMyPost`.
- [x] [ui] ui-2: `ui/src/styles/03-posts.css`: `overflow-wrap: anywhere` on `.comment-text`. `ui/src/updates.ts`: a "Fixed" entry at the top, dated the day of the change.
- [x] [test] test-1: (after: core-1, ui-1, ui-2) `ui/tests/caption.test.ts`: in `renderComment`, the reported link; a bare address with `_`, `#` and a final full stop (no hashtag, no `<em>`, stop outside the link); `[x](https://a.org/b.png)` is a link while `![alt](…)` and a bare image address stay images; `[bad](javascript:alert(1))` stays text; a bad word in a label is masked; no `link-card`.
- [x] [test] test-2: (after: test-1) `ui/e2e/communities.spec.ts`: comment on a thread with a `#post=…&author=…` link, click it, and Communities closes with no new tab; the same from Single Post View closes the modal. In a feed card, a comment with a 200-character word does not overflow (`scrollWidth <= clientWidth` on `.comments-list`).
- [x] [test] test-3: (after: test-2) `npm test`, `npm run build`, the e2e spec above; `CHANGELOG.md` **FIX** line; close the spec and its `ISSUES.md` row.
