# TASK-155: Articles whose post holds only the link show as "Untitled Article"

## Context & Goal
Reported by the maintainer on 2026-12-29 with two screenshots: in **Articles**, Nielle's article of 27/12/2026 is listed as "Untitled Article" with no subtitle or tags, while the opened article shows "A stack of paper, no server", its subtitle and three tags. The other cards are right.

A post whose caption is only `radica-article:<hash>` is supported (`CONTEXT.md`, **Folio**: "Pasting that token into any Radica post's caption is enough"). Cards read title, subtitle, tags and minutes from the caption alone (`parseArticleCaption`), so such a post has none; the reader reads the `ArticlePayload` behind the hash, so it has them.

## Requirements
- A card for an article whose caption has no article heading (first line not `📰 …`) shows the payload's title, subtitle, tags and reading minutes, in the Articles list and in the article cards of the feed and of profiles.
- The payload is fetched once per hash when it is not in the local article cache, and the card fills in when it arrives. If it does not arrive, the card stays as it is today, and there is no fetch loop on redraw.
- Captions written by Radica's own composer behave as before and trigger no fetch.
- Search in Articles finds these articles by their real title and tags.
- No change to contracts, wire format or what is published.

## Reality check (2026-12-29)
Confirmed by running `parseArticleCaption` in Node; nothing here has shipped yet.
- Caption = token only: title "Untitled Article", no subtitle, no tags, 1 min.
- `my new article radica-article:<hash>` on one line: the token leaks into the title. `radica-article:<hash> my new article`: the text is lost.
- The reader is right because `openReader` prefers the payload. `resolvePayload` stays as it is.
- `radica_article_cache_*` never enters `#auth_state=` (not `hashSafe`), but it does enter `window.name` (up to 64 KB each, 512 KB in all) and the desktop storage blob. Over budget, `syncNativeBridge` drops only `freenet_feed_*`; past 8 MB the host refuses the blob and keeps nothing newer. A payload can be about 768 KB, so other people's posts must not fill this cache unasked: background fills stay in memory.
- `reconcileItems` compares the html a card was built from, not its live DOM: a card changed in place survives a redraw, and `cardCache` needs no change.

## Plan
No contract, wire format or published caption change; old posts need no migration.

**`ui/src/articles.ts` [core]**
- `parseArticleCaption`: replace every token with a newline before splitting into lines. The ref is bare when the first line does not match `/^📰\s*\S/`. For a bare ref, title, subtitle, tags and minutes come from the card metadata of the hash if known; otherwise they stay as parsed. New optional fields of `ArticleRef`: `bare: true` on every such ref, `pending: true` only while its metadata is unknown.
- Card metadata: a module `Map` hash -> `{ title, subtitle, tags, readingMinutes }`, filled from `getCachedArticlePayload` or by the background fetch. Clamp to the composer's limits (title 160, subtitle 280, tags joined, cut to 300 characters and passed through `extractArticleTags`): a payload is anyone's bytes.
- `fillBareArticle(hash, getBytes): Promise<boolean>`: one promise per hash, kept after it settles, so concurrent callers share it; after a failure, a redraw tries again once a minute has passed. Parses, stores metadata in the `Map` only, never in `safeStorage`; false on a missing or invalid payload or a rejection.
- `renderArticleFeedCardHtml`: `data-article-bare` on the card when `ref.pending`; when `ref.bare`, title, subtitle and tags through `maskText` (`caption.ts`), then `esc`. `caption.ts` does not import `articles.ts`, directly or not: no cycle.

**`ui/src/main.ts` [ui]**
- `fillBare(hash)`: `freenet.isNodeOnline ? fillBareArticle(hash, (h) => freenet.getMedia(h)) : Promise.resolve(false)`. Offline, `getMedia` answers null at once, which would count as a failed attempt.
- `fillArticles(root)`, next to `fillReposts` and in its style: for each `.article-feed-card[data-article-bare]`, wait for `fillBare`, parse `radica-article:<hash>` again and, if no longer pending (also when the reader cached it meanwhile), replace the card with `renderArticleFeedCardHtml` built from its `data-article-*` attributes. Skip detached cards; if focus was on its button, move it to the new one (`preventScroll`).
- Call it after the draw of the feed, the single post, and the wall's posts, likes and articles tabs. The `renderArticleFeedCardHtml` call sites do not change.
- Wall comments tab: `📰 title` can now be payload text, so pass the title through `maskText` when `art.bare`.

**`ui/src/articlesPage.ts` [ui]**
- New dep `fillArticle: (hash) => Promise<boolean>` (= `fillBare`).
- `renderList` bumps a draw counter first. After the drafts branch and before the "no match" return, it calls `fillArticle` for each pending ref of `allArticles` (not of the filtered ones: search must find them). On `true`, call `renderList()` only if the counter is unchanged, the page is open and the list is the active view. Each arrival causes one redraw, and older callbacks are ignored.
- That redraw keeps the scroll position and the focus of a button in the grid (found again by post id and class). The search field is outside the grid.
- List cards: when `ref.bare`, title, subtitle and tags through `maskText`, then `esc`.

**Moderation**
1. Masking happens when drawing, not in `parseArticleCaption`, so search and the board preview keep the real text. Only bare refs are masked: their text comes from a payload, or from a caption written outside the article composer. Cards of composer captions stay as they are (orchestrator decision: a bug fix should not change how other titles look).
2. Unchanged: hidden, reported and held posts are filtered before the draw, so they trigger no fetch.
3. Unchanged: Report and Hide Author stay where they are.

**Left out**: covers in the list for payloads not opened yet, masking of the reader's title.

## Tasks
- [x] [core] core-1: `ui/src/articles.ts`: bare refs, card metadata, `fillBareArticle`, masked card with `data-article-bare`.
- [x] [ui] ui-1: `ui/src/main.ts`, `ui/src/articlesPage.ts`: `fillBare`, `fillArticles` and its calls, `fillArticle` dep, list redraw, masking. (after: core-1)
- [x] [ui] ui-2: `ui/src/updates.ts`: one "Fixed" entry dated 2026-12-29. No `#guide-modal` change (bug fix).
- [x] [test] test-1: `ui/tests/articles.test.ts`: token alone, text before and after the token on one line, and text on its own line, each with and without a cached payload; composer caption unchanged, never bare or pending, never masked, even with a cached payload; `fillBareArticle` calls `getBytes` once for concurrent and later calls, also after a null, a rejection and invalid bytes, and writes nothing to `safeStorage`; a payload cached after a failed fill is used; long title and odd tags are clamped; `<script>` in payload title, subtitle and tags is escaped; masking on and off. Use a different hash per case (module state). (after: core-1)
- [x] [test] test-2: `npm test`, `npm run build`; in a browser, if the harness allows: list and feed card fill in, search finds the real title, focus and scroll stay. `CHANGELOG.md` entry, close the spec and its `ISSUES.md` row. (after: ui-1, ui-2, test-1)

## Status
🟢 DONE (2026-12-29)
