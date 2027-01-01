# TASK-184: Honour Viso app key revocations

## Context & Goal
Scobru (2027-01-01) asked for a PR that makes Radica honour the revocations made in Viso ("Authorized apps", scobru/viso PR 29), frontend only. Today a key revoked in Viso can still write in Radica and everybody sees it.
Rule (`docs/dapp-integration.md` "Honouring revocations" and `docs/resources.md` in scobru/viso): a certificate is void when its app key has a `revoked:<app key>` slot with `cert.ts <= slot.time_ms`; a newer certificate for the same key is valid. A failed or stale read means "unknown", not "not revoked".

## Requirements
1. Every reader (feeds, comments, likes, profiles, follows, logs, direct messages, rooms, LAN) stops showing what was signed under a void certificate, also when the revocation is learned after the record was shown.
2. Only a slot signed by the persona counts. What is known stays known through a miss, an older copy, a destroyed persona and a restart.
3. No contract change, no new record format. What is stored and pushed does not change.
4. My own device says so when its sign-in was revoked. After a new sign-in my name, my message key and my follows work again.
5. Guide, updates, docs, every locale, tests.

Out of scope: enforcing it in the contracts (see below), the attester and the bridges, Viso custom profile fields.

## Reality check
- `verifyAuthorSignature` looked like the place, but it also decides what is **stored and pushed**. Refusing there would delete records the contract still holds: each sync would fetch and drop them again, a dropped tombstone would bring back a deleted post and queue it for ever (`requeueLostDeletions`), and saving my feed would erase my follow list. So signatures are checked as before, and the revocation is a **filter for readers**: `LogStore.entries` / `verified`, `FeedStore.getFeed` / `peerPosts` / `followingOf`, the LAN packets.
- The signature caches therefore need no change: a cached "valid" means the signature is good, and the revocation is asked at read time. Memoized folds follow `Revocations.version`.
- `writeChat` keeps local messages the log lacks ("not received yet"): it must be given the hidden entries too, or their messages stay.
- Radica asks Viso for its shared key (`key=v1`), the same on every device: my profile's `enc_pub` does not change with a new sign-in, so `syncOwnFeed` would not sign the profile again. Without that, others have no key to write to me.
- `migrateOwnFeed` signs my posts again on a fresh browser: it must skip void ones.

## Plan
No wire format, contract or signed message changes, so old records are not concerned.

- `ui/src/visoRevocations.ts` (new): `createRevocations({ lookup, storage, isConnected, onRevoked, now })` -> `isVoid(author, cert)`, `recheck()`, `version`. Asks through `visoLookup.ts`, two at a time; again after 10 minutes, or 30 after a miss. Revocations found are kept in `radica_viso_revoked` (`sensitive`: no link may inject one).
- `ui/src/viso.ts`: `visoRevokedOf(state, pk)`, signed slots only.
- `LogStore` / `FeedStore`: `revocations` dep, filter for readers; `FeedStore.resignVoided(identity)`.
- `FreenetClient`: `keyRevoked` (rebuild chats, forget the name), `sessionRevoked`, `assertReadable` before sealing a message.

## Tasks
- [x] [core] `visoRevocations.ts`, `viso.ts`, `storageKeys.ts`
- [x] [core] filter in `logStore.ts`, `feedStore.ts`, `feedlight.ts`, `lanMesh.ts`, `freenet.ts`
- [x] [ui] notice in `main.ts`, Guide, `updates.ts`, locales
- [x] [test] `tests/visoRevocations.test.ts`, `tests/visoRevocationsClient.test.ts`

## Known limits
- **Readers only**: the contracts still accept the revoked key; old clients, the attester and the bridges still read its records. It takes effect once a reader has read the persona's Viso page, which an open Radica does again every 10 minutes (30 after a read that found nothing).
- **One key for all devices**: revoking signs every device out, and signing in again turns the *same* key back on. Against a stolen secret it holds only until the next sign-in; then the way out is another persona.
- **My own old records go too**: posts, comments, messages, and also communities, rooms, handles and moderation entries I signed with that certificate. Only the profile and the follow list are signed again, as they stand on the network: if someone else had the key, check them.
- A persona that revoked and has not signed in to Radica since cannot be written to: sending says why.

## Later: in the contracts
Accept a revocation `{ app_key, ts, sig }` as an update, check it against the persona (it verifies offline), keep the newest `ts` per key in state, summary and delta, and drop void records on merge. It stops the writes for everybody, but it changes the feed and log wasm, so their addresses: a new generation to carry forward (`legacy.ts`). The site's address would not change.

## Status
🟢 DONE (2027-01-01). Tested with signed identity states in the published format, not against a live Viso contract on a node.
