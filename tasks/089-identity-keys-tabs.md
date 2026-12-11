# TASK-089: Identity & keys: split the crowded page into tabs (reorganise only)

## Context & Goal
The **Identity & keys** page (`#identity-modal` in `ui/index.html`) is one long column with 8+ equal-weight blocks
(identity card, @handle, Devices, data backup, Freenet Mail, Viso, create/import key, Settings link, Supporter, ...).
A new user cannot tell what matters. Split it into sub-pages (tabs) and tidy the visual hierarchy.

**Hard constraint (maintainer, 2026-12-10): no identity feature is lost or changed. Only reorganise.** Every element
id, every handler in `ui/src/identity.ts`, every flow (create, import hex/nsec, Viso sign-in, sign-out, show/download
key, handle claim/release, devices + revoke, state backup/restore, maintainer notice, Freenet Mail, supporter,
GhostKey, PoP, Viso delegation, supporters wall) keeps working exactly as today.

## Reality check (2026-12-10)
Verified against `ui/index.html` (`#identity-modal`, lines 814-1183), `ui/src/identity.ts`, `ui/src/main.ts`, `shortcuts.ts`,
`messengerChat.ts`, `messengerShell.ts`, `ui/src/styles/04-pages.css`, `messengerChat.css`, `ui/tests/`. The spec holds; nothing is already done.
Corrections and findings:

**A. The spec's tab mapping fights the real markup (one move needed).** `#identity-backup-actions` (Show / Download key, Sign Out, `#id-secret-key-display`)
and `#identity-viso-actions` (Viso Sign Out) live *inside* the hero card `#identity-active-card`, which belongs to **Profile**.
The spec puts "show/download key, sign out" in **Access & backup**. Fix: lift those two divs (ids, inline `display` toggling and
buttons untouched) out of the hero card into a new Access section `#identity-key-section`. `identity.ts` only addresses them by id, so nothing breaks.
Signed out, that section must be `hidden` (otherwise an empty card shows): `renderIdentityModal` sets `hidden = !S.currentIdentity`.

**B. Code that depends on DOM position / visibility inside the modal (all checked, all manageable):**
- `main.ts:731-737` (`openSupportPage`): `supSec = #supporter-section`; `getComputedStyle(supSec).display !== "none"` (still right inside a hidden
  panel: computed `display` ignores ancestors, and `.messenger-hide` still hides it in Messenger), then `openIdentityBtn?.click()` followed by
  `supSec?.scrollIntoView(...)`. **Breaks** if the Extra panel is `hidden` (nothing to scroll to). Must call `openIdentityModal("extra")` directly (support page is already closed, so no rail-toggle issue) and scroll after.
- `main.ts:8367` `#pp-backup-btn` → `open-identity-btn.click()`: lands on the default tab; it is a backup button, should land on **Access**: call `openIdentityModal("access")`.
- `identity.ts:328` `identityModal.querySelector(".identity-modal-card")` and `scrollTop = 0`: keep class `identity-modal-card` on the card (Settings modal shares it, `identity.ts:338`).
- `identity.ts:247-248` `identity-state-backup-section.hidden`, `id-maintainer-notice-box.hidden`; `:282-315` `identityFmailSection.style.display = "block" | "none"`; `:220-236` `identityBackupActions/identityVisoActions.style.display`: all by id with inline style or `hidden`: keep as they are, panels are separate wrappers so there is no clash. Do NOT turn them into classes.
- **Event-arg trap:** `identity.ts:406` (`openIdentityBtn`), `:413` (`guest-signin-btn`) pass `openIdentityModal` itself as a click listener: once it takes an optional `tab` argument it would receive the `MouseEvent`. Wrap them (`() => openIdentityModal()`) and make the tab resolver ignore non-strings.
- Rail toggling (`main.ts:7267-7278`, capture click on `.rail`): a rail-button click on an *open* page closes it. So deep links must call `openIdentityModal(tab)` directly, never `.click()` the rail button. Open/close detection is a `MutationObserver` on the **modal's** `style` attribute (`main.ts:7279-7320`) and `isOpen()` is `style.display`: tab switching must only touch descendants (`hidden`, `aria-*`), never `identityModal.style`.
- `renderIdentityModal()` is re-run while open (`main.ts:7056`, `:8470`, `:8893`, handle claim in `identity.ts:604/612`, `identity.ts` boot): it must **keep the current tab**, only re-validate it (e.g. Messenger flips on via `radica_set_app_mode`, which hides Extra). Only `openIdentityModal` resets to the default/requested tab (requirement 6).
- `.messenger-hide` is `display:none !important` (`messengerChat.css:3664`): the Extra tab button and its panel get `messenger-hide` too, so Messenger is correct without JS. Extra = Mail + Supporter, both already `messenger-hide`, so "Extra visible" == `!isMessengerMode()`.
- `messengerChat.css:3693` `.rail-page > .modal-card` (direct child): the tab bar and panels stay *inside* `.identity-modal-card`, which stays the direct child of `#identity-modal`.
- No `:first-child`, `nth-child` or sibling selectors target identity sections. CSS: only `.identity-modal-card/.identity-hero-card/.identity-section(h4,p)/.identity-code-box/.identity-badge` (`04-pages.css:1145-1227`), `#identity-persona-name` (`08-social.css:416`), `.identity-field`, `.identity-badge.local` (`05-flat-panels.css`), `.supporter-badge-card` (`09-integrations.css:1087`), `.testnet-note`. `.identity-section:has(#layout-width-select)` (07) is the Settings page, unaffected. Rail pages have no dedicated stylesheet: they use `.rail-page` plus `.modal-card`.
- Existing tab pattern to mirror, not reimplement: Greenhouse (`.gh-tabs`/`.gh-tab`, `role="tablist"`, roving `tabindex`, ArrowLeft/Right/Home/End in `greenhousePage.ts:487-511`; CSS `10-greenhouse-settings.css:123-181`).
- `shortcuts.ts:217-221` `g i` clicks `#open-identity-btn` (→ default tab, fine); `shortcuts.ts:113` only tests visibility of `#identity-modal`. The tester must check the global key handler does not swallow ArrowLeft/ArrowRight on a focused `[role=tab]`.
- Other entry points all go through `openIdentityModal()` / rail click and land on the default tab, which is right: `requireIdentity` (`main.ts:213`, signed out → Access), boot with no identity (`main.ts:8731` → Access), `guest-signin-btn`, migration banner (`identity.ts:172`, signed out → Access), Messenger ⋮ `#rm-btn-identity` (`messengerChat.ts:1693` via `chatGlue.ts:740`, no arg), `settings-to-identity-btn`, `#page=identity` hash (`openPageFromHash` clicks the rail button). `messengerShell.ts` has no identity references. Old `updates.ts` entries say "Identity & keys > Devices": still literally true after this change (plain text, no links).
- Text/test constraints: `templateNesting.test.ts:125` needs `<h3>` + icon within 600 chars of `id="identity-modal"` and equal to the rail icon (keep header first, tab bar after it); `:387` needs `identity-handle-section/-val/-input/-claim-btn`, `identity-copy-handle-btn` in index.html; `:406-421` needs `identity-fmail-section` and `supporter-section` to keep `messenger-hide` on the same tag as their `id`; `:426` needs `if (!isMessengerMode() && S.currentIdentity ...` in identity.ts; `ecosystem.test.ts:226` needs `support-open-identity-btn`; `shortcuts.test.ts:117,441` need the rail click for `g i`. No test parses identity-modal child order. Moderation (3 layers): not applicable, no user content is created or shown.

**C. Open decision (product, small; default chosen in the Plan).** Signed out, the spec hides the tab bar and shows only **Access & backup**. Today a signed-out visitor also sees the Supporter section (supporters wall). With tabs the wall is reachable only after signing in. Redeeming needs a key anyway, and the Support page already explains everything. Plan keeps the spec's rule; say so if you want the signed-out view to stack Access then Extra instead.

## Requirements
1. A tab bar at the top of the page (horizontally scrollable on narrow/mobile) with 4 tabs:
   - **Profile** (default): active identity card, @handle.
   - **Access & backup**: create / import key, sign in with Viso, show/download key, sign out, data backup & restore
     (+ maintainer notice box), link to Settings.
   - **Devices**: devices list + Revoke.
   - **Extra**: Freenet Mail, Support Radica / supporter (GhostKey, PoP, Viso delegation, supporters wall).
2. Not signed in (no identity yet): open directly on **Access & backup** so create / import / Viso are the first thing
   seen; tabs shown are **Access & backup** and **Extra** only (Profile/Devices need an identity). Maintainer decision
   2026-12-10: Extra stays reachable signed out so the supporters wall etc. is not lost. (Overrides the architect's
   "signed out shows only Access" default in `## Plan`.)
3. Long explanatory paragraphs (Devices, backup, Mail, nsec note) collapse into `<details>` "How it works"; the
   first sentence stays visible. No text is deleted.
4. Hide-by-mode rules stay: `messenger-hide` / `messenger-only` sections and `hidden` toggles driven by `identity.ts`
   keep their behaviour; a tab whose sections are all hidden (e.g. **Extra** in Messenger when Mail and Supporter are
   both hidden) is not shown.
5. Neutral card styling; colour only for state. Replace the inline per-section colour styles that are cosmetic only
   (green handle, violet Mail) with classes; keep the Mail "post-quantum" badge.
6. Remember nothing between sessions (always open on the default tab), except opening a deep link: anything that
   opens Identity to do a specific thing (sign-in banner, "Sign in / Create key", `g i` shortcut, Devices
   links in updates) lands on the right tab or the default.
7. Keyboard/a11y: `role="tablist"`/`tab`/`tabpanel`, `aria-selected`, arrow-key navigation.

## Non-goals
Onboarding redesign (3 big choices), simplified hero, moving Supporter to its own page: possible follow-up.

## Status
🟢 DONE (2026-12-10)


## Plan
No data shape, signed message, contract or storage key changes: pure markup + view state. Tab state is in memory only (requirement 6), never in `safeStorage` nor in the URL hash.

**Files.** `[core]` creates `ui/src/identityTabs.ts` (pure, no DOM). `[ui]` edits `ui/index.html`, `ui/src/identity.ts`, `ui/src/main.ts`, `ui/src/styles/04-pages.css`, `ui/src/updates.ts` (and `#guide-modal` inside index.html). `[test]` owns `ui/tests/`, `CHANGELOG.md`, `README.md`. `CONTEXT.md` is done by the architect. No file is touched by two roles.

**Tab ids.** `profile` | `access` | `devices` | `extra` (`IDENTITY_TABS`). Tablist `#identity-tabs` (`role="tablist"`, `aria-label="Identity sections"`, class `identity-tabs`), directly under the header row and above the panels. Buttons `#identity-tab-<tab>` (`role="tab"`, class `identity-tab`, `data-identity-tab="<tab>"`, `aria-controls="identity-panel-<tab>"`, `aria-selected`, roving `tabindex`; labels Profile / Access & backup / Devices / Extra; Extra button also `messenger-hide`). Panels `#identity-panel-<tab>` (`role="tabpanel"`, class `identity-tabpanel`, `aria-labelledby="identity-tab-<tab>"`, `hidden` unless active; Extra panel also `messenger-hide`). The static markup ships Profile selected; JS corrects on open. The header row (`h3`, `#id-browse-readonly-btn`, `#identity-close-btn`) stays above the tabs, outside any panel.

**Section-to-tab mapping (every id unchanged, content moved verbatim except the listed edits).**
| Panel | Contents |
|---|---|
| `profile` | `#identity-active-card` (type badge, `#identity-persona-name`, `#identity-pubkey-val`; its two action divs are lifted out, see Access); `#identity-handle-section` (`#identity-handle-badge`, `#identity-handle-val`, `#identity-copy-handle-btn`, `#identity-handle-input`, `#identity-handle-claim-btn`, `#identity-handle-status`) |
| `access` (in this DOM order) | NEW `#identity-key-section` (`.identity-section`, heading "Your key", `hidden` when signed out) holding the lifted `#identity-backup-actions` (`#id-show-key-btn`, `#id-download-key-btn`, `#id-signout-btn`, `#id-secret-key-display`) and `#identity-viso-actions` (`#id-viso-signout-btn`); `#identity-state-backup-section` (`#id-backup-download-btn`, `#id-backup-restore-btn`, `#id-backup-file`, `#id-maintainer-notice-box`, `#id-notice-announce-btn`, `#id-notice-clear-btn`); Viso sign-in section (add id `identity-viso-signin-section`; `#viso-url-input`, `#viso-signin-btn`, `#viso-use-official-btn`, `#viso-status-msg`); create/import section (add id `identity-create-section`; `#create-new-key-btn`, `#local-create-msg`, `#import-key-input`, `#import-key-btn`, `#local-import-msg`); the Preferences link row (add id `identity-settings-link`, `#id-open-settings-btn`). Signed out the first two are hidden, so sign-in and create/import come first, as today. |
| `devices` | `#identity-devices-section` (`#identity-devices-list`) |
| `extra` (`messenger-hide`) | `#identity-fmail-section` (all `#fmail-*` ids, keeps its `messenger-hide` class and inline `display:none` start state) then `#supporter-section` (incl. `#supporter-active-badge-card`, `#supporter-donate-link`, `#redeem-receipt-*`, `#ghostkey-box`, `#poh-box`, `#delegation-box`, `#supporter-wall`) |

**Text edits (requirement 3, no text deleted).** Long paragraphs become: first sentence visible + `<details class="identity-more"><summary>How it works</summary>` with the rest. Devices (keep "Revoke" meaning in the details), State backup (**the "Keep it private: it is not encrypted ..." warning stays visible**, it is a security warning), Mail intro, `.identity-hint` nsec note. `.identity-section p` rules still apply inside `<details>`.

**Styling (requirement 5).** Remove only the cosmetic inline colours: `#identity-handle-section` `border-color/background`, `#identity-fmail-section` `border-color/background` (keep its `display:none`), the handle badge inline green, the Mail "ML-KEM-768 / ML-DSA-65" badge keeps looking like a badge via class `identity-badge pq`, and the mail value colours (`#34d399`, `#a5b4fc`, `#818cf8`, `#fbbf24`) become classes (`.identity-badge.ok`, `.identity-code-box.fmail-val`, `.identity-meta-ok`, `.identity-meta-warn`). Colour stays for state only (success/danger/warn, `.identity-badge.local|viso`). Add to `04-pages.css` after `.identity-code-box`: `.identity-tabs`, `.identity-tab`, `.identity-tab[aria-selected="true"]` (+`::after` underline), `.identity-tab:hover/:focus-visible`, `.identity-tabpanel` and `.identity-tabpanel[hidden] { display: none; }` (the last must not set padding/border/margin), `.identity-more` (`summary` style: muted, pointer). `.identity-tabs`: `display:flex; overflow-x:auto; scrollbar-width:none; gap:4px; border-bottom`, `position: sticky; top: 0`, background `var(--card-bg)`; same look as `.gh-tabs/.gh-tab`. Do not edit `.gh-tab`.

**Tab-state helper (`[core]`, `ui/src/identityTabs.ts`, pure).**
```ts
export const IDENTITY_TABS = ["profile", "access", "devices", "extra"] as const;
export type IdentityTab = (typeof IDENTITY_TABS)[number];
export interface IdentityTabContext { signedIn: boolean; messenger: boolean }
export const isIdentityTab = (v: unknown): v is IdentityTab           // false for a MouseEvent, undefined, "foo"
export function visibleIdentityTabs(c): IdentityTab[]                  // signed out -> ["access"]; messenger drops "extra"; order is IDENTITY_TABS order
export function defaultIdentityTab(c): IdentityTab                     // signedIn ? "profile" : "access"
export function resolveIdentityTab(want: unknown, c): IdentityTab      // want if valid AND visible, else defaultIdentityTab(c)
export function nextIdentityTab(current: IdentityTab, key: string, c): IdentityTab | null // ArrowRight/ArrowLeft wrap, Home/End, other keys null; over visibleIdentityTabs
```
**Wiring (`[ui]`, `identity.ts`).** Module state `activeTab` (not persisted). `applyIdentityTabs()` at the end of `renderIdentityModal` (after the Mail visibility block): builds the context `{ signedIn: !!S.currentIdentity, messenger: isMessengerMode() }`, sets `#identity-tabs.hidden = visible.length <= 1`, hides each non-visible tab button, `activeTab = resolveIdentityTab(activeTab, ctx)`, then `showIdentityTab(activeTab)` (sets `aria-selected`, `tabIndex` 0/-1, `hidden` on panels; resets the card `scrollTop` only when the tab actually changed). Tablist click (delegated on `[data-identity-tab]`) and keydown (`nextIdentityTab`, `preventDefault`, move focus, same select as Greenhouse) are bound once in `initIdentity`. **Deep-link API:** `export function openIdentityModal(tab?: IdentityTab)`: sets `activeTab = resolveIdentityTab(tab, ctx)` first, then `renderIdentityModal()`, then `style.display = "flex"` and the existing scroll reset. A re-render never changes the tab by itself. `initIdentity` listeners become `() => openIdentityModal()` (event-arg trap). The `chatGlue` dep type `openIdentityModal(): void` stays compatible (optional param); no change needed there.
**Callers (`[ui]`, `main.ts`).** `openSupportPage`: `supportPage` hidden, then `openIdentityModal("extra")` (not `openIdentityBtn.click()`), then `supSec?.scrollIntoView(...)`. `#pp-backup-btn`: `openIdentityModal("access")`. Everything else keeps the default tab (rail button, `g i`, `#page=identity`, `requireIdentity`, guest button, boot, banner, Messenger ⋮, Settings link). `main.ts` already imports `openIdentityModal`.

**Docs/rules.** `updates.ts` new entry at the top (2026-12-10): Identity & keys now has 4 tabs, nothing removed, where each thing is. `#guide-modal`: point existing Identity wording ("Identity → Support → GhostKey", "Identity → Viso Persona Delegation", "Download backup", handle) at the tab names (Access & backup / Extra / Profile / Devices); no new section. `CHANGELOG.md` entry; README only if its Identity text names the old single page (tester checks). **New terms added to `CONTEXT.md`:** Identity tab, Identity tab helper. Moderation: not applicable (no user content created or displayed).

**Tests.** Unit: `ui/tests/identityTabs.test.ts` (the helper). Markup: `ui/tests/identityTabsMarkup.test.ts` reads `ui/index.html` and `ui/src/identity.ts`/`main.ts`: every legacy id (full list in the mapping table) exists exactly once, inside its mapped panel (slice the html by `id="identity-panel-…"` boundaries), the modal has no duplicate ids, tablist/tab/tabpanel roles and `aria-controls`/`aria-labelledby` resolve, Extra button+panel carry `messenger-hide`, `identity-fmail-section` / `supporter-section` still carry `messenger-hide`, `identity.ts` contains no `addEventListener("click", openIdentityModal)` (raw), `main.ts` `openSupportPage` calls `openIdentityModal("extra")`. Existing `templateNesting.test.ts` / `shortcuts.test.ts` / `ecosystem.test.ts` must stay green unchanged. Then `npm test` and `npm run build`. Manual check list for the tester's note: signed out (Access only, no tab bar), signed in local, signed in Viso (Viso Sign Out in Access), maintainer (notice box), Messenger mode (no Extra), narrow viewport (tab bar scrolls), arrow keys.

## Tasks
- [x] [core] core-1: create `ui/src/identityTabs.ts` exactly as the helper contract in the Plan (pure, no DOM/storage; non-string `want` → default). No other file.
- [x] [ui] ui-1: `ui/index.html` `#identity-modal`: add tablist + 4 tabpanels, move sections per the mapping table (lift `#identity-backup-actions` / `#identity-viso-actions` into new `#identity-key-section`; add ids `identity-viso-signin-section`, `identity-create-section`, `identity-settings-link`), `<details class="identity-more">` for the long paragraphs (backup warning stays visible), replace the cosmetic inline colours with classes, Extra tab/panel `messenger-hide`. Keep every existing id and the header first (templateNesting icon test).
- [x] [ui] ui-2: `ui/src/styles/04-pages.css`: `.identity-tabs/.identity-tab/.identity-tabpanel(+[hidden])/.identity-more` and the new colour classes from the Plan (mirror `.gh-tab`; horizontal scroll on narrow screens).
- [x] [ui] ui-3 (after: core-1): `ui/src/identity.ts`: import the helper, `activeTab` + `showIdentityTab` + `applyIdentityTabs` (end of `renderIdentityModal`), tablist click/keydown in `initIdentity`, `openIdentityModal(tab?)`, `#identity-key-section.hidden = !S.currentIdentity` in `renderIdentityModal`, wrap the two raw `addEventListener("click", openIdentityModal)`.
- [x] [ui] ui-4 (after: ui-3): `ui/src/main.ts`: `openSupportPage` → `openIdentityModal("extra")` then scroll; `#pp-backup-btn` → `openIdentityModal("access")`. Nothing else in main.ts.
- [x] [ui] ui-5: `ui/src/updates.ts` new top entry (2026-12-10) and `#guide-modal` wording to name the tabs (existing `<details>`, no new section).
- [x] [test] test-1 (after: core-1): `ui/tests/identityTabs.test.ts`: default/visible/resolve/next for signed out, signed in, Messenger, wrap-around, Home/End, invalid input (`MouseEvent`-like object, `undefined`, unknown string).
- [x] [test] test-2 (after: ui-1, ui-3, ui-4): `ui/tests/identityTabsMarkup.test.ts` as described in Plan > Tests.
- [x] [test] test-3 (after: all): `npm test`, `npm run build` (zero errors), manual checklist run in the browser if possible, `CHANGELOG.md` entry under the current release heading, `README.md` only if it describes the Identity page, check `updates.ts` / `#guide-modal` against AGENTS.md, then close the spec (Status ✅ DONE, `ISSUES.md` row).

## Status
🟢 DONE (2026-12-10). npm test 1012/1012, npm run build ok. Browser checklist not run.
