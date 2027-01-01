// Private room / channel modals: create (group or broadcast channel, avatar, quick-pick members), invite, join.
// Moved out of main.ts (TASK-042); initRoomModals runs where the block was.
import { freenet } from "./freenet";
import { withBusy } from "./busy.ts";
import { showRetryToast, showToast } from "./dialogs.ts";
import { checkUploadImage } from "./moderation.ts";
import { compressAvatarFile } from "./avatar";
import { escapeHtml, safeUrl, shortenKey } from "./html.ts";
import { onUiLang, t, tn } from "./i18n.ts";
import type { ParsedRoomInvite } from "./nativeRooms.ts";
import type { PrivateRoom, UserIdentity } from "./types.ts";

/** main.ts state the block reads: live getters, the variables stay in main.ts. */
export interface RoomModalsState {
  readonly currentIdentity: UserIdentity | null;
  readonly followingKeys: string[];
  readonly activeChatPrivateRoom: PrivateRoom | null;
}

/** What the block needs from main.ts. */
export interface RoomModalsDeps {
  state: RoomModalsState;
  newPrivateRoomBtn: HTMLButtonElement | null;
  newChannelBtn: HTMLButtonElement | null;
  chatInviteBtn: HTMLButtonElement | null;
  joinPrivateRoomBtn: HTMLButtonElement | null;
  selectPrivateRoom(room: PrivateRoom): Promise<void>;
  inviteLinkOf(room: PrivateRoom): Promise<string | null>;
  riverCodeIn(raw: string): string | null;
  inviteFromParams(params: URLSearchParams): ParsedRoomInvite | null;
}

let S: RoomModalsState;
let newPrivateRoomBtn: RoomModalsDeps["newPrivateRoomBtn"];
let newChannelBtn: RoomModalsDeps["newChannelBtn"];
let chatInviteBtn: RoomModalsDeps["chatInviteBtn"];
let joinPrivateRoomBtn: RoomModalsDeps["joinPrivateRoomBtn"];
let selectPrivateRoom: RoomModalsDeps["selectPrivateRoom"];
let inviteLinkOf: RoomModalsDeps["inviteLinkOf"];
let riverCodeIn: RoomModalsDeps["riverCodeIn"];
let inviteFromParams: RoomModalsDeps["inviteFromParams"];

// The element lookups, helpers and listeners all live in initRoomModals: as consts there, TS keeps
// the null checks narrowed inside the listener closures, as it did in main.ts.
export function initRoomModals(deps: RoomModalsDeps) {
  S = deps.state;
  ({ newPrivateRoomBtn, newChannelBtn, chatInviteBtn, joinPrivateRoomBtn, selectPrivateRoom, inviteLinkOf, riverCodeIn, inviteFromParams } = deps);

  // Create Private Room Modal Elements
  const createPrivateRoomModal = document.getElementById("create-private-room-modal") as HTMLElement | null;
  const createPrivroomCloseBtn = document.getElementById("create-privroom-close-btn") as HTMLButtonElement | null;
  const createPrivroomCancelBtn = document.getElementById("create-privroom-cancel-btn") as HTMLButtonElement | null;
  const createPrivroomSubmitBtn = document.getElementById("create-privroom-submit-btn") as HTMLButtonElement | null;
  const privroomNameInput = document.getElementById("privroom-name-input") as HTMLInputElement | null;
  const privroomNameLabel = document.getElementById("privroom-name-label") as HTMLElement | null;
  const privroomTypeGroup = document.getElementById("privroom-type-group") as HTMLInputElement | null;
  const privroomTypeChannel = document.getElementById("privroom-type-channel") as HTMLInputElement | null;
  const privroomTypeGroupLabel = document.getElementById("privroom-type-group-label") as HTMLElement | null;
  const privroomTypeChannelLabel = document.getElementById("privroom-type-channel-label") as HTMLElement | null;
  const privroomChannelOptions = document.getElementById("privroom-channel-options") as HTMLElement | null;
  const privroomLinkDiscussionCheck = document.getElementById("privroom-link-discussion-check") as HTMLInputElement | null;
  const privroomMembersInput = document.getElementById("privroom-members-input") as HTMLTextAreaElement | null;
  const privroomQuickPick = document.getElementById("privroom-quick-pick") as HTMLElement | null;
  const privroomAvatarPreview = document.getElementById("privroom-avatar-preview") as HTMLElement | null;
  const privroomAvatarInput = document.getElementById("privroom-avatar-input") as HTMLInputElement | null;
  const privroomAvatarRemoveBtn = document.getElementById("privroom-avatar-remove-btn") as HTMLButtonElement | null;
  let privroomAvatarData: string | null = null;
  let avatarPick: File | null = null; // the file being checked; null once the image is removed

  // Invite Private Room Modal Elements
  const invitePrivroomModal = document.getElementById("invite-privroom-modal") as HTMLElement | null;
  const invitePrivroomCloseBtn = document.getElementById("invite-privroom-close-btn") as HTMLButtonElement | null;
  const invitePrivroomCancelBtn = document.getElementById("invite-privroom-cancel-btn") as HTMLButtonElement | null;
  const invitePrivroomSubmitBtn = document.getElementById("invite-privroom-submit-btn") as HTMLButtonElement | null;
  const invitePrivroomKeyInput = document.getElementById("invite-privroom-key-input") as HTMLInputElement | null;
  const invitePrivroomLinkInput = document.getElementById("invite-privroom-link-input") as HTMLInputElement | null;
  const copyPrivroomLinkBtn = document.getElementById("copy-privroom-link-btn") as HTMLButtonElement | null;
  const sharePrivroomLinkBtn = document.getElementById("share-privroom-link-btn") as HTMLButtonElement | null;
  const copyLinkFeedback = document.getElementById("copy-link-feedback") as HTMLElement | null;

  // Join Private Room Modal Elements
  const joinPrivroomModal = document.getElementById("join-privroom-modal") as HTMLElement | null;
  const joinPrivroomCloseBtn = document.getElementById("join-privroom-close-btn") as HTMLButtonElement | null;
  const joinPrivroomCancelBtn = document.getElementById("join-privroom-cancel-btn") as HTMLButtonElement | null;
  const joinPrivroomSubmitBtn = document.getElementById("join-privroom-submit-btn") as HTMLButtonElement | null;
  const joinPrivroomInput = document.getElementById("join-privroom-input") as HTMLTextAreaElement | null;

  // Event listeners for Private Rooms & Channels
  const updatePrivroomTypeUI = () => {
    const isChannel = !!privroomTypeChannel?.checked;
    privroomTypeGroupLabel?.classList.toggle("active", !isChannel);
    privroomTypeChannelLabel?.classList.toggle("active", isChannel);
    if (privroomChannelOptions) privroomChannelOptions.style.display = isChannel ? "block" : "none";
    if (privroomNameLabel) privroomNameLabel.textContent = isChannel ? t("Channel Name") : t("Room Name");
    if (privroomNameInput) privroomNameInput.placeholder = isChannel ? t("e.g. Radica News, Daily Alpha...") : t("e.g. Secret Council, Core Devs...");
    const submitText = createPrivroomSubmitBtn?.querySelector("span");
    if (submitText) submitText.textContent = isChannel ? t("Create Broadcast Channel") : t("Create Encrypted Room");
  };
  privroomTypeGroup?.addEventListener("change", updatePrivroomTypeUI);
  privroomTypeChannel?.addEventListener("change", updatePrivroomTypeUI);
  onUiLang(updatePrivroomTypeUI);

  function resetPrivroomAvatarUI() {
    privroomAvatarData = null;
    avatarPick = null;
    if (privroomAvatarInput) privroomAvatarInput.value = "";
    if (privroomAvatarPreview) {
      privroomAvatarPreview.innerHTML = "📷";
      privroomAvatarPreview.style.border = "2px dashed var(--border)";
    }
    if (privroomAvatarRemoveBtn) privroomAvatarRemoveBtn.style.display = "none";
  }

  if (privroomAvatarPreview && privroomAvatarInput) {
    privroomAvatarPreview.addEventListener("click", () => {
      privroomAvatarInput.click();
    });

    privroomAvatarInput.addEventListener("change", () => {
      const file = privroomAvatarInput.files?.[0];
      if (!file) return;
      avatarPick = file;
      const run = async () => {
        if (avatarPick !== file) return;
        const { block, retry } = await checkUploadImage(file);
        if (avatarPick !== file) return;
        if (block) {
          privroomAvatarInput.value = "";
          return showRetryToast(block, retry, () => void run());
        }
        try {
          const dataUrl = await compressAvatarFile(file, 96, 0.6);
          if (avatarPick !== file) return;
          privroomAvatarData = dataUrl;
          privroomAvatarPreview.innerHTML = `<img src="${safeUrl(dataUrl)}" style="width:100%;height:100%;border-radius:50%;object-fit:cover;" />`;
          privroomAvatarPreview.style.border = "2px solid var(--primary)";
          if (privroomAvatarRemoveBtn) privroomAvatarRemoveBtn.style.display = "inline-block";
        } catch (err: any) {
          showToast(t("Could not process image: {error}", { error: err.message || err }), "error");
        }
      };
      void run();
    });
  }

  if (privroomAvatarRemoveBtn) {
    privroomAvatarRemoveBtn.addEventListener("click", () => {
      resetPrivroomAvatarUI();
    });
  }

  if (newPrivateRoomBtn && createPrivateRoomModal) {
    newPrivateRoomBtn.addEventListener("click", () => {
      if (!S.currentIdentity) {
        showToast(t("Please sign in or create an identity first."), "warning");
        return;
      }
      resetPrivroomAvatarUI();
      if (privroomTypeGroup) privroomTypeGroup.checked = true;
      updatePrivroomTypeUI();
      if (privroomNameInput) privroomNameInput.value = "";
      if (privroomMembersInput) privroomMembersInput.value = "";

      // Quick-pick peers from following and known peers
      if (privroomQuickPick) {
        const candidates = Array.from(
          new Set([...S.followingKeys, ...freenet.getChatPeers(S.currentIdentity.pubkey)])
        ).filter((pk) => pk && pk !== S.currentIdentity!.pubkey);

        if (candidates.length === 0) {
          privroomQuickPick.innerHTML = `<span style="font-size: 0.75rem; color: var(--text-muted);">${t("No contacts yet. You can paste 64-hex public keys directly.")}</span>`;
        } else {
          privroomQuickPick.innerHTML = candidates
            .map((pk) => {
              const p = freenet.knownPeers[pk];
              const name = p?.display_name || `@${shortenKey(pk)}`;
              return `<button type="button" class="btn-secondary btn-sm quick-pick-btn" data-key="${escapeHtml(pk)}" style="font-size: 0.7rem; padding: 2px 6px;">+ ${escapeHtml(name)}</button>`;
            })
            .join("");

          privroomQuickPick.querySelectorAll(".quick-pick-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
              const key = (btn as HTMLElement).dataset.key!;
              const cur = privroomMembersInput ? privroomMembersInput.value.trim() : "";
              if (privroomMembersInput) {
                if (cur.includes(key)) return;
                privroomMembersInput.value = cur ? `${cur}\n${key}` : key;
              }
            });
          });
        }
      }

      createPrivateRoomModal.style.display = "flex";
    });
  }

  if (newChannelBtn && createPrivateRoomModal) {
    newChannelBtn.addEventListener("click", () => {
      if (!S.currentIdentity) {
        showToast(t("Please sign in or create an identity first."), "warning");
        return;
      }
      resetPrivroomAvatarUI();
      if (privroomTypeChannel) privroomTypeChannel.checked = true;
      updatePrivroomTypeUI();
      if (privroomNameInput) privroomNameInput.value = "";
      if (privroomMembersInput) privroomMembersInput.value = "";
      createPrivateRoomModal.style.display = "flex";
      privroomNameInput?.focus();
    });
  }

  if (createPrivroomCloseBtn && createPrivateRoomModal) {
    createPrivroomCloseBtn.addEventListener("click", () => {
      createPrivateRoomModal.style.display = "none";
    });
  }

  if (createPrivroomCancelBtn && createPrivateRoomModal) {
    createPrivroomCancelBtn.addEventListener("click", () => {
      createPrivateRoomModal.style.display = "none";
    });
  }

  if (createPrivroomSubmitBtn && createPrivateRoomModal) {
    createPrivroomSubmitBtn.addEventListener("click", async () => {
      if (!S.currentIdentity) return;
      const name = privroomNameInput ? privroomNameInput.value.trim() : "";
      if (!name) {
        showToast(t("Please enter a room name."), "warning");
        return;
      }

      const rawMembers = privroomMembersInput ? privroomMembersInput.value : "";
      const memberKeys = rawMembers
        .split(/[\n,; ]+/)
        .map((k) => k.trim())
        .filter((k) => k.length === 64);

      const isChannel = !!privroomTypeChannel?.checked;
      const linkDiscussion = isChannel && !!privroomLinkDiscussionCheck?.checked;

      try {
        const identity = S.currentIdentity;
        const room = await withBusy(createPrivroomSubmitBtn, linkDiscussion ? t("Creating the comments room…") : isChannel ? t("Creating channel…") : t("Creating room…"), async (say) => {
          let discRoom: PrivateRoom | undefined;
          if (linkDiscussion) {
            discRoom = await freenet.createPrivateRoom(identity, `${name} · Comments`, memberKeys, undefined, {});
            say(isChannel ? t("Creating channel…") : t("Creating room…"));
          }
          const created = await freenet.createPrivateRoom(identity, name, memberKeys, undefined, {
            is_channel: isChannel,
            linked_room_id: discRoom?.id,
            avatar_url: privroomAvatarData || undefined,
          });
          if (discRoom) {
            say(t("Linking the comments room…"));
            await freenet.setRoomLinkedDiscussion(identity, discRoom.id, created.id);
          }
          return created;
        });
        createPrivateRoomModal.style.display = "none";
        await selectPrivateRoom(room);
        showToast(isChannel ? t("Broadcast Channel \"{name}\" created!", { name }) : tn(room.members.length, "Private Room \"{name}\" created with {n} member(s)!", "Private Room \"{name}\" created with {n} member(s)!", { name }), "info");
      } catch (err: any) {
        // a slow node can still publish it after we stop waiting: trying again at once could make a twin
        showToast(/timeout/i.test(String(err?.message ?? err))
          ? isChannel
            ? t("Your Freenet node is slow to publish the new channel (few peers yet, or just started). Wait a minute and look for it in your chat list before trying again.")
            : t("Your Freenet node is slow to publish the new room (few peers yet, or just started). Wait a minute and look for it in your chat list before trying again.")
          : isChannel
            ? t("Could not create channel: {error}", { error: err.message || err })
            : t("Could not create room: {error}", { error: err.message || err }), "error", 10000);
      }
    });
  }

  if (chatInviteBtn && invitePrivroomModal) {
    chatInviteBtn.addEventListener("click", async () => {
      if (!S.activeChatPrivateRoom || !S.currentIdentity) return;
      if (invitePrivroomKeyInput) invitePrivroomKeyInput.value = "";
      if (copyLinkFeedback) copyLinkFeedback.style.display = "none";

      // Generate zero-knowledge invite link with room encryption key in URL fragment
      const link = await inviteLinkOf(S.activeChatPrivateRoom);
      if (link && invitePrivroomLinkInput) invitePrivroomLinkInput.value = link;

      if (sharePrivroomLinkBtn) {
        sharePrivroomLinkBtn.style.display = typeof navigator !== "undefined" && !!navigator.share ? "inline-block" : "none";
      }

      invitePrivroomModal.style.display = "flex";
    });
  }

  if (copyPrivroomLinkBtn && invitePrivroomLinkInput) {
    copyPrivroomLinkBtn.addEventListener("click", async () => {
      const link = invitePrivroomLinkInput.value.trim();
      if (!link) return;
      try {
        await navigator.clipboard.writeText(link);
      } catch {
        invitePrivroomLinkInput.select();
        document.execCommand("copy");
      }
      if (copyLinkFeedback) {
        copyLinkFeedback.style.display = "block";
        setTimeout(() => {
          if (copyLinkFeedback) copyLinkFeedback.style.display = "none";
        }, 3000);
      }
    });
  }

  if (sharePrivroomLinkBtn && invitePrivroomLinkInput) {
    sharePrivroomLinkBtn.addEventListener("click", async () => {
      const link = invitePrivroomLinkInput.value.trim();
      if (!link) return;
      const roomName =
        S.activeChatPrivateRoom && S.currentIdentity
          ? await freenet.getPrivateRoomDecryptedName(S.currentIdentity, S.activeChatPrivateRoom, true) // English: it is sent
          : "Private Room";
      if (navigator.share) {
        try {
          await navigator.share({
            title: `Join ${roomName} on Radica`,
            text: `Join encrypted private room "${roomName}" on Radica:`,
            url: link,
          });
        } catch (err: any) {
          if (err.name !== "AbortError") {
            console.error("Error sharing invite link:", err);
          }
        }
      }
    });
  }

  if (joinPrivateRoomBtn && joinPrivroomModal) {
    joinPrivateRoomBtn.addEventListener("click", () => {
      if (!S.currentIdentity) {
        showToast(t("Please sign in or create an identity first."), "warning");
        return;
      }
      if (joinPrivroomInput) joinPrivroomInput.value = "";
      joinPrivroomModal.style.display = "flex";
    });
  }

  if (joinPrivroomCloseBtn && joinPrivroomModal) {
    joinPrivroomCloseBtn.addEventListener("click", () => {
      joinPrivroomModal.style.display = "none";
    });
  }

  if (joinPrivroomCancelBtn && joinPrivroomModal) {
    joinPrivroomCancelBtn.addEventListener("click", () => {
      joinPrivroomModal.style.display = "none";
    });
  }

  if (joinPrivroomSubmitBtn && joinPrivroomModal) {
    joinPrivroomSubmitBtn.addEventListener("click", async () => {
      if (!S.currentIdentity) return;
      const raw = joinPrivroomInput ? joinPrivroomInput.value.trim() : "";
      if (!raw) {
        showToast(t("Please paste a private room invite link or fragment."), "warning");
        return;
      }

      try {
        if (raw.includes("BEGIN RIVER IDENTITY") || riverCodeIn(raw)) {
          showToast(t("River invites no longer work: River rooms are retired. Ask the room owner for its new Radica invite link."), "warning", 6000);
          return;
        }
        let fragment = raw;
        if (raw.includes("#")) {
          fragment = raw.split("#")[1];
        } else if (raw.includes("?")) {
          fragment = raw.split("?")[1];
        }

        const invite = inviteFromParams(new URLSearchParams(fragment));
        if (!invite) {
          showToast(t("Invalid invite link format. Missing join_room or valid 64-hex encryption key."), "error");
          return;
        }
        const { name } = invite;
        const identity = S.currentIdentity;
        const room = await withBusy(joinPrivroomSubmitBtn, t("Joining…"), () => freenet.joinPrivateRoomFromInvite(identity, invite));

        joinPrivroomModal.style.display = "none";
        await selectPrivateRoom(room);
        showToast(t("Successfully joined private room \"{name}\"!", { name }), "info");
      } catch (err: any) {
        showToast(t("Could not join private room: {error}", { error: err.message || err }), "error");
      }
    });
  }

  if (invitePrivroomCloseBtn && invitePrivroomModal) {
    invitePrivroomCloseBtn.addEventListener("click", () => {
      invitePrivroomModal.style.display = "none";
    });
  }

  if (invitePrivroomCancelBtn && invitePrivroomModal) {
    invitePrivroomCancelBtn.addEventListener("click", () => {
      invitePrivroomModal.style.display = "none";
    });
  }

  if (invitePrivroomSubmitBtn && invitePrivroomModal) {
    invitePrivroomSubmitBtn.addEventListener("click", async () => {
      if (!S.currentIdentity || !S.activeChatPrivateRoom) return;
      const key = invitePrivroomKeyInput ? invitePrivroomKeyInput.value.trim() : "";
      if (!key || key.length !== 64) {
        showToast(t("Please enter a valid 64-character hex public key."), "warning");
        return;
      }

      try {
        const [identity, roomId] = [S.currentIdentity, S.activeChatPrivateRoom.id];
        const updated = await withBusy(invitePrivroomSubmitBtn, t("Inviting…"), () => freenet.inviteMemberToPrivateRoom(identity, roomId, key));
        invitePrivroomModal.style.display = "none";
        await selectPrivateRoom(updated);
        showToast(t("Peer invited! The room key has been encrypted and shared with @{key}.", { key: shortenKey(key) }), "info");
      } catch (err: any) {
        showToast(t("Could not invite member: {error}", { error: err.message || err }), "error");
      }
    });
  }
}
