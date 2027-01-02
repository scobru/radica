# TASK-188: The save icon does not light up on a saved post

## Context & Goal
Reported by the maintainer with a screenshot (Italian interface, desktop, Modern layout): after saving a post only the notice
says so; the bookmark icon looks the same as before, while a liked post has a filled heart.

Cause, from the code: the state is right (`toggleSaved`, then `redrawCard`; `aria-pressed="true"`, class `liked`), but the saved state
draws the same outlined `bookmark` icon. Only its thin line turns from grey to `--primary`, which is also the hover colour, so the
change is hardly visible. Like and Dislike swap to `heartFilled` / `thumbsDownFilled`; there is no filled bookmark.

## Requirements
1. A saved post shows a filled bookmark in the accent colour (`--primary`): the quick button of the Modern layout, **Save** in the post's "⋯" menu
   (today red, as it shares Like's class) and **Save** in Communities. Unsaved stays outlined.
2. It changes as soon as the button is pressed, both ways, and is still there after a reload.
3. No new text, no change to what is stored.
4. An e2e test in a real browser fails without the fix.

## Status
🟢 DONE (2027-01-02)

## Reality check (2027-01-02)
Still true; nothing of it has shipped. Checked by reading the code, not run in a browser.
- **Reproduction**: Modern layout, press the bookmark under a feed post, move the pointer away: the notice shows, `aria-pressed` is `true`,
  the icon is still an outline. The same in the post's "⋯" menu and in Communities, where only the label turns to **Saved**.
- **Redraw is right where the notice shows.** Feed: the click handler finds the post in `timelinePosts`, `redrawCard` drops the cached card
  and draws it again (`saved` is also in the card's cache signature). Single post view: `redrawCard` ends in `renderSinglePostIfOpen`, never
  cached. Saved feed: `reloadPosts`. Communities: `renderCommunitiesPage`. After a reload the state is read again with `isSaved`.
- **Profile and wall**: the profile window draws its own tiles, with no Save button. A wall opened in the feed is the feed.
- **Colour in Communities**: `.reddit-footer-btn.active` is `--text-main`, and the open **Comments** button uses it too, so Save needs its own class.
- **Separate gap, not in this plan**: in the single post view, a post that is not in `timelinePosts` (opened from a link or a profile) is not
  found by the handler: Save does nothing and shows no notice. It is not this bug, where the notice does show.

## Plan
- `ui/src/icons.ts`: `bookmarkFilled` (name type and drawing): the `bookmark` path with `fill="currentColor"`, as `heartFilled`.
- `ui/src/main.ts`, `buildPostCardHtml`, quick button and "⋯" menu: `bookmarkFilled` when `saved`; class `saved` instead of `liked`.
- `ui/src/communitiesRail.ts`, Save in the thread footer: `bookmarkFilled` when `saved`; class `saved` instead of `active`.
- CSS, `color: var(--primary)`: `.action-btn.saved` in `03-posts.css`, next to `.liked`; `.reddit-footer-btn.saved` in `12-communities.css`,
  after the `:hover, .active` rule so it also wins on hover. Delete the `.ml-quick-save-btn.liked` rule in `20-modern-layout.css`, no longer needed.
- No handler, data, wire format, string, guide or `CONTEXT.md` change. Moderation: does not apply, no user content is added or shown.

## Tasks
- [x] [ui] ui-1: the icon, markup and CSS changes above; `ui/src/updates.ts` entry dated 2027-01-02 (fixed: a saved post shows a filled bookmark).
- [x] [test] test-1 (after: ui-1): new `ui/e2e/saved-icon.spec.ts`, which must fail without ui-1: save with the Modern quick button, pointer moved away: filled icon in `--primary` there and in the "⋯" menu, same after a reload, outlined after unsaving; and the same for Save in Communities. `npm test` and `npm run build` pass; `CHANGELOG.md` entry; close this spec and its `ISSUES.md` row.
  > note: separate gap, seen while testing: a save made on my own new post before it is published is lost, as the card still has its temporary id (`tempId` in `main.ts`).
