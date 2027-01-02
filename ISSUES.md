# Radica Issues & Task Tracker

This file tracks active, planned, and completed tasks for Radica development.
Each non-trivial task or bug has a dedicated specification file in the `tasks/` directory.

---

## 📋 Task Index

| ID | Title | Status | Priority | File |
|---|---|---|---|---|
| `TASK-001` | Responsive 13.3" Laptop Layout for Wall & Profile Modal | 🟢 DONE | High | [`tasks/001-laptop-responsive-profile-wall.md`](tasks/001-laptop-responsive-profile-wall.md) |
| `TASK-002` | Fix Native Freemail Reply: Use Inbox Contract Token as Sender `from` | 🟢 DONE | High | [`tasks/002-freenet-mail-native-reply-token.md`](tasks/002-freenet-mail-native-reply-token.md) |
| `TASK-003` | Mail Contacts Management: Add & Remove Contacts from Address Book | 🟢 DONE | High | [`tasks/003-mail-contacts-management.md`](tasks/003-mail-contacts-management.md) |
| `TASK-004` | Long-Form Articles & Decentralized Newsletters (Substack / Medium) | 🟢 DONE | High | [`tasks/004-long-form-articles-newsletter.md`](tasks/004-long-form-articles-newsletter.md) |
| `TASK-006` | Short-Form Vertical Video & Video Channels (TikTok / YouTube) | 🟢 DONE | Medium | [`tasks/006-video-reels-and-channels.md`](tasks/006-video-reels-and-channels.md) |
| `TASK-007` | Curated Boards & Collections (Pinterest / Are.na) | 🟢 DONE | Medium | [`tasks/007-curated-boards-collections.md`](tasks/007-curated-boards-collections.md) |
| `TASK-008` | Social Audio, Podcasts & Persistent Player (Spotify / FreeTunes) | 🟢 DONE | Low | [`tasks/008-social-audio-and-freetunes.md`](tasks/008-social-audio-and-freetunes.md) |
| `TASK-009` | Dedicated Events Calendar & RSVP System (Luma / Meetup) | 🟢 DONE | Low | [`tasks/009-events-rsvp-calendar.md`](tasks/009-events-rsvp-calendar.md) |
| `TASK-010` | Contract v2 (feed + log) migration | 🟢 DONE (published; real-size measurement moved to TASK-118, slow-phone PoW check still open) | High | [`tasks/010-contract-v2-migration.md`](tasks/010-contract-v2-migration.md) |
| `TASK-011` | Messenger UX on phones, WhatsApp-inspired | 🟢 DONE | Medium | [`tasks/011-messenger-whatsapp-ux.md`](tasks/011-messenger-whatsapp-ux.md) |
| `TASK-012` | Replace native confirm / alert / prompt with in-app dialogs | 🟢 DONE | Medium | [`tasks/012-in-app-dialogs.md`](tasks/012-in-app-dialogs.md) |
| `TASK-013` | Greenhouse: Separate Done vs Planned & Usability Improvements | 🟢 DONE | Medium | [`tasks/013-greenhouse-tabs-and-usability.md`](tasks/013-greenhouse-tabs-and-usability.md) |
| `TASK-014` | Messenger composer: newline on phones, lighter input | 🟢 DONE | High | [`tasks/014-composer-newline-and-tools.md`](tasks/014-composer-newline-and-tools.md) |
| `TASK-015` | Read-only guest browse mode before creating a profile | 🟢 DONE | High | [`tasks/015-read-only-guest-mode.md`](tasks/015-read-only-guest-mode.md) |
| `TASK-016` | Fix jumping web sidebar, Reels lower bar loss, and Android resume stutter | 🟢 DONE | High | [`tasks/016-greenhouse-bugfixes-sidebar-reels-stutter.md`](tasks/016-greenhouse-bugfixes-sidebar-reels-stutter.md) |
| `TASK-017` | Fix Android photo & video upload in Moments | 🟢 DONE | High | [`tasks/017-android-moment-photo-video-upload.md`](tasks/017-android-moment-photo-video-upload.md) |
| `TASK-018` | Fix Android Back gesture losing bottom tab bar in Reels | 🟢 DONE | High | [`tasks/018-android-reels-back-gesture-rail.md`](tasks/018-android-reels-back-gesture-rail.md) |
| `TASK-019` | Persistent Activity dismissals, Cyan colour theme, and Profile Likes tab | 🟢 DONE | Medium | [`tasks/019-activity-dismiss-cyan-profile-likes.md`](tasks/019-activity-dismiss-cyan-profile-likes.md) |
| `TASK-020` | Desktop sidebar stability after scroll & instant chat send response | 🟢 DONE | High | [`tasks/020-sidebar-stability-and-chat-send-latency.md`](tasks/020-sidebar-stability-and-chat-send-latency.md) |
| `TASK-021` | Living Tree — center-out balanced canopy layout | 🟢 DONE | Medium | [`tasks/021-living-tree-centered-canopy.md`](tasks/021-living-tree-centered-canopy.md) |
| `TASK-022` | Live camera QR scanner & comment response threading | 🟢 DONE | Medium | [`tasks/022-live-qr-camera-and-comment-threading.md`](tasks/022-live-qr-camera-and-comment-threading.md) |
| `TASK-023` | Cancel in-flight video loading & playback on exit or section switch | 🟢 DONE | High | [`tasks/023-cancel-video-load-on-exit.md`](tasks/023-cancel-video-load-on-exit.md) |
| `TASK-024` | Update In-App Guide (`#guide-modal`) & Clean Up Retired River UI/Launcher Leftovers | 🟢 DONE | Medium | [`tasks/024-update-guide-and-clean-river-leftovers.md`](tasks/024-update-guide-and-clean-river-leftovers.md) |
| `TASK-025` | Nostr (`nsec1…`) Isolated Key Derivation for Local Identity Import | 🟢 DONE | Medium | [`tasks/025-nostr-nsec-isolated-import.md`](tasks/025-nostr-nsec-isolated-import.md) |
| `TASK-026` | Radica ↔ Matrix bridge (self-hosted, per user) | 🟢 DONE | High | [`tasks/026-matrix-bridge.md`](tasks/026-matrix-bridge.md) |
| `TASK-027` | Fix duplicate Activity notifications for Private Room & Channel messages | 🟢 DONE | High | [`tasks/027-fix-duplicate-room-activity-notifications.md`](tasks/027-fix-duplicate-room-activity-notifications.md) |
| `TASK-028` | Run the Matrix bridge in the CapRover container (opt-in) | 🟢 DONE | High | [`tasks/028-caprover-bridge-opt-in.md`](tasks/028-caprover-bridge-opt-in.md) |
| `TASK-029` | Choose which services the CapRover container runs (`RADICA_SERVICES`) | 🟢 DONE | High | [`tasks/029-choose-container-services.md`](tasks/029-choose-container-services.md) |
| `TASK-030` | Bridge setup visibility: rescan invites, clearer logs, tolerant BRIDGE_ROOMS, Group ID in Info | 🟢 DONE (2026-11-30) | High | [`tasks/030-bridge-invite-visibility.md`](tasks/030-bridge-invite-visibility.md) |
| `TASK-031` | Bridged sender names must not open a Radica profile | 🟢 DONE (2026-11-30) | Medium | [`tasks/031-bridge-sender-no-profile.md`](tasks/031-bridge-sender-no-profile.md) |
| `TASK-032` | Group description ("info") in the group Info page | 🟢 DONE (2026-11-30) | Medium | [`tasks/032-group-description.md`](tasks/032-group-description.md) |
| `TASK-033` | Unpin does not stick; classic layout shows raw bridge relay lines | 🟢 DONE (2026-11-30) | High | [`tasks/033-unpin-and-classic-bridge-view.md`](tasks/033-unpin-and-classic-bridge-view.md) |
| `TASK-034` | Swipe on chat message quotes it; feed post swipe no longer @-mentions | 🟢 DONE (2026-12-01) | Medium | [`tasks/034-swipe-reply.md`](tasks/034-swipe-reply.md) |
| `TASK-035` | Orto mini-apps in the Apps launcher | 🟢 DONE (2026-12-01) | Medium | [`tasks/035-orto-single-apps.md`](tasks/035-orto-single-apps.md) |
| `TASK-036` | Chat list scrollbar jumps while scrolling (desktop) | 🟢 DONE (2026-12-01) | Medium | [`tasks/036-inbox-scrollbar-jumps.md`](tasks/036-inbox-scrollbar-jumps.md) |
| `TASK-037` | Move the Preferences block out of main.ts | 🟢 DONE (2026-12-01) | Low | [`tasks/037-extract-preferences.md`](tasks/037-extract-preferences.md) |
| `TASK-038` | Move the Communities block out of main.ts | 🟢 DONE (2026-12-02) | Low | [`tasks/038-extract-communities.md`](tasks/038-extract-communities.md) |
| `TASK-039` | Move the post-card actions out of main.ts | 🟢 DONE (2026-12-01) | Low | [`tasks/039-extract-post-actions.md`](tasks/039-extract-post-actions.md) |
| `TASK-040` | Move the Living Tree block out of main.ts | 🟢 DONE | Low | [`tasks/040-extract-living-tree.md`](tasks/040-extract-living-tree.md) |
| `TASK-041` | r/slug rail: Post Thread publishes nothing; cards lack Report / Hide Author | 🟢 DONE | High | [`tasks/041-rail-publish-and-report.md`](tasks/041-rail-publish-and-report.md) |
| `TASK-042` | Move rail navigation / Back, Classic chat and private rooms out of main.ts | 🟢 DONE (2026-12-02; G4 chat wiring waits for the Classic-removal decision; room avatar Layer 1 gap needs its own spec) | Low | [`tasks/042-extract-nav-chat-rooms.md`](tasks/042-extract-nav-chat-rooms.md) |
| `TASK-043` | Remove the retired Classic chat view | 🟢 DONE (2026-12-02) | Low | [`tasks/043-remove-classic-chat.md`](tasks/043-remove-classic-chat.md) |
| `TASK-044` | CI runs twice on every PR push | 🟢 DONE (2026-12-02) | Low | [`tasks/044-ci-single-run.md`](tasks/044-ci-single-run.md) |
| `TASK-045` | Avatar uploads skip the on-device NSFW scan | 🟢 DONE (2026-12-02) | High | [`tasks/045-avatar-nsfw-scan.md`](tasks/045-avatar-nsfw-scan.md) |
| `TASK-046` | r/slug image fails open without scanner; video-note threshold literal | 🟢 DONE (2026-12-02) | Medium | [`tasks/046-rail-scan-fail-closed.md`](tasks/046-rail-scan-fail-closed.md) |
| `TASK-047` | Move the remaining chat (Messenger) glue out of main.ts | 🟢 DONE (2026-12-02) | Low | [`tasks/047-extract-chat-glue.md`](tasks/047-extract-chat-glue.md) |
| `TASK-048` | Move the Identity & Key Management block out of main.ts | 🟢 DONE (2026-12-02) | Low | [`tasks/048-extract-identity.md`](tasks/048-extract-identity.md) |
| `TASK-049` | Split ui/src/style.css by area | 🟢 DONE (2026-12-02) | Low | [`tasks/049-split-style-css.md`](tasks/049-split-style-css.md) |
| `TASK-050` | Split ui/src/messengerChat.ts | 🟢 DONE (2026-12-03) | Low | [`tasks/050-split-messengerchat.md`](tasks/050-split-messengerchat.md) |
| `TASK-051` | Inbox previews ignore room moderation (hidden / reported / held) | 🟢 DONE (2026-12-03) | Medium | [`tasks/051-inbox-preview-moderation.md`](tasks/051-inbox-preview-moderation.md) |
| `TASK-052` | Support Radica page (why, costs, how to donate) | 🟢 DONE (2026-12-03) | Low | [`tasks/052-support-page.md`](tasks/052-support-page.md) |
| `TASK-053` | Mail Sent, Drafts and Contacts only on the device that made them | 🟢 DONE (2026-12-03) | Medium | [`tasks/053-mail-sync-sent-contacts.md`](tasks/053-mail-sync-sent-contacts.md) |
| `TASK-054` | Support page lists Viso PoH | 🟢 DONE (2026-12-03) | Low | [`tasks/054-support-page-viso-poh.md`](tasks/054-support-page-viso-poh.md) |
| `TASK-055` | Clover Search and Fedlink in the ecosystem | 🟢 DONE (2026-12-03) | Low | [`tasks/055-clover-apps.md`](tasks/055-clover-apps.md) |
| `TASK-056` | Fedlink Portal in the ecosystem | 🟢 DONE (2026-12-03) | Low | [`tasks/056-fedlink-portal.md`](tasks/056-fedlink-portal.md) |
| `TASK-057` | Mail list shows saved contact names | 🟢 DONE (2026-12-03) | Low | [`tasks/057-mail-contact-names.md`](tasks/057-mail-contact-names.md) |
| `TASK-058` | Mail sync first upload + edit contact | 🟢 DONE (2026-12-04) | Low | [`tasks/058-mail-sync-first-upload-and-contact-edit.md`](tasks/058-mail-sync-first-upload-and-contact-edit.md) |
| `TASK-059` | Verify feed signatures client-side in FeedStore | 🟢 DONE (2026-12-06) | High | [`tasks/059-feed-signature-verification.md`](tasks/059-feed-signature-verification.md) |
| `TASK-060` | Oracle-attested `@handle` claims against back-dating | 🟢 DONE (2026-12-06) | High | [`tasks/060-oracle-attested-handles.md`](tasks/060-oracle-attested-handles.md) |
| `TASK-061` | Secret Chat Double Ratchet session recovery, reset UI & multi-chunk durable persistence | 🟢 DONE (2026-12-07) | High | [`tasks/061-secret-chat-session-reset-and-durability.md`](tasks/061-secret-chat-session-reset-and-durability.md) |
| `TASK-062` | Clock-free `validate_state` (contract re-key) | 🟢 DONE (2026-12-07) | High | [`tasks/062-clock-free-validate-state.md`](tasks/062-clock-free-validate-state.md) |
| `TASK-063` | Rooms and DMs not carried forward after re-key | 🟢 DONE (2026-12-07) | High | [`tasks/063-legacy-carry-forward.md`](tasks/063-legacy-carry-forward.md) |
| `TASK-064` | Sidebar slots lost after refresh | 🟢 DONE (2026-12-07) | Medium | [`tasks/064-sidebar-slots-restore.md`](tasks/064-sidebar-slots-restore.md) |
| `TASK-065` | FreePolls inline voting fails with `originator missing contract code/params` | 🟢 DONE (2026-12-07) | High | [`tasks/065-freepolls-vote-missing-code.md`](tasks/065-freepolls-vote-missing-code.md) |
| `TASK-066` | Write limits in log-contract: DM author check, per-author cap for rooms | 🟡 IN_PROGRESS (bundled into `TASK-148`) | Low | [`tasks/066-log-contract-write-acl.md`](tasks/066-log-contract-write-acl.md) |
| `TASK-067` | User state backup (export/import) and 3-day pre-migration warning banner | 🟢 DONE (2026-12-08) | High | [`tasks/067-state-backup-and-migration-banner.md`](tasks/067-state-backup-and-migration-banner.md) |
| `TASK-068` | AI helper also scans images of public posts | 🟢 DONE | High | [`tasks/068-attester-image-scan.md`](tasks/068-attester-image-scan.md) |
| `TASK-069` | List maplesyrup Matrix bridge in Apps and Ecosystem | 🟢 DONE (2026-12-08) | Low | [`tasks/069-ecosystem-maplesyrup.md`](tasks/069-ecosystem-maplesyrup.md) |
| `TASK-070` | Matrix bridge stops logging invites | 🟢 DONE (2026-12-08) | Low | [`tasks/070-bridge-drop-invite-log.md`](tasks/070-bridge-drop-invite-log.md) |
| `TASK-071` | Telegram bridge | 🟢 DONE (2026-12-08) | Medium | [`tasks/071-telegram-bridge.md`](tasks/071-telegram-bridge.md) |
| `TASK-072` | Group history unreadable after a kick or bridge removal | 🟢 DONE | High | [`tasks/072-room-key-history.md`](tasks/072-room-key-history.md) |
| `TASK-073` | Bridges lose messages while the Freenet node restarts | 🟢 DONE (2026-12-08) | High | [`tasks/073-bridge-node-restart.md`](tasks/073-bridge-node-restart.md) |
| `TASK-074` | Matrix and Telegram bridges do not relay to each other | 🟢 DONE (2026-12-08) | Medium | [`tasks/074-bridge-cross-relay.md`](tasks/074-bridge-cross-relay.md) |
| `TASK-079` | Secret Chats break when one persona uses two devices | 🟢 DONE (2026-12-08) | High | [`tasks/079-secret-chat-device-key.md`](tasks/079-secret-chat-device-key.md) |
| `TASK-080` | Every page in the URL hash, synced to the Freenet shell | 🟢 DONE (2026-12-09) | High | [`tasks/080-page-hash-sync.md`](tasks/080-page-hash-sync.md) |
| `TASK-083` | Music waveform invisible (bars drawn as lines, painted with fill) | 🟢 DONE (2026-12-09) | High | [`tasks/083-wave-bars-invisible.md`](tasks/083-wave-bars-invisible.md) |
| `TASK-082` | Timed comments on the real waveform (avatars + tooltip), Radica-only log | 🟢 DONE (2026-12-09) | Medium | [`tasks/082-wave-timed-comments.md`](tasks/082-wave-timed-comments.md) |
| `TASK-081` | The attester seeds FreeTunes releases (backup copy on its node) | 🟡 IN_PROGRESS | Medium | [`tasks/081-ft-seeding.md`](tasks/081-ft-seeding.md) |
| `TASK-106` | Choose the camera and microphone for calls | 🟢 DONE (2026-12-13) | Medium | [`tasks/106-call-device-choice.md`](tasks/106-call-device-choice.md) |
| `TASK-107` | No credential-shaped literals in tests (GitGuardian) | 🟢 DONE (2026-12-14) | Low | [`tasks/107-runtime-test-secrets.md`](tasks/107-runtime-test-secrets.md) |
| `TASK-108` | Testnet personas claim their @handles | 🟢 DONE (2026-12-14) | Low | [`tasks/108-testnet-handles.md`](tasks/108-testnet-handles.md) |
| `TASK-111` | Move a Mastodon account's followers to the fedlink handle (aliases) | 🟢 DONE (2026-12-14) | Medium | [`tasks/111-fedlink-aliases.md`](tasks/111-fedlink-aliases.md) |
| `TASK-109` | Update notes show raw markdown | 🟢 DONE (2026-12-14) | Low | [`tasks/109-updates-markdown.md`](tasks/109-updates-markdown.md) |
| `TASK-148` | WASM contract re-key security migration (`FDA-R-02`, `FDA-R-03`, `FDA-R-05`, `FDA-R-06`/`TASK-066`, `FDA-R-08`, `FDA-R-04` doc) | 🟡 IN_PROGRESS (external `clover-extract`/`fedlink` bump merged; merge and rollout planned for 2026-12-30) | High | [`tasks/148-contract-rekey-security-migration.md`](tasks/148-contract-rekey-security-migration.md) |
| `TASK-153` | Carry-forward leaves out delegated records feed v5 / log v4 refuse (weak app key, small-order R, integers over 2^53) | 🟢 DONE (2026-12-28) | High | [`tasks/153-carry-forward-strict-delegated-sigs.md`](tasks/153-carry-forward-strict-delegated-sigs.md) |
| `TASK-154` | Keep the old public records after the contract migration as a fixed, read-only copy, with removal by the author | 🟢 DONE (2026-12-28; the copy is published in its container `radica-legacy`) | High | [`tasks/154-legacy-public-snapshot.md`](tasks/154-legacy-public-snapshot.md) |
| `TASK-156` | Rooms page: every publicly shared room in one place | 🟢 DONE (2026-12-29; merges after `TASK-148`) | Medium | [`tasks/156-public-rooms-page.md`](tasks/156-public-rooms-page.md) |
| `TASK-157` | A small box when someone I follow goes live on Spore radio | 🟢 DONE (2026-12-30) | Medium | [`tasks/157-live-radio-alert.md`](tasks/157-live-radio-alert.md) |
| `TASK-158` | Spacing and buttons polish | 🟢 DONE | Medium | [`tasks/158-spacing-and-buttons-polish.md`](tasks/158-spacing-and-buttons-polish.md) |
| `TASK-161` | The Spore radio box also for my own station | 🟢 DONE (2026-12-30) | Medium | [`tasks/161-own-station-live-box.md`](tasks/161-own-station-live-box.md) |
| `TASK-159` | Links in comments are shown as plain text | 🟢 DONE (2026-12-30) | Medium | [`tasks/159-links-in-comments.md`](tasks/159-links-in-comments.md) |
| `TASK-160` | The Gardener must not warn or remove a bridge | 🟢 DONE (2026-12-30) | High | [`tasks/160-gardener-spares-bridges.md`](tasks/160-gardener-spares-bridges.md) |
| `TASK-162` | Link a Telegram or Matrix account to a Radica account | 🟢 DONE (2026-12-30) | Medium | [`tasks/162-link-bridge-account.md`](tasks/162-link-bridge-account.md) |
| `TASK-163` | Member buttons cover the names in the group info drawer | 🟢 DONE | Medium | [`tasks/163-member-row-buttons.md`](tasks/163-member-row-buttons.md) |
| `TASK-164` | The Telegram bridge moderates the Telegram group | 🟢 DONE (2026-12-30) | Medium | [`tasks/164-telegram-moderation.md`](tasks/164-telegram-moderation.md) |
| `TASK-165` | More Linfa and Living Tree levels, with no last one | 🟢 DONE (2026-12-30) | Medium | [`tasks/165-more-linfa-levels.md`](tasks/165-more-linfa-levels.md) |
| `TASK-166` | Pressing Reply deletes the comment being written (issue 612) | 🟢 DONE (2026-12-30) | High | [`tasks/166-reply-keeps-draft.md`](tasks/166-reply-keeps-draft.md) |
| `TASK-167` | Global search with Ctrl+K | 🟢 DONE (2026-12-30) | Medium | [`tasks/167-global-search.md`](tasks/167-global-search.md) |
| `TASK-168` | Telegram stickers and photos as images in Radica | 🟢 DONE (2026-12-30) | Medium | [`tasks/168-telegram-images.md`](tasks/168-telegram-images.md) |
| `TASK-169` | Radica images shown in the bridged Telegram group | 🟢 DONE (2026-12-30) | Medium | [`tasks/169-radica-images-to-telegram.md`](tasks/169-radica-images-to-telegram.md) |
| `TASK-170` | Keep the Hive repository in step with master | 🟡 IN_PROGRESS | Medium | [`tasks/170-hive-mirror.md`](tasks/170-hive-mirror.md) |
| `TASK-171` | Link the Hive repository beside GitHub | 🟢 DONE (2026-12-30) | Low | [`tasks/171-hive-links.md`](tasks/171-hive-links.md) |
| `TASK-187` | A mail draft cannot be deleted | 🟢 DONE (2027-01-02) | Medium | [`tasks/187-mail-delete-draft.md`](tasks/187-mail-delete-draft.md) |
| `TASK-188` | The save icon does not light up on a saved post | 🟢 DONE (2027-01-02) | Medium | [`tasks/188-saved-icon-not-lit.md`](tasks/188-saved-icon-not-lit.md) |
| `TASK-189` | Save is lost while publishing, and ignored on a post opened from a link | 🟢 DONE (2027-01-02) | Medium | [`tasks/189-save-lost-or-ignored.md`](tasks/189-save-lost-or-ignored.md) |
| `TASK-186` | The "More" menu is mixed with the posts (Modern layout) | 🟢 DONE (2027-01-02) | Medium | [`tasks/186-more-menu-behind-feed.md`](tasks/186-more-menu-behind-feed.md) |
| `TASK-185` | GIFs from GIFShare in posts, comments and chats | 🟢 DONE (2027-01-01) | Medium | [`tasks/185-gifshare-picker.md`](tasks/185-gifshare-picker.md) |
| `TASK-179` | Optional Modern Layout (Beta): opt-in X-inspired UX alongside Classic | 🟢 DONE (2027-01-01) | High | [`tasks/179-modern-layout-beta.md`](tasks/179-modern-layout-beta.md) |
| `TASK-178` | Living posts, kept alive by watering | 🟢 DONE (2027-01-01) | Medium | [`tasks/178-living-posts.md`](tasks/178-living-posts.md) |
| `TASK-176` | Emoji and reactions through the Telegram and Matrix bridges | 🟢 DONE (2027-01-01) | Medium | [`tasks/176-bridge-emoji-reactions.md`](tasks/176-bridge-emoji-reactions.md) |
| `TASK-177` | Message requests by Linfa level | 🟢 DONE (2027-01-01) | Medium | [`tasks/177-message-requests-linfa.md`](tasks/177-message-requests-linfa.md) |
| `TASK-180` | A name in Activity opens that person's profile | 🟢 DONE (2027-01-01) | Medium | [`tasks/180-activity-name-opens-profile.md`](tasks/180-activity-name-opens-profile.md) |
| `TASK-181` | Descriptions (alt text) for pictures in posts | 🟢 DONE (2027-01-01) | Medium | [`tasks/181-image-alt-text.md`](tasks/181-image-alt-text.md) |
| `TASK-182` | The people I follow (roots) must not disappear | 🟢 DONE (2027-01-01) | High | [`tasks/182-following-list-lost.md`](tasks/182-following-list-lost.md) |
| `TASK-183` | Boards missing from the "Save to a board" window | 🟢 DONE (2027-01-01) | High | [`tasks/183-boards-missing-in-save-window.md`](tasks/183-boards-missing-in-save-window.md) |
| `TASK-175` | Charts tab on the Living Tree page | 🟢 DONE (2027-01-01) | Medium | [`tasks/175-tree-charts.md`](tasks/175-tree-charts.md) |
| `TASK-174` | Retry when the on-device models do not load | 🟢 DONE (2026-12-31) | Medium | [`tasks/174-retry-local-models.md`](tasks/174-retry-local-models.md) |
| `TASK-173` | Vertical videos only in Moments, not in Tube | 🟢 DONE (2026-12-31) | Medium | [`tasks/173-vertical-videos-moments.md`](tasks/173-vertical-videos-moments.md) |
| `TASK-147` | Client & attester security audit fixes (`FDA-R-07`, `FDA-R-01`, `FDA-R-09`) + future WASM fix report | 🟢 DONE (2026-12-26) | High | [`tasks/147-security-audit-client-fixes.md`](tasks/147-security-audit-client-fixes.md) |
| `TASK-146` | Multi-language UI infrastructure and French, Brazilian Portuguese, Spanish, and German localizations | 🟢 DONE (2026-12-26) | High | [`tasks/146-interface-fr-pt-es-de.md`](tasks/146-interface-fr-pt-es-de.md) |
| `TASK-145` | Saving the profile erases a name, bio or picture that has not loaded | 🟢 DONE (2026-12-26) | High | [`tasks/145-profile-save-wipes-fields.md`](tasks/145-profile-save-wipes-fields.md) |
| `TASK-144` | Radica's interface in Italian | 🟢 DONE (2026-12-25) | High | [`tasks/144-interface-italian.md`](tasks/144-interface-italian.md) |
| `TASK-143` | CI Publish to Freenet fails on `wss://` (`fdev` built without TLS) | 🟢 DONE (2026-12-25) | High | [`tasks/143-freenet-publish-wss-tls.md`](tasks/143-freenet-publish-wss-tls.md) |
| `TASK-142` | Translate offers Portuguese, Brazilian included | 🟢 DONE (2026-12-25) | Medium | [`tasks/142-translate-portuguese.md`](tasks/142-translate-portuguese.md) |
| `TASK-141` | Read Orto blogs from their public blog contract | 🟢 DONE (2026-12-25) | High | [`tasks/141-orto-public-blog.md`](tasks/141-orto-public-blog.md) |
| `TASK-139` | Translation: a language pack that did not load is tried again | 🟢 DONE (2026-12-25) | High | [`tasks/139-translation-pack-retry.md`](tasks/139-translation-pack-retry.md) |
| `TASK-138` | Reply to any Mastodon post from Radica (by address, or from Mastodon's Reply button) | 🟢 DONE (2026-12-25) | Medium | [`tasks/138-fediverse-reply-any-post.md`](tasks/138-fediverse-reply-any-post.md) |
| `TASK-140` | Play a shared FreeTunes track from the feed | 🟢 DONE (2026-12-25) | High | [`tasks/140-freetunes-play-in-feed.md`](tasks/140-freetunes-play-in-feed.md) |
| `TASK-137` | Seasonal holiday effects (Christmas, New Year, Easter, Halloween) | 🟢 DONE (2026-12-25) | Low | [`tasks/137-seasonal-effects.md`](tasks/137-seasonal-effects.md) |
| `TASK-136` | Publish Radica to Freenet from GitHub Actions | 🟡 IN_PROGRESS | Medium | [`tasks/136-freenet-publish-ci.md`](tasks/136-freenet-publish-ci.md) |
| `TASK-135` | Moments window marks media sensitive without telling the author | 🟢 DONE (2026-12-24) | Medium | [`tasks/135-moments-sensitive-choice.md`](tasks/135-moments-sensitive-choice.md) |
| `TASK-134` | Fediverse pictures from the bridge's copy on Freenet | 🟢 DONE (2026-12-24) | Medium | [`tasks/134-fediverse-pictures.md`](tasks/134-fediverse-pictures.md) |
| `TASK-133` | One app list shared with Liliput (`radica-apps`) | 🟢 DONE (2026-12-23) | Medium | [`tasks/133-shared-apps-list.md`](tasks/133-shared-apps-list.md) |
| `TASK-132` | Ready config for your own fedlink bridge | 🟢 DONE (2026-12-22) | Medium | [`tasks/132-own-fedlink-bridge-config.md`](tasks/132-own-fedlink-bridge-config.md) |
| `TASK-131` | "Fediverse" tab in the home feed scope bar, with a setup placeholder | 🟢 DONE (2026-12-19) | Medium | [`tasks/131-fediverse-feed-tab.md`](tasks/131-fediverse-feed-tab.md) |
| `TASK-130` | First DM sometimes arrives only after reopening the chat (intermittent, e2e) | 🟡 IN_PROGRESS | High | [`tasks/130-first-dm-not-live.md`](tasks/130-first-dm-not-live.md) |
| `TASK-129` | Radica's stack on Freenet: `docs/STACK.md` with diagrams | 🟢 DONE (2026-12-18) | Medium | [`tasks/129-stack-page.md`](tasks/129-stack-page.md) |
| `TASK-128` | Link preview (Open Graph / Twitter card) for radica.scobrudot.dev | 🟢 DONE (2026-12-17) | Medium | [`tasks/128-link-preview.md`](tasks/128-link-preview.md) |
| `TASK-127` | New own post lost from the stored feed by a stale feed read | 🟢 DONE (2026-12-17) | Medium | [`tasks/127-own-feed-save-race.md`](tasks/127-own-feed-save-race.md) |
| `TASK-126` | Video posts dropped by the canonical check: own profile Videos (0), unseen by readers | 🟢 DONE (2026-12-17) | High | [`tasks/126-profile-videos-tab-missing-video.md`](tasks/126-profile-videos-tab-missing-video.md) |
| `TASK-125` | Video post published without its video (sensitive frame) | 🟢 DONE (2026-12-17) | High | [`tasks/125-video-post-sensitive-frame.md`](tasks/125-video-post-sensitive-frame.md) |
| `TASK-124` | Heavy containers (filter, translation, GIFs) over the node WebSocket at custom domains | 🟢 DONE (2026-12-17) | Medium | [`tasks/124-heavy-over-websocket.md`](tasks/124-heavy-over-websocket.md) |
| `TASK-123` | Radica served from a Freenet custom domain (hosted node) | 🟢 DONE (2026-12-17) | Medium | [`tasks/123-custom-domain.md`](tasks/123-custom-domain.md) |
| `TASK-122` | Tube page: browse and watch post videos | 🟢 DONE | Medium | [`tasks/122-tube-page.md`](tasks/122-tube-page.md) |
| `TASK-121` | Long-form video in posts (groundwork for Tube) | 🟢 DONE | Medium | [`tasks/121-long-form-video.md`](tasks/121-long-form-video.md) |
| `TASK-120` | Archive app: compressed backup of public posts | 🟡 IN_PROGRESS | Medium | [`tasks/120-archive-app.md`](tasks/120-archive-app.md) |
| `TASK-119` | My profile page header looks disorganised (avatar, bio, actions) | 🟢 DONE | Low | [`tasks/119-profile-head-layout.md`](tasks/119-profile-head-layout.md) |
| `TASK-117` | Linux microphone and speaker through PipeWire / PulseAudio (cpal 0.18) | 🟢 DONE (2026-12-15) | Medium | [`tasks/117-linux-audio-pipewire.md`](tasks/117-linux-audio-pipewire.md) |
| `TASK-118` | The `directory` log no longer validates on a fresh node (5 s compute limit) | 🟢 DONE | High | [`tasks/118-directory-validate-cost.md`](tasks/118-directory-validate-cost.md) |
| `TASK-116` | Radio section: live Spore stations listed and playable in Radica | 🟢 DONE (2026-12-15) | Medium | [`tasks/116-spore-radio-section.md`](tasks/116-spore-radio-section.md) |
| `TASK-115` | A first DM to someone with no inbox yet does not arrive live | 🟢 DONE (2026-12-15) | Medium | [`tasks/115-live-dm-fresh-inbox.md`](tasks/115-live-dm-fresh-inbox.md) |
| `TASK-114` | Desktop app restores launch-time storage on in-app reload (Sign Out does not stick) | 🟢 DONE (2026-12-15) | High | [`tasks/114-desktop-storage-reload.md`](tasks/114-desktop-storage-reload.md) |
| `TASK-113` | A call to someone who never wrote back says why it cannot ring | 🟢 DONE (2026-12-15) | High | [`tasks/113-call-first-contact.md`](tasks/113-call-first-contact.md) |
| `TASK-112` | The fediverse bridge starts with the app after a reload | 🟢 DONE (2026-12-15) | High | [`tasks/112-fedlink-autostart.md`](tasks/112-fedlink-autostart.md) |
| `TASK-110` | One self-hosting guide for the whole infrastructure | 🟢 DONE (2026-12-14) | Medium | [`tasks/110-self-hosting-guide.md`](tasks/110-self-hosting-guide.md) |
| `TASK-105` | Follow Mastodon accounts through fedlink (claim handle, follow, reply/like) | 🟢 DONE (2026-12-13) | High | [`tasks/105-fedlink-mastodon.md`](tasks/105-fedlink-mastodon.md) |
| `TASK-104` | Fediverse tab's disabled buttons look enabled; gerda hint outdated | 🟢 DONE (2026-12-13) | Low | [`tasks/104-fedi-disabled-buttons.md`](tasks/104-fedi-disabled-buttons.md) |
| `TASK-108` | Two clients on one node share a Secret Chat device key, messages unreadable | 🟢 DONE (2026-12-14) | High | [`tasks/108-secret-chat-shared-device.md`](tasks/108-secret-chat-shared-device.md) |
| `TASK-103` | A callee's video rtc-node session can outlive the call | 🟢 DONE (2026-12-13) | Medium | [`tasks/103-callee-window-cleanup.md`](tasks/103-callee-window-cleanup.md) |
| `TASK-102` | Testnet Fediverse tab says not supported (testnet uses the production bridge; fedlink off by default) | 🟢 DONE (2026-12-13) | High | [`tasks/102-testnet-fedlink-default.md`](tasks/102-testnet-fedlink-default.md) |
| `TASK-101` | The Matrix bridge rejects room version 12 room ids | 🟢 DONE (2026-12-13) | Medium | [`tasks/101-bridge-room-v12.md`](tasks/101-bridge-room-v12.md) |
| `TASK-100` | E2E test of the Matrix bridge against a real continuwuity | 🟢 DONE (2026-12-13) | Medium | [`tasks/100-matrix-bridge-e2e.md`](tasks/100-matrix-bridge-e2e.md) |
| `TASK-097` | End-to-end tests in CI (testnet + headless harness) | 🟢 DONE (2026-12-13) | High | [`tasks/097-e2e-ci.md`](tasks/097-e2e-ci.md) |
| `TASK-098` | Support page lists the libp2p-rtc relay; guide and updates check | 🟢 DONE (2026-12-13) | Low | [`tasks/098-support-libp2p-relay.md`](tasks/098-support-libp2p-relay.md) |
| `TASK-099` | Founder creates and links a community chat from the banner | 🟢 DONE (2026-12-13) | Medium | [`tasks/099-community-chat-button.md`](tasks/099-community-chat-button.md) |
| `TASK-096` | Video in libp2p calls on Linux and macOS (WebCodecs in the call window) | 🟢 DONE (2026-12-13) | High | [`tasks/096-libp2p-video.md`](tasks/096-libp2p-video.md) |
| `TASK-095` | WebRTC and libp2p calls side by side (invite offers both, enable-and-answer, debug PeerIds) | 🟢 DONE (2026-12-13) | High | [`tasks/095-multi-backend-calls.md`](tasks/095-multi-backend-calls.md) |
| `TASK-094` | Headless desktop test harness (Xvfb) | 🟢 DONE (2026-12-13) | Medium | [`tasks/094-xvfb-harness.md`](tasks/094-xvfb-harness.md) |
| `TASK-093` | Seeded local Radica testnet with a mock Viso, `nix run .#desktop-testnet` and a second user `desktop-testnet-b` | 🟢 DONE (2026-12-13) | Medium | [`tasks/093-local-testnet.md`](tasks/093-local-testnet.md) |
| `TASK-092` | libp2p calls on every desktop OS, rtc-node protocol v3, local node, Debug view | 🟢 DONE (2026-12-13) | High | [`tasks/092-libp2p-cross-platform-debug.md`](tasks/092-libp2p-cross-platform-debug.md) |
| `TASK-092` | Popups keep the focus, pages announce themselves | 🟢 DONE (2026-12-12) | High | [`tasks/092-popup-focus-page-titles.md`](tasks/092-popup-focus-page-titles.md) |
| `TASK-091` | UX and accessibility quick fixes: toasts, contrast, IME Enter, target size, roles, empty feed | 🟢 DONE (2026-12-12) | High | [`tasks/091-ux-accessibility-quick-fixes.md`](tasks/091-ux-accessibility-quick-fixes.md) |
| `TASK-090` | rtc-node updates itself and sends crash reports behind Radica's back | 🟢 DONE (2026-12-11) | High | [`tasks/090-rtc-node-flags.md`](tasks/090-rtc-node-flags.md) |
| `TASK-089` | Identity & keys: split the crowded page into tabs (reorganise only) | 🟢 DONE (2026-12-10) | Medium | [`tasks/089-identity-keys-tabs.md`](tasks/089-identity-keys-tabs.md) |
| `TASK-088` | Calls stay on "Calling…": signals arrive late or never | 🟢 DONE (2026-12-10) | High | [`tasks/088-call-signal-delivery.md`](tasks/088-call-signal-delivery.md) |
| `TASK-087` | Voice and video calls on Android (webview WebRTC) | 🟡 IN_PROGRESS | High | [`tasks/087-android-calls.md`](tasks/087-android-calls.md) |
| `TASK-086` | Clover Reader in Apps | 🟢 DONE (2026-12-10) | Low | [`tasks/086-clover-reader-app.md`](tasks/086-clover-reader-app.md) |
| `TASK-084` | Desktop voice/video calls: webview WebRTC, Rust WebRTC, libp2p | 🟡 IN_PROGRESS | High | [`tasks/084-desktop-calls.md`](tasks/084-desktop-calls.md) |
| `TASK-085` | Spore in Apps; radio online/offline in profile Connections | 🟡 IN_PROGRESS | Medium | [`tasks/085-spore-app-radio-status.md`](tasks/085-spore-app-radio-status.md) |
| `TASK-078` | Community links on the landing page | 🟢 DONE (2026-12-08) | Low | [`tasks/078-landing-community-links.md`](tasks/078-landing-community-links.md) |
| `TASK-077` | DM and Secret Chat sends freeze the page for seconds | 🟢 DONE (2026-12-08) | High | [`tasks/077-dm-send-pow-freeze.md`](tasks/077-dm-send-pow-freeze.md) |
| `TASK-076` | Resizable chat sidebar on desktop | 🟢 DONE (2026-12-08) | Medium | [`tasks/076-chat-sidebar-resize.md`](tasks/076-chat-sidebar-resize.md) |
| `TASK-075` | "Search all of Freenet" link under the feed search | 🟢 DONE (2026-12-08) | Low | [`tasks/075-search-all-freenet-link.md`](tasks/075-search-all-freenet-link.md) |
| `TASK-150` | Persistent Activity notification read state and reliable Mark all read | 🟢 DONE (2026-12-28) | High | [`tasks/150-notif-read-persistence.md`](tasks/150-notif-read-persistence.md) |
| `TASK-151` | Unjoined active community appears under Joined after sorting | 🟢 DONE (2026-12-28) | Medium | [`tasks/151-unjoined-community-shown-under-joined.md`](tasks/151-unjoined-community-shown-under-joined.md) |
| `TASK-152` | Switch FreeTunes directory reader to hardened contract | 🟢 DONE (2026-12-28) | High | [`tasks/152-freetunes-hardened-directory.md`](tasks/152-freetunes-hardened-directory.md) |
| `TASK-155` | Articles whose post holds only the link show as "Untitled Article" | 🟢 DONE (2026-12-29) | Medium | [`tasks/155-article-title-from-bare-token.md`](tasks/155-article-title-from-bare-token.md) |
| `TASK-172` | Online dot on direct messages (optional, mutual follows only) | 🟢 DONE | Medium | [`tasks/172-online-dot.md`](tasks/172-online-dot.md) |
| `TASK-184` | Honour Viso app key revocations (client only) | 🟢 DONE (2027-01-01) | High | [`tasks/184-viso-key-revocation.md`](tasks/184-viso-key-revocation.md) |
| `TASK-190` | The Modern layout's left sidebar can shrink to icons only | 🟢 DONE (2027-01-02) | Medium | [`tasks/190-modern-sidebar-icons-only.md`](tasks/190-modern-sidebar-icons-only.md) |

---

## 🌐 Social Hub Coverage & Expansion Roadmap

Radica's core vision is to serve as a **single decentralized Hub on Freenet** that brings familiar web social UX together without central servers.

### Already Covered
- **Twitter / X → Feed (`#feed-view`)**: Short-form *Thoughts*, Reposts, `#hashtags`, Polls, Events, and live search.
- **Instagram → Moments (`#media-modal`)**: Visual card gallery for photos and short videos with client-side compression and unified composer.
- **Reddit → Communities (`#communities-modal`, `r/slug`)**: Forum threads with upvote/downvote net scoring, `Hot`/`New`/`Top` ranking, flairs, and community moderation.
- **Telegram / Signal → P2P Chat**: DMs, E2EE Private Rooms & Broadcast Channels, Community Chats, and Secret Chats (TTL / burn).
- **Luma / Meetup → Events (`TASK-009`)**: Start/end with timezone, capacity and cover, signed RSVPs (`Going` / `Interested` / `Not going`), Upcoming list / month calendar, and reminders in notifications.
- **Email → Radica Mail**: Post-quantum encrypted email client (`ML-KEM-768` + `ML-DSA-65`) interoperable with native Freenet Mail.
- **Substack / Medium → Articles (`TASK-004`)**: Long-form Markdown articles, drafts, and newsletter delivery via Radica Mail.
- **TikTok / YouTube → Reels & Tube (`TASK-006`, `TASK-121`, `TASK-122`)**: Vertical short-video player in Moments, videos up to about an hour, and a video page with a channel per author.
- **Pinterest / Are.na → Boards (`TASK-007`)**: Public and private curated *Boards* on User Walls with shareable `#board=...` permalinks.
- **Spotify / FreeTunes → Music & Radio (`TASK-008`, `TASK-116`)**: Persistent mini-player, FreeTunes integration, live Spore stations and FreeTunes Radio channels.

---

## 🎯 Task Status Legend
- ⚪ `TODO`: Backlog / planned
- 🟡 `IN_PROGRESS`: Currently being worked on or verified
- 🟢 `DONE`: Implemented, tested, and documented in `CHANGELOG.md` & `updates.ts`
