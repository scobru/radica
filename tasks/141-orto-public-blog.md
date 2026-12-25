# TASK-141: Read Orto blogs from their public blog contract

## Context & Goal
Scobru (2026-12-25): "radica non fetcha correttamente i blog di orto" (screenshot: a blog with 3 posts open in Orto,
signed in with Viso as the same persona as in Radica; nothing of it shows in Radica).

Orto moved public posts out of the private vault. Source of truth, scobru/orto `web/orto.js` at `ba868d6` (public repo;
the same logic is in scobru/liliput `engine/orto.js`):
- `PUBLIC_BLOG_SALT` = ASCII `orto-public-blog` (16 bytes, hex `6f72746f2d7075626c69632d626c6f67`).
- Contract params: Viso persona = `owner(32) || salt || app path` (`/v1/contract/web/<ORTO_SITE>/`); plain Orto key =
  `owner(32) || salt`. Code hash unchanged (`9dc549…`, checked against Orto's published `web/orto_vault.wasm`).
- State: same shape as before (`records["posts:<id>"]`, `data` a JSON string).
- A blog's address is its *blog key*: the owner's 32 bytes in base58 ("Copy my blog key"). For a Viso persona it is the
  persona key, i.e. the Radica pubkey (Scobru's `464b57…` = `5jQAw8QEza…`, as in the screenshot).
- Links are now `<orto>#blog=<key>` and `<orto>#blog=<key>/<post id>`; `#fblog=<payload>` is legacy but still opens.
- `authorAlias` is the blog name; when never set it is `fn_<hex>`: Orto then shows the first 10 characters of the key.

What reading Radica shows:
1. `ortoVaultKey` (`ui/src/orto.ts`) still derives the salt from `orto-vault-v1|viso|<persona>`: the private vault, which
   no longer gets posts. So `freenet.ortoBlog` finds nothing.
2. `parseOrtoUri` does not know `#blog=`: a shared Orto blog or post link shows the generic "Orto Workspace & Blog" card.
3. `ortoBlogOf` accepts only `http(s):`, `freenet:` and `#fblog=`: a pasted blog key is dropped, and a `#blog=` address is
   ignored, so someone whose Orto key is not their Radica persona cannot show their blog.
4. `ortoBlog` caches by Radica pubkey, so a changed address keeps the old blog until reload; its link home is a
   hard-coded `127.0.0.1:7509` site root instead of the blog.

## Requirements
- A profile shows the blog of the address its owner set (`#blog=` link or bare blog key), else of its own persona key.
- Read both parameter forms in parallel and use the first that has posts: an owner has only one, and a miss is slow.
- Links open the live blog/post on Orto (`#blog=<key>/<id>`) at the reader's node.
- A `#blog=` link in a caption shows a card filled from Freenet (post title, excerpt; or blog name and post count), in feed,
  single post and communities, like Delta's `fillDelta`. While loading or when missing it is still a working link.
- `#fblog=` links and cards keep working. No signed message, contract or stored format changes.
- Out of scope: blogs on an Orto web server (`https://<server>/blog/<user>`): the node's CSP blocks reading other servers.

## Status
🟢 DONE (2026-12-25)

## Reality check (2026-12-25)
All four findings hold in the code; nothing of this has shipped. The BLAKE3 of Orto's `web/orto_vault.wasm` is still
`ORTO_VAULT_CODE_HASH`. Running today's parser on a `#blog=<key>/<id>` link returns only `isOrtoSite` (generic card). Also found:
- `renderOrtoBlog` waits for the first GET before it reads the owner's `orto/` log. A persona without a blog often times out
  instead of "not found", so an address set by its owner would show only after that wait.
- `parseOrtoVaultPosts` passes `id` and `authorAlias` through as they come: a number there would throw in later string code.
- `ortoVaultKey` is used only by `ortoBlog` and its test, `OrtoBlog.url`/`.author` only by `ortoBlog` and `renderOrtoBlog`: safe to change.
- Radica's Viso persona key is the Radica pubkey, so a blog key can be a hidden author's.
- Not checked: a live read from a Freenet node (none here). The vectors in test-1 check the derivation against Orto's code only.

No product decision is open.

## Plan
**`ui/src/orto.ts`** (reuses `fromBase58`/`toBase58`; must not import `caption.ts`: `caption` -> `freetunes` -> `orto` would be a cycle)
- `ortoBlogKey(input): { hex, key, postId? } | null`: `#blog=<key>[/<id>]` (also `#/blog=`, `&blog=`), or the whole input a bare
  key. A key is base58 or 64 hex that decodes to exactly 32 bytes; `hex` is lowercase, `key` base58, `postId` percent-decoded
  (a bad escape stays as typed). Anything else is null, never a throw.
- `ortoVaultKey` is replaced by `ortoBlogKeys(hex): [ContractKey, ContractKey]`: `owner || salt || ORTO_PATH` and `owner || salt`,
  salt = ASCII `orto-public-blog`. The private-vault derivation goes away. `ORTO_PATH` is a constant, never this page's path.
- `readOrtoBlog(hex, getRaw): Promise<OrtoBlog | null>`: both GETs start together. `Promise.any` over "read, parse, reject when
  there are no posts": the first form **with posts** wins without waiting for the other; an empty, missing, failed or slow form
  never hides the other; null only when both are done without posts.
- `OrtoBlog` becomes `{ title, posts, key? }` (no `url`, no `author`). `title` as in Orto: the newest post's `authorAlias`, or the
  key's first 10 characters when it is missing or starts with `fn_`. `parseOrtoVaultPosts` turns `id` and `authorAlias` into strings.
- `ortoBlogHref(origin, key, postId?)`: `<origin><ORTO_PATH>#blog=<key>[/<encoded id>]`. `ortoPostHref` stays for `#fblog=` only.
- `parseOrtoUri` returns `blog` for a valid `#blog=`, after `#fblog=` and before the site check; `ortoInCaption`'s pattern learns
  `#blog=`. An invalid key on the Orto site keeps the generic card; elsewhere no card.
- `ortoCard`: for `blog`, a placeholder with `data-blog="<hex>"` and `data-post`, a working link and a neutral title ("Post on Orto" /
  "Blog on Orto"), never "Loading...", so a miss needs no change. The `#fblog=` and generic cards carry no `data-blog`.
- `fillOrto(root, freenet, { mask, hidden })`: like `fillDelta`, on `.orto-card[data-blog]:not([data-state])`. Known post: title, blog
  name, excerpt, date. No post id, or a post not in the blog: blog name and post count. Every remote string is masked, then escaped.

**`ui/src/freenet.ts`**
- `ortoBlogOf` also accepts whatever `ortoBlogKey` does. The value stays as typed (Edit Profile shows it again), so never use it as an `href`.
- New `ortoBlogAt(hex)`: the per-session cache, by blog key; a null is dropped and tried again, as `deltaSite`. Two people or two
  cards with one key share one read, and a changed address reads the new blog.
- `ortoBlog(pubkey)`: address with `#fblog=` -> its one post, uncached; with a blog key -> `ortoBlogAt` of it; anything else (none,
  or a web server address) -> `ortoBlogAt(pubkey)`. A set key without posts shows nothing, it does not fall back to the persona.

**`ui/src/main.ts`, `ui/src/communitiesRail.ts`** (all callers)
- `renderOrtoBlog`: links are `ortoBlogHref` with `blog.key`, else `ortoPostHref` of the `#fblog=` post; titles go through `maskText`.
  The first draw and `refreshLog` run together, with a second draw after the refresh. A draw is dropped when the profile or
  `ortoBlogOf(pubkey)` changed while it waited, so a late persona read cannot replace the chosen blog.
- `fillOrto` in the feed, the single post and communities: `freenet`, `maskText`, and `isHiddenAuthor` (in communities
  `getModerationPolicy([]).isAuthorHidden`).

**Data**: no signed message, contract or stored format change. `orto/<pubkey>` stays `{ type: "blog", url }`; old values stay
readable, and an older Radica ignores a `#blog=` address or bare key as it does now. No `legacy.ts` work.

**Moderation, 3 layers**
1. On-device: remote titles, names and excerpts go through `maskText` (the reader's bad-words setting), which `fillDelta` does not do.
   Images are never drawn (`cleanExcerpt` strips them), so there is nothing to scan; no upload.
2. Curators, WoT, AI holds: the card is inside a Radica post, which is dropped when hidden, reported or held. When the blog key is a
   hidden author's, `fillOrto` does not fetch: the plain link stays. Orto posts have no Radica id, so none can be reported by curators.
3. Manual: Report and Hide author are on the post that carries the card; Hide author is on the profile that shows the blog.

**Left out**: web server blogs, `?blog=` links, cards in chat and repost quotes (Delta has none there either), live updates (a post
published after the blog was read shows after a reload, as Delta), masking the old `#fblog=` card.

## Tasks
- [x] [core] core-1: `ui/src/orto.ts`: `ortoBlogKey`, `ortoBlogKeys` (replaces `ortoVaultKey`), `readOrtoBlog`, `ortoBlogHref`, `OrtoBlog` shape, string `id`/`authorAlias`; header comment.
- [x] [core] core-2: `ui/src/orto.ts`: `#blog=` in `parseOrtoUri` and `ortoInCaption`, placeholder in `ortoCard`, `fillOrto`. after: core-1
- [x] [core] core-3: `ui/src/freenet.ts`: `ortoBlogOf`, `ortoBlogAt`, `ortoBlog`, imports. after: core-1
- [x] [ui] ui-1: `ui/src/main.ts`: `renderOrtoBlog` (links, masking, parallel refresh, stale draw), both `fillOrto` calls, unused imports. after: core-2, core-3
- [x] [ui] ui-2: `ui/src/communitiesRail.ts`: `fillOrto` call. after: core-2, core-3
- [x] [ui] ui-3: `ui/src/updates.ts` entry (2026-12-25); `ui/index.html`: `#guide-modal` Orto & Delta line (`#blog=…`, blog key in Edit Profile), `#modal-orto-input` placeholder "Paste your Orto blog key or link".
- [x] [test] test-1: `ui/tests/orto.test.ts`: replace the `ortoVaultKey` test with fixed vectors for both parameter forms, computed with Orto's own `vaultKey`/params (Liliput `engine/orto.js`), not with Radica's code; `ortoBlogKey` (base58, hex, leading zero bytes, 31/33 bytes, bad escape, trailing full stop, junk). after: core-2
- [x] [test] test-2: `ui/tests/orto.test.ts`: `readOrtoBlog` with a fake `getRaw`, each form in turn holding the posts while the other is null, empty, rejects, or never answers; both without posts -> null; `fn_` alias -> short key. after: core-1
- [x] [test] test-3: `ui/tests/orto.test.ts`: `ortoCard` and `fillOrto` with a stub root: post, unknown post id, blog only, missing (link unchanged), hidden author (no fetch), masked and escaped text; `#fblog=` and generic cards unchanged and not filled. after: core-2
- [x] [test] test-4: `FreenetClient` address choice (unit): none -> persona, `#blog=`, bare key, `#fblog=`, web address -> persona, `javascript:` refused, a changed address reads the new blog, a miss is retried. In the browser (`ui/e2e/`, `offline.ts`, faked `ortoBlogAt`): a filled card in the feed, single post and communities, and on a profile a late persona read that does not replace the chosen blog. after: core-3, ui-1, ui-2
- [x] [test] test-5: `npm test`, `npm run build`, `npm run e2e`; `CHANGELOG.md`, `README.md` (Orto line); with a node at hand, open the blog `5jQAw8QEza…`, else say it was not checked live; close the spec and its `ISSUES.md` row. after: all
  > note: `npm test` 1835/1835, build ok. The test-1 vectors were worked out again from Orto's `web/orto.js` constants and `web/orto_vault.wasm`
  > at `ba868d6`, without Radica's code: Viso form `6r7CwBNW…`, plain form `448un2X5…`.
  > Live check (orchestrator, 2026-12-25): the GET that `ortoBlogKeys` produces, sent to Scobru's own Freenet node, returned the posts "Hello",
  > "Links on freenet" and "Projects on freenet" (those in the screenshot) for the Viso form, and none for the plain form.
  > Not checked live: this Radica build opened on that node.
  > E2e: only the specs that touch feed, profile and cards (orto-blog, app, communities, moderation, freetunes-feed, mobile, popup-focus): 80/81.
  > The failure, `popup-focus.spec.ts:410` (newsletter panel, `inert`, line 432), is not from this change: here it failed 12 of 12 runs, on a clean
  > copy of HEAD 8 of 8. Not run: `names`, `chat-modals`, `fedi-link`, the desktop app.
