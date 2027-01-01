# TASK-177: Message requests by Linfa level

## Reality check (2027-01-01)
Nothing of this has shipped, and nothing it rests on was removed. Corrections to the design notes (the Plan wins where they differ):
- **Not like `radica_pinned_chats_`**: that key may travel in the page URL (`hashSafe`). Who I accepted is as private as `radica_hidden_users`: `sensitive` + `durable`, never `hashSafe`.
- **Backup**: the default merge (`{...backup, ...local}`) would replace the whole `passed` map. It needs its own branch. A key also exists for people who never chose a level (a pass is stored on every send), so `min` is absent until chosen and a backup can still bring the choice back.
- **Early writes**: `durable.start` restores a key only when the page has none. A write before `durable.ready` would lose the stored setting. Hence the select stays disabled until the restore, and the pass stored on send waits for `durable.ready`.
- **Chat open = feeds paused**: `freenet.refresh(pk)` does nothing while the chat is open (`feedsPaused`), so the level check needs `force`.
- **"For good"** (requirement 6): following and having written are only live facts (unfollow, disappearing messages). The background pass stores them as accepted when it sees them.
- **Past the cap** a person who reaches the level must still leave Requests: that pass is kept in memory for the session.
- **Chat I start**: an open empty chat is in the list without being a stored peer, so the predicate asks whether the conversation is stored (`hasConversationWith`), not whether the row exists.
- **Secret Chats of hidden authors** are still listed and counted today (only blocked ones are dropped), so **Hide author** would leave the request there. List and badge get the same filter as direct messages.
- **Persona change** always reloads the page (`signOut`), so painting the select in `reapplyDurablePreferences()` covers sign-in, restore from the node and backup import.

## Context & Goal
Scobru (2027-01-01) wants to slow down unwanted private messages without blocking anybody. Each person can choose the lowest Linfa level (the plant on a profile, `linfa.ts`) that someone they do not follow needs for their private messages to land in the normal chat list. Everything below waits under **Requests**. Off by default: a sincere newcomer has as little Linfa as a spammer.

Today Messenger has no such thing: a direct message from anybody opens a conversation in the list, counts on the Chat badge and plays the sound. Only hidden authors are dropped. (Activity already puts people outside the network under "Others", and a call rings only if I have written to the caller, `canRingMe`.)

## Requirements
1. **Setting** "Message requests" in Settings (also in the Messenger app): a select with **Off** (default), **Seedling**, **Sapling**, **Young tree**, **Tree**, each with its points from `STAGES`. Kept per persona, survives a restart and is part of the backup.
2. With a level chosen, a direct message or Secret Chat from a person goes to **Requests** unless one of these is true: I follow them; I have written to them (in the DM or the Secret Chat); I accepted them; their Linfa, **as the profile plant shows it to me**, reaches the level. Notes (myself) never goes there. Groups, channels and Freenet Mail are not touched.
3. **Nothing is deleted, refused or answered**: the messages stay stored as now, the sender is not told. Turning the setting off puts every conversation back in the list.
4. While a conversation is a request it is not in the list under All, Unread or DMs, does not count in the Unread chip or the Chat badge, makes no sound or system notification, and its Activity entry goes under "Others". Typing in the search field does find it.
5. A **Requests** chip with the number of waiting conversations appears in the filter bar only when there is at least one (or while it is the chosen filter); rows look like any other row.
6. An open request shows a banner at the top of the thread: who it is from, why it is here, and the buttons **Accept** and **Hide author** (the existing path). Accepting, following or replying moves it to the normal list for good. Reading it does not.
7. Opening the chat page must not open a request by itself (`openChatBtn` opens the first chat peer, which marks it read).
8. A chat that I start with somebody I do not follow is never a request.
9. The level must be worked out from that person's feed, which may take a while or fail. Until it is known the conversation waits in Requests; when the level is reached it moves to the list (and only then counts and sounds). Someone who passed stays passed for the levels reached, so chats do not jump back and forth when the node holds fewer posts (for example after a restart).
10. All text in every locale; Guide, updates, changelog, docs, CONTEXT; unit tests and one e2e.

Out of scope: living posts / watering (another thread), filtering group invitations, mail, a read-receipt change, any record on the network.

## Design notes (for the architect to check)
- New `ui/src/messageRequests.ts`, no DOM: one stored key per persona, e.g. `radica_dm_filter_<me>` = `{ min: number, passed: { [pubkey]: stageIndex } }`. Accepting or writing stores the highest value, reaching a level stores that stage: one map answers both. Validate on read. Register it like `radica_pinned_chats_` (`storageKeys.ts`, `durable.ts`, `stateBackup.ts`). Do not let strangers grow the durable package: nobody below the level is stored, and automatic passes stop being stored past a cap (accepted ones always are).
- Gathering posts for a Linfa total exists twice in `main.ts` (`showLinfa`, `linfaForAuthors`): share one helper, do not add a third. Count with `linfaOf` + `stageOf`, not `linfaGreenhouseWeight`, so the filter agrees with the plant on the profile.
- "I have written to them": `hasMessageFrom` on my stored copy, as `canRingMe` does. Also record a pass when I send, since clearing a chat or a disappearing timer removes that proof.
- Check levels one person at a time in the background, not again for the same person within some minutes; redraw the list and badges only when somebody passes.
- One predicate used by the list (`messengerInbox.ts`), the badge (`updateChatBadge`), notifications (`notifCounts`) and `openChatBtn`.
- Moderation: no new content is created or shown. Hide author is in the banner; report stays where it is.

## Status
🟢 DONE (2027-01-01)

## Plan

No contract, wire format or signed message changes, so old records are not concerned. One device/persona key:
`radica_dm_filter_<me>` = `{ min?: 0|1|2|3|4, passed: { [64-hex]: 1..ACCEPTED } }`. `min` and `passed` are indexes of `STAGES`; 0 = Off, absent = never chosen (Off).

### `ui/src/messageRequests.ts` (new, no DOM): exact exports
```ts
export const REQUEST_LEVELS = [0, 1, 2, 3, 4] as const;   // indexes of STAGES, 0 = Off
export const ACCEPTED = STAGES.length;                    // above every stage
export const AUTO_PASS_CAP = 500;                         // stored passes below ACCEPTED
export const RECHECK_MS = 10 * 60_000;
export const RETRY_MS = 30_000;                           // after a feed that could not be read
export interface DmFilter { min?: number; passed: Record<string, number> }
export const dmFilterKey = (me: string): string => `radica_dm_filter_${me}`;
export function parseDmFilter(raw: string | null): DmFilter;            // drops anything invalid, never throws
export function mergeDmFilter(local: string | null, backup: string | null): string;
export interface MessageRequestsDeps {
  store: Pick<Storage, "getItem" | "setItem">;
  me(): string | null | undefined;
  isFollowed(peer: string): boolean;
  hasWritten(peer: string): boolean;
  hasConversation(peer: string): boolean;
  linfaTotal(peer: string): Promise<number | null>;       // null: could not read the feed now
  onPass(): void;                                         // somebody left Requests by level
  now?(): number;
}
export interface MessageRequests {
  level(): number;                                        // 0 without a persona
  setLevel(level: number): void;                          // also forgets the recheck times
  isRequest(peer: string): boolean;
  accept(peer: string): void;
  check(peers: string[]): Promise<void>;
}
export function createMessageRequests(deps: MessageRequestsDeps): MessageRequests;
```
- `isRequest`: level > 0, peer not me, `hasConversation`, and none of: followed, written, `passed[peer] >= level`, session pass >= level. Keep the last parsed value by its raw string: this runs for every row on every redraw.
- `mergeDmFilter`: `min` = local, else the backup's; `passed` = highest per person; cap applied to the automatic ones.
- `check`: does nothing when Off. First stores `ACCEPTED`, in one write, for peers followed or written to. Then one runner, one person at a time, over the remaining requests not checked within `RECHECK_MS` (`RETRY_MS` after `null` or a throw). Before storing a result it checks that persona and level are still the same. Stage >= level: store the stage (in memory past the cap), then `onPass`. Below: store nothing.

### Wiring (core)
- `freenet.ts`: `public hasWrittenTo(peer: string): boolean` (DM or Secret Chat copy, through `hasMessageFrom`; `dmCopy` becomes a room-id reader used for both, `canRingMe` unchanged) and `public hasConversationWith(peer: string): boolean` (stored DM and secret peer lists through `readJson`, no network refresh). Cleared chats count: both read the stored copy, not `visibleChat`.
- `chatGlue.ts`: `export let messageRequests: MessageRequests`, created in `initChatGlue` before `createMessengerChat`. New `ChatGlueDeps`: `linfaTotalOf(pubkey: string): Promise<number | null>` and `refreshNotifications(): void`.
  - `updateChatBadge`: skip requests and, for Secret Chats, hidden authors; at the end `void messageRequests.check(all DM + secret peers that are not hidden or removed)`. `setChatStatus(true)` calls `updateChatBadge()`, so checks restart once connected.
  - `export function requestsChanged(resetSound = false)`: with `resetSound`, `prevChatUnread = -1` (changing the setting must not chime); then `refreshNotifications()` (bell and Chat badge), `messengerChat.renderThread()`, `refreshInbox(true)`. Used by `onPass`, Accept and the setting.
  - `sendActiveChatText`: when a DM or Secret Chat send succeeds, `void durable.ready.then(() => messageRequests.accept(peer))`, also when Off.
  - `openChatBtn`: leave requests out of all three candidate lists; if `S.activeChatPeer` is a request, set it to `null` first (`openChatWithPeer(undefined)` would reopen it).
- `main.ts`: `linfaPosts(authors: string[]): Promise<Post[]>` (body of `linfaForAuthors`, with its error handling) used by `showLinfa`, `linfaForAuthors` and `linfaTotalOf`. `linfaTotalOf`: `await freenet.refresh(pk, true)`; false = `null`; else `linfaOf(...).total`.
  - `notifCounts`: before `isKnownSender`, a `chat` entry of a DM or Secret Chat (not of a room) whose sender `isRequest` returns false. Chats from people outside my network stay under "Others" after acceptance, as today.
  - `initPreferences`: the two deps below; setting = `setLevel` + `requestsChanged(true)`.
- `storageKeys.ts` (`sensitive`, `durable`), `durable.ts` (`CRITICAL_PREFIXES`), `stateBackup.ts` (branch for `dmFilterKey(me)`, also when the device has no key yet).

### Interfaces between the roles
```ts
// messengerChat.ts, MessengerDeps (declared by ui, provided by core in chatGlue.ts)
isRequest?: (pubkey: string) => boolean;
/** English name of the chosen level (STAGES), shown with t(). */
requestStage?: () => string;
onAcceptRequest?: (pubkey: string) => void;      // stores the pass and redraws
// preferences.ts, PreferencesDeps (declared by ui, provided by core in main.ts)
requestLevel(): number;
setRequestLevel(level: number): void;            // stores and redraws
```
`onHideAuthor` already exists. The type check passes only with both halves merged.

### Interface (ui)
- **Setting**: `#message-requests-select` in `#settings-modal`, its own section without `messenger-hide`, `disabled` in the markup. Options built in `preferences.ts` from `REQUEST_LEVELS` and `STAGES` (`Seedling · 1+`), redrawn on `onUiLang`. Value painted and select enabled only in `reapplyDurablePreferences()`: `initPreferences` runs at load, before the restore.
- **List** (`messengerInbox.ts`): `UnifiedConversation.request?: boolean` for `dm` and `secret`; secret peers also pass `isBlockedPeer`. Filter `"requests"` shows only requests; any other filter leaves them out unless the search has text. Unread chip leaves them out. Chip `#rm-chip-requests` (`data-filter="requests"`, count `#rm-chip-requests-count`) is `hidden` at 0 unless chosen; `display: inline-flex` needs a `[hidden]` rule.
- **Banner**: `#rm-request-bar` in `messengerShell.ts` after the pinned bar, outside the scroller (the existing stream banner scrolls out of view). `renderThread` shows it when `isRequest(st.peer)` and the peer is not blocked, and hides it before the no-conversation return. Text: "You do not follow {name} and, as far as this node sees, their Linfa has not reached {level} yet. They are not told." True also while the level is unknown. Buttons **Accept**, **Hide author**; they wrap at 390 px.

### File ownership
- **core**: `messageRequests.ts`, `freenet.ts`, `chatGlue.ts`, `main.ts`, `storageKeys.ts`, `durable.ts`, `stateBackup.ts`.
- **ui**: `messengerChat.ts`, `messengerInbox.ts`, `messengerShell.ts`, `messengerChat.css`, `preferences.ts`, `updates.ts`, `locales/*`, `ui/index.html`.
- **test**: `ui/tests/`, `ui/e2e/`, `CHANGELOG.md`, `docs/`.

### Moderation, 3 layers
1. Local: no new content; names and previews use the existing escaping and masking paths.
2. Hidden and blocked authors never appear in Requests, nor in its count, and are not checked.
3. Manual: **Hide author** in the banner; **Block** stays in the drawer. Direct messages have no report today, unchanged.

### Choices made (closest to the requirements)
- The rule is per person: DM and Secret Chat move together. Starting a chat counts once my first message is sent; if they write before that, it is a request until I answer.
- A request that was the last open chat is not reopened by the Chat button.
- A failed send is not a reply: the conversation goes back to Requests.
- Calls follow their own ring rule, unchanged.

## Tasks

- [x] [core] core-1: `messageRequests.ts` with the exports above; key in `storageKeys.ts`, `durable.ts`, `stateBackup.ts`.
- [x] [core] core-2: `freenet.ts`: `hasWrittenTo`, `hasConversationWith`.
- [x] [core] core-3 (after: core-1, core-2): `chatGlue.ts` and `main.ts`: everything under Wiring, including the `MessengerDeps` and `PreferencesDeps` values.
- [x] [ui] ui-1: `messengerChat.ts` deps, `messengerShell.ts`, `messengerInbox.ts`, `messengerChat.css`: `request` flag, filter, chip, banner. Parallel with core.
- [x] [ui] ui-2 (imports `REQUEST_LEVELS`, after: core-1): `preferences.ts` and the Settings section in `ui/index.html`.
- [x] [ui] ui-3 (after: ui-1, ui-2): all new strings in the 5 locales (`de es fr it pt`; stage names exist in `pages.ts`, "Accept" and "Off" in `static.ts`), Guide section beside "Linfa and reposts" with the 5 `guide.ts`, `updates.ts` entry.
- [x] [test] test-1 (after: core-1, core-2): `ui/tests/messageRequests.test.ts`: every reason in requirement 2; Off; Notes; chat without stored peer; corrupt key; level raised and lowered; fewer posts later; unfollow after a pass; cap and session pass; `null` then retry; throw; persona or level changed during a check; one check at a time. `stateBackup`, `durable`, `storage` tests: merge both ways, absent `min`, never in the URL hash.
- [x] [test] test-2 (after: core-3, ui-3): Playwright in `ui/e2e/chat-modals.spec.ts` (no node needed): level set, stranger's message gives no badge and no row under All, search finds it, the Chat button does not open it, chip and banner, reading keeps it there, Accept moves it, Off brings all back, reload keeps the setting; 390 px and 1280 px.
- [x] [test] test-3 (after: test-1, test-2): update the key counts in `ui/tests/i18nBuild.test.ts`; `npm test`, `npm run build`; `CHANGELOG.md`, `docs/FEATURES.md`.
