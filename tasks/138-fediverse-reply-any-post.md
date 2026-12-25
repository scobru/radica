# TASK-138: Reply to any Mastodon post from Radica

## Reality check (2026-12-25)
Still true, nothing shipped yet, no product question open. Found in the code:
- `FedlinkClient.reply` → `check` already takes any https address outside the bridge (`remoteUrl`), so the client and the
  wire format need no change. Only the UI asks for a card.
- `#fedi=` reads as a plain feed hash today: `applyShellHash` would close the pages, `checkUrlPostHash` ignores it.
- `withRoute` returns the hash unchanged when it already names the visible route, so adding a key to `ROUTE_KEYS` alone
  would leave `fedi=` there on the feed (an invalid link).
- The iframe's `hashchange` listener skips 300 ms after a `popstate`, and a fragment change can fire both.
- Signing in reloads at `linkBase()`, without the hash: a guest has to open the link again after signing in.
- **Release order**: a web address (`/@name/123`) as `in_reply_to` needs the bridge half deployed; before that only
  ActivityPub ids are sure to work.

## Context & Goal
Radica can already answer a fediverse post, but only from a card, so only posts of accounts the persona follows
(TASK-105). Scobru (2026-12-25) wants to comment on any Mastodon post: on mastodon.social he pressed Reply, typed his
Radica handle in Mastodon's "sign in to continue" dialog, and Mastodon sent him to
`https://<bridge host>/authorize_interaction?uri=<post>`, which the bridge does not serve.

Two halves:
- **Bridge** (scobru/fedlink, separate PR, not part of this repo): serves `/authorize_interaction?uri=…` with a button
  that opens `http://127.0.0.1:7509<Radica's app path>#fedi=<encodeURIComponent(uri)>`. It also accepts a post's web
  address as `in_reply_to` and resolves it to the post's ActivityPub id. The wire protocol does not change.
- **Radica** (this task): understands `#fedi=` and has a form to answer a post by its address.

## Requirements
1. Identity → Fediverse has a "Reply to a post" form: post address (`https://…`), text, Send. It uses the existing
   `FedlinkClient.reply`, the same limit (`MAX_REPLY_CHARS`), the same on-device text check and confirmation as the
   card composer (share that code, do not copy it), and the same privacy confirmation as Follow (`privacyOk`).
   Disabled like the Follow form when there is no bridge, no connection or no claimed handle.
2. `#fedi=<uri>` (at boot, on hashchange, and forwarded by the Freenet shell) opens Identity → Fediverse:
   - a post address fills the reply form and focuses the text;
   - an account (`acct:user@host`, `user@host`, or a URL whose path is only `/@name`, `/users/name` or
     `/ap/users/id`) fills the Follow field instead, because Mastodon uses the same link for Follow;
   - anything else (other schemes, credentials, over 2048 characters, an address on the bridge itself) is ignored with
     a short message.
3. A link only fills a field. It never sends, follows or claims by itself: any web page can link to it.
4. The address is remote input: it reaches the DOM only through `.value` / `textContent`.
5. The form keeps its content while the user claims a handle, and `fedi=` leaves the hash once it was applied.
6. Radica cannot show the post itself (the node's CSP blocks remote servers): the form links the original instead.

## Out of scope
Liking or boosting a post by address, a preview of the post, threads.

## Status
🟢 DONE (2026-12-25)

## Plan
No contract, signed message or storage change: a reply is the same outbox `post` with `in_reply_to`, old records read as before.

**Files.** `[core]`: `ui/src/fedlinkWire.ts`, `ui/src/pageHash.ts`. `[ui]`: `ui/src/fediGlue.ts`, `ui/src/main.ts`,
`ui/index.html`, `ui/src/styles/19-fediverse.css`, `ui/src/updates.ts`. `[test]`: `ui/tests/`, `CHANGELOG.md`, `README.md`.
Core goes first, then ui, then test.

**Classifier** (`fedlinkWire.ts`, next to `followTarget`, pure):
`fediLinkTarget(value: string, bridgeDomain: string, allowHttp = false): { kind: "post" | "account"; value: string } | null`
- trim, drop a leading `acct:`, then `followTarget` (it covers scheme, credentials, 2048 characters, the bridge's own hosts);
  null stays null.
- not a URL → account. A URL whose path is only `/@name`, `/users/name` or `/ap/users/id` (optional trailing `/`) →
  account. Any other URL → post.

**Hash** (`pageHash.ts`):
- `fediOfHash(hash): string | null`: the decoded `fedi=` value (`""` when empty), null when there is no such key.
- `"fedi"` joins `ROUTE_KEYS`; `withRoute` skips its early return when the hash has `fedi=`, so the next `syncPageHash`
  removes it on any route and tells the shell. `isWaitingLink` is false with `fedi=`, so boot syncs too.
- `routeOfHash` stays as it is: `page:identity` for a `fedi=` hash would make `applyShellHash` stop at "already shown".

**Routing** (`main.ts`): one `applyFediHash(hash): boolean` (false without `fedi=`; else hands the value to the glue, then
`syncPageHash()`, true). `fedi=` wins over any other key. Called first in:
- `routeHash` (boot);
- `applyShellHash`, after `checkUrlInviteHash()` and before `routeOfHash`, so it never reaches the "close pages" branch;
- the `hashchange` listener, before the 300 ms `popstate` guard (safe: an applied link is no longer in the history entry).

**Applying a link** (`openFediLinkTarget(value)`, exported by `fediGlue.ts`; new dep `openFediTab: () => openIdentityModal("fediverse")`):

| Who / what | Result |
|---|---|
| Invalid value | Toast "This link is not a fediverse post or account."; nothing opens or closes |
| No bridge (testnet) | The tab opens and shows its "No bridge" reason; nothing is filled |
| Guest | The tab opens on its "Sign in first" note, toast "Sign in, then open the link again."; nothing is filled |
| No claimed handle, or still connecting | The tab opens, the field is filled but disabled; the claim status explains |
| Claimed and connected | The field is filled; focus on the reply text (post) or the Follow field (account) |

Standalone Messenger without an identity keeps its sign-in gate (`routeBootLink("")`): the link is dropped.
Fields are disabled until the bridge connects, so the glue remembers the wanted focus and `renderTab` gives it once, when
the form becomes enabled, only if the tab is open and the user is not typing in another field. `renderTab` never writes the
values, so the content survives a claim.

**Form** (`fediGlue.ts`): `sendReply` splits into a shared `sendReplyText(c, object, text, btn): Promise<boolean>` (empty and
length checks, `analyzeTextContent` + confirmation, `withBusy`, error toast, outbox state, success toast); the card and the
form both call it, and the card behaves as now. The counter text is shared too. The form refuses an address that
`fediLinkTarget` does not call a post (inline error), then `privacyOk`, whose dialog says "Reply" instead of "Follow" for
this caller. Cleared only after a successful send. "Open original" is an `a.fedi-link` (existing safe opener), hidden
without a valid post address; its `href` is set as a property from the validated address, the one use outside
`.value` / `textContent`.

**Moderation.** Layer 1: the shared `analyzeTextContent` check. Layers 2 and 3: nothing new is displayed, so there is no
author to filter and no card to Report or Hide; answers arrive through the existing cards and Activity.

## Tasks
- [x] [core] core-1: `fediLinkTarget` in `ui/src/fedlinkWire.ts`.
- [x] [core] core-2: `fediOfHash`, `"fedi"` in `ROUTE_KEYS`, `withRoute` and `isWaitingLink` in `ui/src/pageHash.ts`.
- [x] [ui] ui-1: "Reply to a post" section after `#fedi-follow-section` in `ui/index.html`: `fedi-reply-section`, `fedi-reply-form`, `fedi-reply-url`, `fedi-reply-text`, `fedi-reply-count`, `fedi-reply-btn`, `fedi-reply-error`, `fedi-reply-original`; reuse the `.fedi-follow-form` styles, add `textarea` to the panel's `:disabled` rule in `19-fediverse.css`.
- [x] [ui] ui-2: `fediGlue.ts`: `sendReplyText` shared with the card, the form's send / counter / original link, `privacyOk` wording, enable and disable in `renderTab` (with `describedByReason`). after: core-1, ui-1
- [x] [ui] ui-3: `openFediLinkTarget` in `fediGlue.ts`; `applyFediHash` and its three calls in `main.ts`. after: core-2, ui-2
- [x] [ui] ui-4: `updates.ts` entry and a "Reply to any post" line in `#guide-modal` (Follow Mastodon accounts); say that Mastodon's Reply button needs an updated bridge. after: ui-3
- [x] [test] test-1: `fedlinkWire.test.ts`: `fediLinkTarget` posts, the account forms (`acct:`, `user@host`, three paths, trailing `/`), refusals (`javascript:`, `http:`, credentials, over 2048, bridge host and subdomain, empty). `pageHash.test.ts`: `ROUTE_KEYS` is now 10, `fediOfHash` decoding, `withRoute` drops `fedi=` on the feed and on a page and keeps `auth_state=`, `isWaitingLink`. after: core-2
- [x] [test] test-2: add the new ids to `identityTabsMarkup.test.ts`, check `fediDisabledStyle.test.ts`; source checks that `applyFediHash` comes before `routeOfHash` in `applyShellHash` and before the `popstate` guard, and that `openFediLinkTarget` never sends, follows or claims. after: ui-3
- [x] [test] test-3: `npm test`, `npm run build`; try a post link, an account link and an invalid link at boot and on hashchange, as guest and signed in; `CHANGELOG.md`, `README.md` (section 19), close the spec and its `ISSUES.md` row. after: ui-4, test-1, test-2
  > note: the hashchange listener reads the link from `e.newURL`, not `location.hash`: popstate closes the open page first and
  > that already drops `fedi=`. `ui/e2e/fedi-link.spec.ts` covers it, and the claimed state against a stubbed bridge client.
  > Not tested: a real bridge or Mastodon, a link forwarded by the Freenet shell (source check only), the desktop app.
