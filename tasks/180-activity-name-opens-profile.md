# TASK-180: A name in Activity opens that person's profile

## Context & Goal
GitHub issue #631: clicking a name in the Activity panel ("Foo liked your comment") should open Foo's page. Today the name is plain text
(`renderNotifs`, `notifsList` click listener in `ui/src/main.ts`); only the arrow button acts, and it opens the post or chat.

## Requirements
- The sender's name is a real button (keyboard and screen reader), looks like the name does now with a hover/focus sign, and opens
  `openUserProfile(n.from)`; the Activity panel closes as it does for the other targets.
- The arrow, read and delete buttons do what they do today. Opening the profile does not mark an unrelated notification read.
- A fediverse sender has no Radica profile: check what the rest of the app does with a click on a remote author and do the same, or leave it as text.
- Bridge senders and system rows (event reminders, moderation) that have no profile stay text: check how other lists decide.

## Status
🟢 DONE (2027-01-01)

## Reality check (2027-01-01)
Nothing of this has shipped. The claims hold. Findings:
- **Fediverse**: elsewhere a remote author's name is a link to their page on their server (`fediCard.ts`), never a Radica profile. A notification does not always carry that page (`linkUrl` is the reply's address for a reply, the profile only for a follow), so the name here stays text; the arrow already opens what there is.
- **Who has a profile**: the other lists make every author with a 64-hex key clickable, bridges and the AI helper included (they are personas). Event reminders carry the host's key, so that name opens the host. Mail senders are addresses. The rule is therefore: 64-hex `from`, and the type is not `mail`.
- **Enter does not press buttons in Activity today**: `ui/src/shortcuts.ts` takes Enter in the notifications view and calls `preventDefault`, so the new button (and the arrow, read and delete ones) would answer only to Space. This must be fixed for the keyboard requirement.
- `openUserProfile` marks "X followed you" as read, as it does from everywhere. Nothing else is marked, so the requirement holds.

## Plan
No data change and no `[core]` task. Moderation: nothing new is shown; `getNotifications` already drops hidden authors, and the profile has Report and Hide author.

- `ui/src/main.ts`: in `renderNotifs`, for senders with a profile, `<button type="button" class="notif-from" data-notif-act="profile" title="<key>">name</button>` in place of the bold `span`; others unchanged. In the `notifsList` listener, `act === "profile"`: hide `notifsModal`, `void openUserProfile(n.from)`, return (no read mark, no redraw).
- `ui/src/shortcuts.ts`: in the notifications view, Enter with the focus on a `button`, `a` or `summary` returns `false` and lets the browser press it.
- `ui/src/styles/05-flat-panels.css`: `.notif-from` looks as the name does now (bold, inherited font and colour, no border or background, `text-align: start`, wraps), underlined on hover and focus; the global focus ring stays.
- New strings: none. `ui/src/updates.ts`: one entry. No `#guide-modal` change.

New terms in `CONTEXT.md`: none.

## Tasks
- [x] [ui] ui-1: `main.ts`, `shortcuts.ts`, `05-flat-panels.css`: name button and Enter on focused buttons.
- [x] [ui] ui-2: `updates.ts` entry. after: ui-1
- [x] [test] test-1: `shortcuts.test.ts`: Enter on a focused button in Activity is left to the browser, Enter on a selected row works as before. after: ui-1
  > note (ui): Enter on a row selected with j/k calls `item.click()`, but no listener acts on a click on the row itself, so it opens nothing. It was so before this task and is left as it is.
- [x] [test] test-2: `ui/e2e/moderation.spec.ts` (it already builds notifications): the name opens the profile by click and by Enter, Activity closes, the row stays unread; a `fedi:` and a mail sender are not buttons. after: ui-1
- [x] [test] test-3: `npm test`, `npm run build`; `CHANGELOG.md`; close the spec and its `ISSUES.md` row. after: all
