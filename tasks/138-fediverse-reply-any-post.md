# TASK-138: Reply to any Mastodon post from Radica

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
🟡 IN_PROGRESS
