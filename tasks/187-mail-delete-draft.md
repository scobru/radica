# TASK-187: A mail draft cannot be deleted

## Context & Goal
GitHub issue 644 (from Greenhouse): Mail > Compose > Save Draft, and there is no button to delete the draft.

Cause, from `ui/src/mailGlue.ts`: a click on a draft opens the composer, never the read view, and Delete (`#mail-delete-btn`) exists
only in the read view. Also, Save Draft does not remember the id of the draft it just made (`activeDraftId` stays null), so the composer
still says "New Message", a second Save Draft makes a second copy, and sending leaves the draft behind.

## Requirements
1. With a saved draft open in the composer, a **Delete** button is shown next to Save Draft; for a new, unsaved mail it is hidden.
2. Right after Save Draft the composer is editing that draft: Delete shows, the title is "Edit Draft" (a reply keeps "Reply"), saving again
   updates the same draft, and sending removes it.
3. Delete asks for confirmation, then removes the draft here and on the identity's other devices (`deleteMailAndSync`), updates the
   Drafts list and badge, closes the composer and says so. Saying no keeps the draft and what was typed.
4. Works on phone width; new text in every interface language.
5. An e2e test in a real browser fails without the fix.

## Status
🟢 DONE (2027-01-02)

## Reality check (2027-01-02)
Still true; nothing of it has shipped. Checked in the code and in a browser (throwaway Playwright probe on the current code).
- **Reproduction**: Mail > Compose, fill in, press Save Draft twice: the list has 2 drafts and the title still says "New Message".
- **Phone width**: the button row in `.mail-compose-actions` does not wrap. With a fourth button, Cancel is cut off at 360 px in English
  (ends at 391) and at 412 px in French (ends at 456). With `flex-wrap: wrap` all four fit from 320 to 1280 px in both.
- **Mail sync**: no conflict. `deleteMailAndSync` already publishes a tombstone for drafts and the id is never imported again. If another device
  deleted the open draft, Save Draft makes a new one with a new id: another reason to take the id `saveDraftMessage` returns.
- **Stale `activeDraftId`**: Cancel, the folder buttons, Back and reopening Mail hide the composer and leave the id set, but the button is hidden with it,
  and the ways back in (`openMailComposer`, `selectMail`) set the id again. After a persona change the id is not in the new persona's store, so
  deleting does nothing. No reset needed there.
- **Send is the exception**: it reads `activeDraftId` after the network wait, so opening another draft meanwhile deletes that one.
  Save Draft now sets the id too, so fix it here: take the id before the wait.
- **Tests**: no existing unit or e2e test uses these buttons.

## Plan
- `ui/index.html`: `#mail-delete-draft-btn` after `#mail-save-draft-btn`, a copy of `#mail-delete-btn` (icon, label, danger colour) without `btn-sm`, to match
  its row, and with `style="display: none"`; add `flex-wrap: wrap` to the inline style of that row.
- `ui/src/mailGlue.ts`:
  - `paintComposeTitle()` also shows the button when `activeDraftId` is set (`""`, else `"none"`), replies included.
  - Save Draft: `activeDraftId = draft.id`, then `paintComposeTitle()`.
  - Send: keep the draft id in a const before `sendMailMessage` and delete that one.
  - Delete: take the id and pubkey before `confirmDialog(t("Delete this draft?"), { danger: true })`; on yes `deleteMailAndSync`, `activeDraftId = null`,
    `renderMailList()` (it updates the badge), close the composer as Cancel does, toast `t("Draft deleted.")`. On no, nothing.
- `ui/src/locales/{de,es,fr,it,pt}/identity.ts`: the two new strings, beside "Message deleted.". "Delete" is already translated.
- No data, wire format, guide or `CONTEXT.md` change. Moderation: does not apply, drafts are private and nothing new is published or shown.

## Tasks
- [x] [ui] ui-1: the changes above in `ui/index.html`, `ui/src/mailGlue.ts` and the 5 catalogues; `ui/src/updates.ts` entry dated 2027-01-02 (fixed: a mail
  draft can be deleted, and saving twice no longer makes a copy).
- [x] [test] test-1: new `ui/e2e/mail-drafts.spec.ts` (`offline.ts`, sign-in as in `boards.spec.ts`), seen failing without ui-1: Delete is hidden on a new mail;
  after Save Draft it shows, the title is "Edit Draft" and a second save keeps 1 draft; No keeps the draft and the text; Yes empties the list and badge, closes
  the composer and shows the toast, and the draft is still gone after a reload; a reopened draft has Delete, a new mail after it does not; a saved reply keeps
  "Reply" and shows Delete; sending a saved draft removes it. At 360 px wide, in French, all four buttons are inside the screen.
- [x] [test] test-2 (after: ui-1, test-1): `mail-drafts` e2e, `npm test` and `npm run build` pass; `CHANGELOG.md` entry; close this spec and its `ISSUES.md` row.
