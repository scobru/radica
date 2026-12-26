# TASK-145: Saving the profile must not erase a name, bio or picture that has not loaded

## Context & Goal
Scobru (2026-12-26) lost name, picture and bio: the profile showed `Persona @5jQAw8...RBBygN` and "No bio yet.".
The feed on the node holds a signed profile with that name, an empty bio and an empty picture.
Only Save in Edit Profile (`modalSaveBtn` in `ui/src/main.ts`) builds a name of that form (`shortenKey`), from an empty name field.

1. **Edit Profile opened before my feed arrived.** The fields are filled once, from `currentProfile` (null until then), and
   Save always publishes all three. Changing only a link or a wallet therefore publishes an empty profile, and the newest wins.
2. **First steps** has the same hole: it passes `currentProfile?.bio ?? ""` and `currentProfile?.avatar_url ?? ""`.
3. **`FeedStore.migrateOwnFeed`** runs in every new browser and signs again, with the time of now, a profile that is already
   v3. If that read was stale, an old profile beats a newer one.

## Requirements
- Save publishes the profile only when name, bio or picture was edited; a field not edited keeps its published value.
- Fields not edited are filled in when the profile arrives while the window is open.
- If some field was not edited and no profile is known, read the feed first. If the read gets no answer, ask before publishing:
  a lookup of a feed nobody published often times out too, so a new user must still be able to save.
- An empty field the user cleared on purpose is published empty.
- `migrateOwnFeed` leaves a v3 profile as it is.

## Status
🟢 DONE (2026-12-26)

## Reality check (2026-12-26)
The three causes are in the code as described. The design holds, with these corrections:
- **`FeedStore.getFeed` is not a safe source for "the published value" yet.** Without a stored feed it returns no profile even
  when `radica_profile_<me>` (written by every save) has one, and a stale read in flight during a save puts the older profile
  back in the stored feed (`requeueLostDeletions` covers posts and deletions only). Today Save hides this by sending all three
  fields; keeping fields from `getFeed` as it is would bring back an old name or bio. Hence core-1.
- `updateProfile` has a third caller, `ui/testnet/seedWorker.ts`.
- `refresh()` returning a boolean breaks the types of `applyChange` (`feedStore.ts`), `FreenetClient.refresh` and `warmPeers`
  (`freenet.ts`). The other callers ignore the result.
- `ui/e2e/app.spec.ts` "a new identity is welcomed" is offline, so it will now get the question.

## Plan
No contract, wire-format or signature change: old profiles stay readable. No new kind of content: the picture upload keeps
`checkUploadImage` (layer 1), and layers 2 and 3 (curators and AI holds, Report and Hide Author) are untouched.

- `ui/src/feedStore.ts`
  - `refresh()`: `Promise<boolean>`. `true` when the read answered (`null` included) and `takeFeed` succeeded; `false` when not
    connected, paused, throttled or failed. `applyChange` awaits it instead of returning it.
  - `getFeed`: `radica_profile_<owner>` is used when the feed has no profile **or an older one** (`updated_at`), with or
    without a stored feed. Compare dates first and verify the signature only when it would be used.
  - `migrateOwnFeed`: signs the profile only if `v !== 3`. Posts, follows and deletions as today.
- `ui/src/freenet.ts`: `updateProfile(identity, edit: { display_name?, bio?, avatar_url? }, force = false)` and exported
  `ProfileUnreadError`. `undefined` keeps the published value, `""` is a value. No profile, some field `undefined` and not
  `force`: `await this.feeds.refresh(pk, true, true)`, `getFeed` again; still none and not answered: throw, nothing signed.
  `force` does not read the network again, but still keeps the fields of a stored profile.
  An empty or missing name becomes `Persona @${shortenKey(personaName(pk))}` (`shortenKey` from `html.ts`).
- `ui/src/main.ts`
  - `fillProfileFields()`: name, bio (with its height), picture and preview from `currentProfile`, skipping dirty fields. Called
    when the window opens and in `syncBody` where my newer profile is taken, if the window is open.
  - `saveProfileEdit(edit)`, shared by Save and First steps: calls `updateProfile`; on `ProfileUnreadError` asks with
    `confirmDialog`, then retries with `force`; returns `null` if the user says no.
  - Save builds `edit` from the dirty fields before any `await`. None dirty: no `updateProfile`, but still
    `applyProfile(currentProfile)` if there is one (it redraws the handle). User says no: nothing is saved, the window stays open.
  - First steps sends only `display_name`. User says no: it stays on the name step.

**Left out**: `syncOwnFeed` still signs again, with the time of now, a profile whose `enc_pub` is not this device's, so a stale
read there (Viso, new browser) can still beat a newer profile. Recovering the lost bio and picture: they must be entered again.

## Tasks
- [x] [core] core-1: `ui/src/feedStore.ts`: `refresh()` boolean, `applyChange`, newest saved profile in `getFeed`, `migrateOwnFeed` keeps a v3 profile.
- [x] [core] core-2: `ui/src/freenet.ts`: `updateProfile(identity, edit, force)`, `ProfileUnreadError`, types of `refresh` and `warmPeers`; `ui/testnet/seedWorker.ts`: new call with all three fields. after: core-1
- [x] [ui] ui-1: `ui/src/main.ts`: dirty `name` / `bio` / `avatar` (typing, upload once compressed, Reset), `fillProfileFields`, `saveProfileEdit`, Save and First steps; new strings in `ui/src/locales/it/main.ts`. after: core-2 (signature above, can start in parallel)
- [x] [ui] ui-2: `ui/src/updates.ts` entry (2026-12-26): what was fixed, and that a lost bio or picture must be entered again. No `#guide-modal` change: no new capability. after: ui-1
- [x] [test] test-1: `ui/tests/feedStore.test.ts`: `refresh` true for text and for `null`, false offline, throttled and on a failed read; `getFeed` takes a newer or only `radica_profile_`, ignores an older or badly signed one; `migrateOwnFeed` leaves a v3 profile byte-equal and signs an older one. Fix the `runs` type in `feedStoreOwnSave.test.ts`. after: core-1
- [x] [test] test-2: new `ui/tests/updateProfile.test.ts` (client set up as in `ortoBlogAddress.test.ts`): only a name keeps bio and picture; `""` clears; profile found by the read is kept; no answer throws and saves nothing; `force` or an answered `null` publishes; empty name gives the default; all three fields given: no read. after: core-2
- [x] [test] test-3: `ui/e2e/app.spec.ts`: the welcome test confirms the question; one short test (offline): save a name and bio, then change only the bio, the name stays. after: ui-1
- [x] [test] test-4: `npm test`, `npm run build`, e2e `app.spec.ts` (the only spec that opens Edit Profile; the full `npm run e2e` was not run); `CHANGELOG.md`; close the spec and its `ISSUES.md` row. `README.md`: nothing to add. after: test-1, test-2, test-3, ui-2
