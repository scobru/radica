# TASK-167: Global search with Ctrl+K

## Reality check (2026-12-30)
Nothing of this exists yet. The spec stands, with these facts the code imposes:
- **There is no join preview (req. 5).** `handleJoinFromInviteUrl` (`main.ts:9446`) joins at once and publishes the join. So a room I am not in opens the **Rooms page filtered to its name**: its card has Join, Report and Hide author. Enter in the search never joins.
- **Listed rooms are known only after the Rooms page was opened in this session** (`verdicts` and `rows`, `roomsPage.ts:52-63`, are filled by `peekRoomLog` reads made only while it is open). With "no new network reads" (req. 2), before that the search finds only my own rooms.
- **Two more things the feed holds back**: the text of covered posts (Web of Trust cover, `main.ts:3165-3170`) and, with My Circle Only, posts of people I do not follow. Neither is in `ModerationPolicy`; both are left out here too.
- **Escape in a field does not only blur**: `modals.ts:36` is registered first (`main.ts:782-783`) and already closes the top layer; only then does `shortcuts.ts:641` blur. But it does nothing while a post's More menu is open behind (`modals.ts:38`), and over the shortcuts window one Escape would close both (`shortcuts.ts:636`). The dialog handles its own Escape.
- Articles are ordinary posts (`parseArticleCaption`, `articles.ts:210`): no separate group.

## Context & Goal
Greenhouse proposal, issue #613: one search bar on Ctrl+K / Cmd+K that finds posts, tags, people, "everything possible", so a person thinks only of what they want, not of which page holds it.
Scobru approved a reduced first version (2026-12-30) and asked for it to be in the keyboard shortcuts list too.
Today each page has its own search box; the feed one matches text, place and the author's key, but not the author's name.

## Requirements
1. **Ctrl+K / Cmd+K opens the search from any view**, also while typing in a field (the draft there is kept). The same keys, Escape or a click outside close it, and the focus goes back where it was. Not in Radica Messenger mode.
2. **What it finds, only among what is already loaded on the device** (no new network reads): people (shown name, @handle, key), posts (text, title, place, author's name), hashtags, communities, rooms (those listed on the Rooms page and those the person is in, by name) and Radica's pages (by their translated names, plus English).
3. Results are grouped by kind with a small limit per group, best match first (exact, then prefix, then word start, then contains), ignoring case and accents. Empty query: the pages.
4. **Keyboard and screen reader**: arrows move, Enter opens, ARIA combobox/listbox. Also works by touch and at phone width, in both themes.
5. Choosing a result opens it through the existing way in: profile, single post, tag filter, community, room or its join preview, page.
6. **Direct messages, room messages and mail are never searched.** The dialog says so briefly.
7. **Moderation**: nothing the feed would hide may appear (hidden/blocked authors, reported, removed or AI-held posts, posts of communities not joined), through the existing policy; bad-word masking applies to the shown text. A result is only a line that leads to the existing card or profile, which carries Report and Hide Author.
8. **A visible way in** for people without a keyboard, near the feed search box, which carries over the text already typed. The left rail has no room for another entry (it must fit in 674px of height).
9. For the rest of Freenet, a last row opens the query in Clover Search, as the feed search box does today.
10. The feed search box also matches the author's shown name and handle.
11. **Shortcuts**: the entry is in `SHORTCUTS_LIST` and in the shortcuts window (`?`).
12. Interface text in all locales, the Guide, updates, changelog, docs, unit tests and one e2e.

Out of scope: private messages and mail, asking the network for things not loaded, fediverse posts, search history.

## Status
🟢 DONE (2026-12-30)

## Plan
No contract, wire format, storage or dependency change. Line numbers are at `9083699`.

### Files
| Owner | Files |
|---|---|
| core | `ui/src/globalSearch.ts` (new), `ui/src/caption.ts`, `ui/src/roomsPage.ts`, `ui/src/shortcuts.ts` |
| ui | `ui/index.html`, `ui/src/styles/{07-radici-structure,17-late}.css`, `ui/src/globalSearchDialog.ts` (new), `ui/src/main.ts`, `ui/src/locales/{de,es,fr,it,pt}/{static,main,guide}.ts`, `ui/src/updates.ts` |
| test | `ui/tests/`, `ui/e2e/`, `CHANGELOG.md`, `docs/FEATURES.md` |

### Where the data is (all in memory)
| Kind | Source | Opens with |
|---|---|---|
| Posts, articles | `knownPosts()` `main.ts:8942` (`timelinePosts` `:259` + `freenet.peerCache` `freenet.ts:368`); not `timelinePosts` alone, which changes with the feed scope. Caption: `freenet.postEdit(...)?.caption ?? p.caption` (`main.ts:3810`) | `openSinglePostModal(id, author)` `main.ts:3612` |
| People | keys of `freenet.knownPeers` (`freenet.ts:376`) and `freenet.allHandles()` (`:1097`), 64-hex only, without bridge keys (`room.bridges`: they have no profile). Name `getAuthorDisplayName` `main.ts:2542`, handle `freenet.handleOf` `freenet.ts:1091` | `openUserProfile(pk)` `main.ts:6794` |
| Hashtags | from the visible posts only, `TAG_RE` as in `trendingTags` (`caption.ts:379`), with no two-author minimum | `await showFeed()` `main.ts:9144` (closes pages, clears filters, reloads Explore), then `setTagFilter(tag)` `:8465` |
| Communities | `allCommunities` (hidden ones already dropped, `main.ts:727`); not `freenet.getCommunities()`, which starts a network refresh (`freenet.ts:3792`) | `openCommunitiesPage(c)` `communitiesRail.ts:219`, as Rooms does (`main.ts:9004`) |
| My rooms | `allPrivateRooms` `main.ts:265`; name `getPrivateRoomDecryptedName` (`privateRooms.ts:535`) | the body of Rooms' `openRoom` dep, `main.ts:8995-9001`, made a function |
| Listed rooms | new `roomsPage.listed()` | Rooms page with the name in its search box |
| Pages | `railPages` `main.ts:7632` | if `!isOpen(page)`, click its rail button (as `openPageFromHash` `:7746`; a click on the open page's button closes it, `:7845`). By button id, not `PageName`: **Radio has no page name** (`pageHash.ts:8`) |

### `globalSearch.ts` (pure, no DOM)
- `SearchItem { kind: "page" | "person" | "tag" | "community" | "room" | "post"; id; author?; label; detail?; fields: string[]; key? }`. `fields` are folded once (NFD without marks, lower case). `label` and `detail` are already masked with `maskText` (`caption.ts:73`, the reader's setting); the match runs on the unmasked text.
- `SEARCH_PAGES`: rail button id + `msg("<aria-label of the page>")`, plus the Feed. Fields: `t(label)` and the English label. The aria-labels are already in the catalogues.
- `visibleSearchPosts(posts, ctx)`: the feed's own rules (`main.ts:3787-3803`), in the same order and with the same functions:
  1. `policy.isPostHidden(p, { checkCommunity: true })` (`moderationPolicy.ts:159`: hidden or blocked author, reported or removed, AI-held, reported media, hidden community; my own posts pass);
  2. `isFuture` (`topPosts.ts:25`);
  3. `isPostDeletedInCommunity` (`logfold.ts:69`);
  4. `shouldHideUnjoinedCommunityPost(signedIn, false, ...)` (`guestMode.ts:31`; guests see them, as in Explore);
  5. the callbacks `isCovered(p)` and, with My Circle Only, `inCircle(author)`.
- `collectSearchItems(sources)`: posts newest first, followed people first; drops people with `policy.isAuthorHidden` and communities in `policy.hiddenCommunities`; a room I am in wins over the same listed room. Posts match on text, article title, place, author's name and handle; the row shows title or text, then the author.
- `searchItems(items, query, limit = 5)`: groups in fixed order (pages, people, hashtags, communities, rooms, posts); rank 0 exact, 1 prefix, 2 word start, 3 contains, best field wins, stable within a rank. A public key matches by prefix only, from 6 characters (short hex would match everyone). Empty query: all pages.
- `caption.ts` gains `hashtagsIn(text)` (extracted from `trendingTags`, links excluded) and `plainCaption(text, nameOf)`: `plainMentions` minus links and `radica-…:` tokens. **Invite links carry room keys: none may reach a result row.**

### Rooms
`roomsPage.ts` returns also `listed(communities)`: `collectRoomShares` + `listPublicRooms` (`publicRooms.ts:47,147`) over the cached `verdicts`, with the policy of now; no read, `[]` before the first opening. Returns id, masked name, channel or group: never the link or the key. `open(query?)`: a given query goes in the search box and the tab returns to All.

### Keys and dialog
- `shortcuts.ts`, in `handleKeyboardShortcut` before the Escape branch (`:629`), so before the editable check (`:683`): Ctrl or Cmd + K, without Alt or Shift, not `imeComposing`, not `isMessengerAppMode()`. Always `preventDefault()` (the browser's own Ctrl+K); ignore `e.repeat`; `showGotoHud(false)`; then click `#global-search-close-btn` if the dialog is open, else `#global-search-btn` (same pattern as the `g` keys; it works while the feed is hidden).
- `getActiveView()` (`:106`): one line, search open returns the existing `"other-modal"`; otherwise a page underneath would answer first and `j`/`k` would move behind the dialog.
- `#global-search-modal` is a static `.modal-overlay` in `index.html`, `role="dialog" aria-modal="true" aria-labelledby`, inline `display: none; z-index: 2750` (above share, 2700; below toasts and In-app dialogs), close button `#global-search-close-btn`. This gives for free: click outside (`modals.ts:50-60`), Android Back (`mobileNav.ts:87`), `inert` behind and focus return (`installFocusGuard`, `modals.ts:101`). Opening focuses the input in the same turn; no other focus code.
- `globalSearchDialog.ts`: `initGlobalSearch({ items: () => Promise<SearchItem[]>, open: (item) => void, cloverUrl: (q) => string })`.
  - Combobox: focus stays in the input (`role="combobox"`, `aria-expanded`, `aria-controls`, `aria-autocomplete="list"`, `aria-activedescendant`); `role="listbox"` with named `role="group"`s and `role="option"` rows with `aria-selected`; `role="status"` for "No results". Rows escaped with `escapeHtml`. First row active; arrows wrap and scroll the row into view; Enter clicks it, a tap is the same click.
  - A keydown listener on the modal handles Escape (clicks the close button), arrows and Enter, each with `preventDefault` + `stopPropagation` (Reels listens for arrows on `document`, `main.ts:9091`). `imeComposing` first. Everything else passes, so Ctrl+K still reaches `shortcuts.ts`.
  - The button carries `#feed-search-input`'s text only while the button itself is visible; the text is selected, so typing replaces it. The feed's box and filter are not touched.
  - Do not open over `.app-dialog-backdrop, .lightbox, .gif-picker-overlay`; if after showing it is not the last of `openModals()` (version dialog, z 10000), hide it again.
  - Items are collected once per opening (shortcut: a moderation change shows at the next opening; the post and profile views check again).
  - Last row, only with a query: `<a role="option" target="_blank" rel="noopener noreferrer">` to Clover Search; `main.ts:3782` and this row share one URL function.
- Choosing: close the search, then the other open popups, top first, with `closeModal` on `openModals().filter(m => m.matches(".modal-overlay"))` (their own close button, so videos stop; not `closeOtherPages`, which only hides), then open. Rail pages: `openUserProfile`, `openCommunitiesPage` and `showFeed` replace them; a post opens over the page, as from Rooms.

### Layout
Icon button `#global-search-btn` right after `#feed-search-input` (`index.html:181`), `aria-label="Search everything"`, title with Ctrl+K. Desktop: `.feed-head` is a flex row, the input keeps 220px (`07-radici-structure.css:299`). At 768px and below it is a grid `minmax(0,1fr) auto auto` with the input on all of row 3 (`:554-601`): input `grid-column: 1 / 3`, button column 3 row 3, under the avatar (hidden for guests, the column then takes the button's width). Dialog: card near the top so the phone keyboard does not cover it, list scrolls inside, input at least 16px, rows at least 44px; the active row has an outline in forced colours. Check 320, 390, 769, 1024 and 1280px.

### Feed search box (req. 10)
`main.ts:3815-3820`: add `getAuthorDisplayName(p.author)` and `@` + `freenet.handleOf(p.author)`, lower case.

### Moderation, 3 layers
1. No media is shown; names, titles and text go through `maskText`.
2. `getModerationPolicy(knownPosts())` + `visibleSearchPosts`; rooms through `collectRoomShares`. Tags come only from visible posts.
3. Every result leads to a view that has Report and Hide author (post card, profile, Rooms card, Communities).

### Private data
`collectSearchItems` has no input for messages, DMs or mail. Only the names of my rooms are read. Nothing is stored; the query leaves the device only by opening the Clover row.

### Interface languages
Every new text goes in `de`, `es`, `fr`, `it`, `pt`: `static.ts` (markup), `main.ts` (script), `guide.ts` (Guide). Enforced by `i18nBuild.test.ts:24-31` (same keys everywhere and **exact counts**, 3396 app and 288 guide: update them) and `e2e/i18n.spec.ts`. `i18n.test.ts` tests the engine only. `guide.test.ts` refuses `<input>`, `**` and backticks in the Guide; `noNativeDialogs.test.ts` needs no change. Counts to raise by one: `popupFocus.test.ts:42` (14) and `e2e/popup-focus.spec.ts` (13).

## Tasks
- [x] [core] core-1: `globalSearch.ts` as in the Plan, `hashtagsIn` and `plainCaption` in `caption.ts` (`trendingTags` uses the first).
- [x] [core] core-2: `roomsPage.ts`: `listed(communities)` and `open(query?)`.
- [x] [core] core-3: `shortcuts.ts`: Ctrl/Cmd+K, `getActiveView`, and the `Ctrl + K` entry in `SHORTCUTS_LIST` ("Search everything", Navigation).
- [x] [ui] ui-1: `index.html` and CSS: button, dialog, row in the shortcuts window (`Ctrl` + `K`, `messenger-hide`), both themes, all widths of the Plan.
- [x] [ui] ui-2: `globalSearchDialog.ts` (after: core-1, ui-1).
- [x] [ui] ui-3: `main.ts`: `initGlobalSearch` wiring, openers, shared Clover URL, WoT cover condition of `:3165-3170` made a function for the card and `isCovered`, feed box by author name and handle (after: core-1, core-2, ui-2).
- [x] [ui] ui-4: texts: a line in the dialog that messages and mail are never searched, Guide ("Search beyond Radica" no longer only posts, "Keyboard shortcuts"), `updates.ts`, 5 locales (after: ui-1, ui-2, ui-3).
- [x] [test] test-1: `tests/globalSearch.test.ts` (accents, ranking, limits, key prefix, page names in Italian and English, every page of `index.html` but Welcome and Profile in `SEARCH_PAGES`, each rule of `visibleSearchPosts` with my own posts kept, masking, no invite link or key in any row, room dedupe), `shortcuts.test.ts` (Ctrl+K in a textarea, with a page open, repeat, IME, Messenger, toggle), `roomsPage.test.ts` (`listed` makes no read and follows a new hide; `open(query)`), `caption.test.ts`; raise the counts (after: core-1..3, ui-4).
- [x] [test] test-2: `e2e/global-search.spec.ts`: Ctrl+K from a half-written post, find a person and a post, Enter, draft kept; Escape returns the focus, also over the shortcuts window and with a More menu open; a hidden author is not found; a room not joined opens Rooms without joining; 320px without overflow, both themes. Then `npm test`, `npm run build`, `npm run e2e`, `CHANGELOG.md`, `docs/FEATURES.md`, close the spec (after: test-1).
