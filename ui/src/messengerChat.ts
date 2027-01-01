import { OTHER_DEVICE, UNREADABLE } from "./secretChatTransport.ts";
import { withBusy } from "./busy.ts";
import { confirmDialog, promptDialog, showRetryToast } from "./dialogs.ts";
import { msg, t, tn, translateDom } from "./i18n.ts";
import {
  computeSafetyBlocks,
  shouldHydratePreview,
  shouldUpdateCachedPreview,
  STAGE_SWIPE_IGNORED_SELECTOR,
  isStageBackSwipe,
  resolveMessageSwipeStep,
  resolveThreadScrollAction,
  shouldDeferBackgroundRender,
  unreadSeparatorAt,
  enterSends,
  formatJoinNotice,
  type MessageSwipePhase,
  type PreviewItem,
} from "./messengerLogic.ts";
export { computeSafetyBlocks, shouldHydratePreview, shouldUpdateCachedPreview, type PreviewItem };
import { PALETTE_KEY, isRoomGardenerActive, isRoomBridged, BRIDGE_NOTICE, senderColor, makeMonogram, formatDateSeparator, formatClock, reconcileRows, shownMarker } from "./messengerFormat.ts";
export { reconcileRows };
import { messengerShellHtml } from "./messengerShell.ts";
import { createDrawer } from "./messengerDrawer.ts";
import { createMentions } from "./messengerMentions.ts";
import { createNewChat } from "./messengerNewChat.ts";
import { createInbox, onlineDotHtml } from "./messengerInbox.ts";
import { personaName } from "./crypto.ts";
import { normalizeHandle } from "./handles.ts";
import { plainMentions, renderChatText } from "./caption.ts";
import { CHAT_REACTIONS } from "./logfold.ts";
import { reactionEmoji } from "../../shared/bridge.js";
import { safeStorage } from "./storage.ts";
import { initSidebarResize } from "./sidebarResize.ts";
import { durable } from "./durable.ts";
import { generateDefaultAvatar } from "./avatar.ts";
import { fillFreetunes, freetunesCard } from "./freetunes.ts";
import { fillFreepolls, freepollsCard, type PollNet } from "./freepolls.ts";
import { fillAsocial, asocialCard } from "./asocial.ts";
import { fillFh, fhCard } from "./fh.ts";
import { wormholeCard, fillWormhole } from "./wormhole.ts";
import { freetreeCard } from "./freetree.ts";
import { sporeRadioCard } from "./sporeRadio.ts";
import {
  canCaptureVideoNote,
  canRecordVoice,
  canUseLiveMediaCapture,
  chatMediaCardsHtml,
  fileExtensionIcon,
  fillChatMedia,
  formatMediaDuration,
  MAX_VNOTE_BYTES,
  MAX_VNOTE_SEC,
  normalizeAudioMime,
  normalizeVideoMime,
  parseChatMedia,
  prepareChatAudioFile,
  prepareChatDocFile,
  prepareChatImageFile,
  prepareChatVideoNote,
  summarizeChatMediaText,
  type PreparedChatMedia,
  type VideoNoteRecorderSession,
  sendChatAttachment,
  startVideoNoteRecording,
  syncMiniPlayerSlot,
  type ChatMediaItem,
} from "./chatMedia.ts";
import { createChatVoiceController } from "./chatVoiceController.ts";
import { openGifPicker, STOCK_GIF, stockGifFile } from "./gifPicker.ts";
import type { GetContract } from "./gifshare.ts";
import { analyzeImageFile, maskProfanity, NSFW_BLOCK, NSFW_SENSITIVE } from "./moderation.ts";
import { bridgeDisplayName, isBridgeSender, maskedRelay, NET_NAMES, reactionTotal } from "./bridge.ts";
import { freenet } from "./freenet.ts";
import { escapeHtml, safeUrl, shortenKey } from "./html.ts";
import { formatTtlLabel } from "./secretChat.ts";
import { canCall } from "./calls.ts";
import { drLevel } from "./secretRatchet.ts";
import { burnAtOf, checksHtml, deliveryOf, nextTtl, tickBurnCountdowns, type ConversationState } from "./conversationState.ts";
import { type ChatMessage, type Community, type PrivateRoom, type UserIdentity } from "./types.ts";
import { renderIcon, type IconName } from "./icons.ts";
import { LANGS, readerLang, translatableFrom, translateText, translationRetry } from "./translate.ts";
import { draftTranslatedTo, undoDraftTranslate } from "./composeTranslate.ts";

/** Chat messages translated on this device this session, by message id; "" while in progress. */
const chatTranslations = new Map<string, string>();


export interface MessengerActiveState {
  peer: string | null;
  isSecret?: boolean;
  privateRoom: PrivateRoom | null;
  shownMessages: ChatMessage[];
  replyingTo: ChatMessage | null;
  online: boolean;
}

/** The conversation with myself: notes sealed to my own devices. English: shown with `t(NOTES_NAME)`. */
const NOTES_NAME = msg("Notes");

export interface MessengerDeps {
  rootEl: HTMLElement;
  pollNet: PollNet;
  /** How the GIF picker reads GIFShare's public contracts. */
  getContract: GetContract;
  isVisible?: () => boolean;
  getIdentity: () => UserIdentity | null;
  getAllPrivateRooms: () => PrivateRoom[];
  getAllCommunities: () => Community[];
  getFollowingKeys: () => string[];
  getActiveState: () => MessengerActiveState;
  openRoomId: () => string | null;
  getAuthorDisplayName: (pubkey: string) => string;
  getAuthorAvatarUrl: (pubkey: string) => string;

  onSelectPeer: (pubkey: string, isSecret?: boolean) => Promise<void>;
  onSelectPrivateRoom: (room: PrivateRoom) => Promise<void>;
  onSendMessage: (rawText: string, sourceBox?: HTMLElement, onAccepted?: () => void) => Promise<boolean>;
  onEditMessage?: (roomId: string, msgId: string, newText: string) => Promise<void>;
  onPinMessage?: (roomId: string, msgId: string | null) => Promise<void>;
  conversation: ConversationState;
  onSetReply: (msg: ChatMessage | null) => void;
  onReactMessage: (roomId: string, msgId: string, emoji: string, peer?: string) => Promise<void>;
  onDeleteMessage: (roomId: string, msgId: string) => Promise<void>;
  onClearActiveChat: () => Promise<void>;
  onResetSecretSession?: (peerPubkey: string) => Promise<void>;
  onRemovePeer: (peerPubkey: string, secret?: boolean) => void;
  onStartCall?: (peerPubkey: string, media: "audio" | "video") => void;
  isPeerBlocked?: (pubkey: string) => boolean;
  onToggleBlockPeer?: (pubkey: string) => Promise<void>;
  onLeavePrivateRoom: (room: PrivateRoom) => Promise<void>;
  onOpenCreateRoomModal: () => void;
  onOpenCreateChannelModal?: () => void;
  onOpenJoinRoomModal: () => void;
  onOpenInviteRoomModal: () => void;
  onGetInviteLink: (room: PrivateRoom) => Promise<string | null>;
  onOpenUserProfile: (pubkey: string) => void;
  onOpenPostLink: (e: Event, anchor: HTMLAnchorElement) => void;
  onCreatePollLink: (question: string, options: string[], multi: boolean) => Promise<string>;
  onToggleFullscreen: () => void;
  onToggleFullWidth?: () => void;
  onCloseChat: () => void;
  onOpenIdentity?: () => void;
  onOpenEditProfile?: () => void;
  onOpenBlocklists?: () => void;
  onOpenSettings?: () => void;
  isPickingFile?: () => boolean;
  markPickingFile?: (ms?: number) => void;
  clearPickingFile?: (delayMs?: number) => void;
  showToast: (msg: string, type?: "info" | "warning" | "error") => void;
  /** Reader's "mask bad words" setting (default on). */
  maskBadWords?: () => boolean;
  /** Hide an author on this device (isHiddenAuthor path); for a bridge this hides everything it relays. */
  onHideAuthor?: (pubkey: string) => void;
  /** This person's chats wait under Requests (messageRequests.ts). */
  isRequest?: (pubkey: string) => boolean;
  /** English name of the chosen level (STAGES), shown with t(). */
  requestStage?: () => string;
  /** Stores the pass and redraws. */
  onAcceptRequest?: (pubkey: string) => void;
  /** Report a room message (`<author>:<msgId>` on my blocklist). */
  onReportMessage?: (author: string, msgId: string, reason: string) => Promise<void>;
  /** Layer 2 for room content (`<author>:<id>`): hidden author, curator-reported, AI-held; `linked` is the member a bridged line belongs to. */
  isRoomContentHidden?: (room: PrivateRoom, author: string, id: string, linked?: string) => boolean;
}

export function createMessengerChat(deps: MessengerDeps) {
  const { rootEl } = deps;

  let threadQuery = "";
  let drawerOpen = false;
  let mobileShowThread = true;
  let lastRenderedConvKey = "";
  const CHAT_PAGE_SIZE = 80;
  let visibleMsgLimit = CHAT_PAGE_SIZE;

  let hasRenderedBurnTags = false;

  const isVisible = () => (deps.isVisible ? deps.isVisible() : true);


  const roomNameCache = new Map<string, string>();

  function pinnedSet(): Set<string> {
    const me = deps.getIdentity()?.pubkey;
    if (!me) return new Set();
    try {
      const list = JSON.parse(safeStorage.getItem(`radica_pinned_chats_${me}`) || "[]");
      return new Set(Array.isArray(list) ? list : []);
    } catch {
      return new Set();
    }
  }

  function togglePinned(convKey: string): boolean {
    const me = deps.getIdentity()?.pubkey;
    if (!me) return false;
    const set = pinnedSet();
    const next = !set.has(convKey);
    if (next) set.add(convKey);
    else set.delete(convKey);
    safeStorage.setItem(`radica_pinned_chats_${me}`, JSON.stringify([...set]));
    safeStorage.flush();
    void durable.flush();
    return next;
  }

  function verifiedSet(): Set<string> {
    const me = deps.getIdentity()?.pubkey;
    if (!me) return new Set();
    try {
      const list = JSON.parse(safeStorage.getItem(`radica_verified_chats_${me}`) || "[]");
      return new Set(Array.isArray(list) ? list : []);
    } catch {
      return new Set();
    }
  }

  function toggleVerified(targetId: string): boolean {
    const me = deps.getIdentity()?.pubkey;
    if (!me) return false;
    const set = verifiedSet();
    const next = !set.has(targetId);
    if (next) set.add(targetId);
    else set.delete(targetId);
    safeStorage.setItem(`radica_verified_chats_${me}`, JSON.stringify([...set]));
    safeStorage.flush();
    return next;
  }

  function activeConvKey(): string | null {
    const st = deps.getActiveState();
    if (st.privateRoom) return `priv:${st.privateRoom.id}`;
    if (st.peer) return `${st.isSecret ? "secret" : "dm"}:${st.peer}`;
    return null;
  }

  function safetyTarget(): { id: string; material: string; label: string } | null {
    const st = deps.getActiveState();
    if (st.peer) {
      return {
        id: `dm:${st.peer}`,
        material: st.peer,
        label: deps.getAuthorDisplayName(st.peer),
      };
    }
    if (st.privateRoom) {
      const name = roomNameCache.get(st.privateRoom.id) || t("E2EE Group");
      return {
        id: `priv:${st.privateRoom.id}`,
        material: st.privateRoom.river?.owner || `${st.privateRoom.creator}:${st.privateRoom.id}`,
        label: name,
      };
    }
    return null;
  }

  // Mount static DOM shell inside rootEl
  const savedPalette = safeStorage.getItem(PALETTE_KEY) === "signal" ? "signal" : "radici";
  rootEl.setAttribute("data-palette", savedPalette);

  rootEl.innerHTML = messengerShellHtml();
  translateDom(rootEl); // now, while it holds no chat

  // Grab mounted DOM elements
  const workspaceEl = rootEl.querySelector("#rm-workspace") as HTMLElement;
  const nodePillEl = rootEl.querySelector("#rm-node-pill") as HTMLElement;
  const nodeLabelEl = rootEl.querySelector("#rm-node-label") as HTMLElement;
  const inboxSearchEl = rootEl.querySelector("#rm-inbox-search") as HTMLInputElement;
  const inboxSearchClearEl = rootEl.querySelector("#rm-inbox-search-clear") as HTMLButtonElement;
  const filterBarEl = rootEl.querySelector("#rm-filter-bar") as HTMLElement;
  const chipUnreadCountEl = rootEl.querySelector("#rm-chip-unread-count") as HTMLElement;
  const chipRequestsEl = rootEl.querySelector("#rm-chip-requests") as HTMLElement;
  const convListEl = rootEl.querySelector("#rm-conv-list") as HTMLElement;
  // The avatar rail hides search and chips, so neither may keep filtering the list.
  const applySidebarWidth = initSidebarResize(workspaceEl, workspaceEl.querySelector(".rm-resizer") as HTMLElement, () => {
    if (inboxSearchEl.value) {
      inboxSearchEl.value = "";
      inboxSearchEl.dispatchEvent(new Event("input"));
    }
    if (!filterBarEl.querySelector('[data-filter="all"].active')) filterBarEl.querySelector<HTMLElement>('[data-filter="all"]')!.click();
  });

  const headerAvatarSlotEl = rootEl.querySelector("#rm-header-avatar-slot") as HTMLElement;
  const headerTitleEl = rootEl.querySelector("#rm-header-title") as HTMLElement;
  const headerTrustBadgeEl = rootEl.querySelector("#rm-header-trust-badge") as HTMLElement;
  const headerSubtitleEl = rootEl.querySelector("#rm-header-subtitle") as HTMLElement;
  /** A Secret Chat's subtitle: how its session is protected right now, and its timer. */
  const setSecretSubtitle = (peer: string | null | undefined, ttlLabel: string) => {
    const me = deps.getIdentity()?.pubkey;
    const level = me && peer ? drLevel(safeStorage, me, peer) : null;
    const [label, tip] =
      level === "pq"
        ? [t("Post-quantum"), t("Double Ratchet with ML-KEM-768 + X25519: safe unless both are broken")]
        : level === "dr"
          ? ["Double Ratchet", t("Forward secrecy with X25519; post-quantum starts with the first reply")]
          : [t("PFS Ephemeral"), t("No message yet: the next one starts a Double Ratchet session")];
    headerSubtitleEl.textContent = `${label} · ${t("Disappearing: {ttl}", { ttl: ttlLabel })}`;
    headerSubtitleEl.title = tip;
  };
  const peerHandleOrPersona = (pk: string) => {
    const h = freenet.handleOf(pk);
    return h ? `@${h}` : `@${shortenKey(personaName(pk))}`;
  };
  const inviteTopBtn = rootEl.querySelector("#rm-btn-invite-top") as HTMLButtonElement;
  const safetyTopBtn = rootEl.querySelector("#rm-btn-safety-verify") as HTMLButtonElement;
  const resetSecretTopBtn = rootEl.querySelector("#rm-btn-reset-secret") as HTMLButtonElement | null;
  const callBtns = (["audio", "video"] as const).map((media) => {
    const btn = rootEl.querySelector(`#rm-btn-call-${media}`) as HTMLButtonElement;
    btn.addEventListener("click", () => {
      const peer = deps.getActiveState().peer;
      if (peer) deps.onStartCall?.(peer, media);
    });
    return btn;
  });
  const drawerToggleBtn = rootEl.querySelector("#rm-btn-drawer-toggle") as HTMLButtonElement;

  const threadSearchBarEl = rootEl.querySelector("#rm-thread-search-bar") as HTMLElement;
  const threadSearchInputEl = rootEl.querySelector("#rm-thread-search-input") as HTMLInputElement;
  const pinnedBarEl = rootEl.querySelector("#rm-pinned-bar") as HTMLElement;
  const pinnedContentEl = rootEl.querySelector("#rm-pinned-content") as HTMLElement;
  const pinnedTextEl = rootEl.querySelector("#rm-pinned-text") as HTMLElement;
  const pinnedUnpinBtn = rootEl.querySelector("#rm-pinned-unpin-btn") as HTMLButtonElement;
  const requestBarEl = rootEl.querySelector("#rm-request-bar") as HTMLElement;
  const requestTextEl = rootEl.querySelector("#rm-request-text") as HTMLElement;
  const requestAcceptBtn = rootEl.querySelector("#rm-request-accept") as HTMLButtonElement;
  requestAcceptBtn.addEventListener("click", () => {
    const pk = deps.getActiveState().peer;
    if (!pk) return;
    deps.onAcceptRequest?.(pk);
    rootEl.querySelector<HTMLElement>("#rm-header-peer-trigger")?.focus(); // the bar with the focused button is gone
  });
  rootEl.querySelector("#rm-request-hide")!.addEventListener("click", async () => {
    const pk = deps.getActiveState().peer;
    if (!pk) return;
    if (await confirmDialog(t("Hide {name} on this device? Everything they write disappears for you.", { name: deps.getAuthorDisplayName(pk) }), { okLabel: t("Hide author"), danger: true })) deps.onHideAuthor?.(pk);
  });
  const messagesScrollerEl = rootEl.querySelector("#rm-messages-scroller") as HTMLElement;
  const messagesTrackEl = rootEl.querySelector("#rm-messages-track") as HTMLElement;

  let isScrollerTouching = false;
  let isScrollerMomentum = false;
  let scrollerIdleTimer = 0;
  let pendingThreadRender = false;
  const flushPendingThreadRender = () => {
    if (pendingThreadRender && !isScrollerTouching && !isScrollerMomentum) {
      pendingThreadRender = false;
      renderThread(false);
    }
  };
  messagesScrollerEl.addEventListener(
    "touchstart",
    () => {
      isScrollerTouching = true;
    },
    { passive: true }
  );
  const endScrollerTouch = () => {
    isScrollerTouching = false;
    if (!isScrollerMomentum) flushPendingThreadRender();
  };
  messagesScrollerEl.addEventListener("touchend", endScrollerTouch, { passive: true });
  messagesScrollerEl.addEventListener("touchcancel", endScrollerTouch, { passive: true });
  messagesScrollerEl.addEventListener(
    "scroll",
    () => {
      isScrollerMomentum = true;
      clearTimeout(scrollerIdleTimer);
      scrollerIdleTimer = window.setTimeout(() => {
        isScrollerMomentum = false;
        flushPendingThreadRender();
      }, 160);
    },
    { passive: true }
  );

  const clearInboxRowFocus = () => {
    if (document.activeElement instanceof HTMLElement && convListEl.contains(document.activeElement)) {
      document.activeElement.blur();
    }
  };

  const replyBannerEl = rootEl.querySelector("#rm-reply-banner") as HTMLElement;
  const replyBannerTextEl = rootEl.querySelector("#rm-reply-banner-text") as HTMLElement;
  const editBannerEl = rootEl.querySelector("#rm-edit-banner") as HTMLElement;
  const editBannerTextEl = rootEl.querySelector("#rm-edit-banner-text") as HTMLElement;
  const editBannerCancelBtn = rootEl.querySelector("#rm-edit-banner-cancel") as HTMLButtonElement;
  const editMediaEl = rootEl.querySelector("#rm-edit-media") as HTMLElement;
  /** The attachments an edit keeps, under the banner: only the caption is in the box, so show what stays with it, each
   *  with a ✕ that drops it from the edit. */
  let editItems: ChatMediaItem[] = [];
  const showEditMedia = (items: ChatMediaItem[]) => {
    editItems = items;
    editingMediaTokens = items.map((it) => it.raw).join("\n");
    editMediaEl.innerHTML = items
      .map((it, i) => `<div class="rm-edit-media-item">${chatMediaCardsHtml([it])}<button type="button" class="rm-edit-media-remove" data-edit-remove="${i}" title="${t("Remove from the message")}" aria-label="${t("Remove this attachment from the message")}">${renderIcon("x", { size: 12, className: "icon-xs" })}</button></div>`)
      .join("");
    editMediaEl.hidden = !items.length;
    if (items.length) fillChatMedia(editMediaEl, (h) => freenet.getMedia(h));
  };
  editMediaEl.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-edit-remove]");
    if (!btn) return;
    e.stopPropagation();
    showEditMedia(editItems.filter((_, i) => i !== Number(btn.dataset.editRemove)));
    syncComposerButtons();
  });
  const mediaStageEl = rootEl.querySelector("#rm-media-stage") as HTMLElement;
  const mediaStagePreviewEl = rootEl.querySelector("#rm-media-stage-preview") as HTMLElement;
  const mediaStageLabelEl = rootEl.querySelector("#rm-media-stage-label") as HTMLElement;
  const fileImageEl = rootEl.querySelector("#rm-file-image") as HTMLInputElement;
  const fileAudioEl = rootEl.querySelector("#rm-file-audio") as HTMLInputElement;
  const fileVideoEl = rootEl.querySelector("#rm-file-video") as HTMLInputElement;
  const fileDocEl = rootEl.querySelector("#rm-file-doc") as HTMLInputElement;
  const attachMenuEl = rootEl.querySelector("#rm-attach-menu") as HTMLElement;
  const attachBtnEl = rootEl.querySelector("#rm-btn-attach") as HTMLButtonElement;
  const attachTranslateEl = rootEl.querySelector("#rm-attach-translate") as HTMLElement | null;
  const attachTranslateSel = attachTranslateEl?.querySelector<HTMLSelectElement>("select.draft-translate") ?? null;
  const translateChipEl = rootEl.querySelector("#rm-translate-chip") as HTMLElement | null;
  const translateChipTextEl = rootEl.querySelector("#rm-translate-chip-text") as HTMLElement | null;
  const translateUndoBtn = rootEl.querySelector("#rm-translate-undo") as HTMLButtonElement | null;
  const composerOuterEl = rootEl.querySelector("#rm-composer-outer") as HTMLElement;
  const composerFormEl = rootEl.querySelector("#rm-composer-form") as HTMLFormElement;
  const composerInputEl = rootEl.querySelector("#rm-composer-input") as HTMLTextAreaElement;
  const sendBtnEl = rootEl.querySelector("#rm-btn-send") as HTMLButtonElement;
  const vnoteBtnEl = rootEl.querySelector("#rm-btn-vnote") as HTMLButtonElement;
  const pttBtnEl = rootEl.querySelector("#rm-btn-ptt") as HTMLButtonElement;

  const walkieBtnEl = rootEl.querySelector("#rm-btn-walkie") as HTMLButtonElement;
  const walkieBarEl = rootEl.querySelector("#rm-walkie-bar") as HTMLElement;
  const walkieTextEl = rootEl.querySelector("#rm-walkie-text") as HTMLElement;
  const walkieResumeBtn = rootEl.querySelector("#rm-walkie-resume") as HTMLButtonElement;
  const walkieOffBtn = rootEl.querySelector("#rm-walkie-off") as HTMLButtonElement;

  const pttBarEl = rootEl.querySelector("#rm-ptt-bar") as HTMLElement;
  const pttTimerEl = rootEl.querySelector("#rm-ptt-timer") as HTMLElement;
  const pttMeterBars = Array.from(rootEl.querySelectorAll<HTMLElement>("#rm-ptt-meter span"));
  const pttHintEl = rootEl.querySelector("#rm-ptt-hint") as HTMLElement;
  const pttCancelBtn = rootEl.querySelector("#rm-ptt-cancel") as HTMLButtonElement;
  const pttSendBtn = rootEl.querySelector("#rm-ptt-send") as HTMLButtonElement;

  const vnoteRecorderEl = rootEl.querySelector("#rm-vnote-recorder") as HTMLElement;
  const vnotePreviewEl = rootEl.querySelector("#rm-vnote-preview") as HTMLVideoElement;
  const vnoteRecRingEl = rootEl.querySelector("#rm-vnote-rec-ring") as HTMLProgressElement;
  const vnoteRecTimerEl = rootEl.querySelector("#rm-vnote-rec-timer") as HTMLElement;
  const vnoteRecStatusEl = rootEl.querySelector("#rm-vnote-rec-status") as HTMLElement;
  const vnoteRecCancelBtn = rootEl.querySelector("#rm-vnote-rec-cancel") as HTMLButtonElement;
  const vnoteRecFlipBtn = rootEl.querySelector("#rm-vnote-rec-flip") as HTMLButtonElement;
  const vnoteRecFileBtn = rootEl.querySelector("#rm-vnote-rec-file") as HTMLButtonElement;
  const vnoteRecSendBtn = rootEl.querySelector("#rm-vnote-rec-send") as HTMLButtonElement;

  let stagedMedia: PreparedChatMedia | null = null;
  let chatImagePick: object | null = null; // the photo being checked (or a stock GIF being fetched); null once other media is staged or removed
  let uploadingMedia = false;
  let editingMessageId: string | null = null;
  // Media tokens of the message being edited, kept so an edit never drops existing attachments.
  let editingMediaTokens = "";

  let activeVnoteRec: VideoNoteRecorderSession | null = null;
  let vnoteStarting = false;
  let vnoteFacingMode: "user" | "environment" = "user";
  let vnoteFinishing = false;

  const sendPreparedImmediate = async (prep: PreparedChatMedia) => {
    if (composerInputEl.disabled || uploadingMedia || !activeConvKey()) {
      if (prep.previewUrl) {
        try {
          URL.revokeObjectURL(prep.previewUrl);
        } catch {}
      }
      return;
    }
    uploadingMedia = true;
    try {
      const token = await sendChatAttachment(prep, (b) => freenet.putMedia(b));
      await deps.onSendMessage(token, composerInputEl);
    } catch (err: any) {
      deps.showToast(t("Could not send media: {error}", { error: err.message || err }), "error");
    } finally {
      uploadingMedia = false;
      if (prep.previewUrl) {
        try {
          URL.revokeObjectURL(prep.previewUrl);
        } catch {}
      }
    }
  };

  const voiceCtrl = createChatVoiceController({
    store: safeStorage,
    elements: {
      walkieBtn: walkieBtnEl,
      walkieBar: walkieBarEl,
      walkieText: walkieTextEl,
      walkieResumeBtn,
      walkieOffBtn,
      pttBtn: pttBtnEl,
      pttBar: pttBarEl,
      pttTimer: pttTimerEl,
      pttHint: pttHintEl,
      pttSendBtn,
      pttCancelBtn,
      pttMeterBars,
    },
    isVisible,
    hasConversation: () => Boolean(activeConvKey()),
    isComposerDisabled: () => composerInputEl.disabled,
    canStartPtt: () => !activeVnoteRec && !vnoteStarting,
    openRoomId: () => deps.openRoomId() || "",
    getShownMessages: () => deps.getActiveState().shownMessages,
    getDraftText: () => composerInputEl.value,
    focusComposer: () => composerInputEl.focus(),
    getMessagesContainer: () => messagesTrackEl,
    onStagePrepared: (prep) => setStagedMedia(prep),
    onSendPrepared: (prep) => sendPreparedImmediate(prep),
    onFallbackAudioPicker: () => {
      deps.markPickingFile?.(45000);
      fileAudioEl.value = "";
      fileAudioEl.click();
    },
    showToast: (msg, type) => deps.showToast(msg, type),
  });

  function syncComposerButtons() {
    const canVoice = canRecordVoice();
    const canVnote = canCaptureVideoNote();
    const hasDraft = !!composerInputEl.value.trim() || !!stagedMedia || !!editingMessageId;
    const showQuickMedia = !hasDraft && (canVoice || canVnote);
    sendBtnEl.hidden = showQuickMedia;
    pttBtnEl.hidden = !showQuickMedia || !canVoice;
    vnoteBtnEl.hidden = !showQuickMedia || !canVnote;
  }

  function resetVnoteUi() {
    vnoteRecorderEl.hidden = true;
    vnotePreviewEl.srcObject = null;
    vnoteRecTimerEl.textContent = `0:00 / ${formatMediaDuration(MAX_VNOTE_SEC)}`;
    vnoteRecStatusEl.textContent = t("Recording circular video…");
    vnoteRecRingEl.value = 0;
    vnoteRecRingEl.setAttribute("value", "0");
    vnoteRecRingEl.style.setProperty("--value", "0");
  }

  function cancelVnoteRec() {
    const rec = activeVnoteRec;
    activeVnoteRec = null;
    vnoteStarting = false;
    try {
      rec?.cancel();
    } catch {}
    resetVnoteUi();
  }

  function cancelActiveRecording() {
    voiceCtrl.cancelVoiceRec();
    cancelVnoteRec();
  }

  function setStagedMedia(next: PreparedChatMedia | null) {
    if (stagedMedia && stagedMedia.previewUrl && stagedMedia.previewUrl !== next?.previewUrl) {
      try {
        URL.revokeObjectURL(stagedMedia.previewUrl);
      } catch {}
    }
    if (stagedMedia !== next) chatImagePick = null;
    stagedMedia = next;
    if (!next) {
      mediaStageEl.classList.remove("open");
      mediaStagePreviewEl.innerHTML = "";
      mediaStageLabelEl.textContent = "";
      syncComposerButtons();
      return;
    }
    mediaStageLabelEl.textContent = next.label;
    if (next.kind === "img") {
      mediaStagePreviewEl.innerHTML = `<img src="${safeUrl(next.previewUrl)}" alt="${t("Staged photo")}" />`;
    } else if (next.kind === "vnote") {
      mediaStagePreviewEl.innerHTML = next.previewUrl
        ? `<img src="${safeUrl(next.previewUrl)}" alt="${t("Staged video message")}" style="border-radius:50%;object-fit:cover;" />`
        : `<span style="display: grid; place-items: center; width: 100%; height: 100%;">${renderIcon("video", { size: 22 })}</span>`;
    } else if (next.kind === "audio" || next.kind === "voice") {
      mediaStagePreviewEl.innerHTML = `<span style="display: grid; place-items: center; width: 100%; height: 100%;">${renderIcon("music", { size: 24 })}</span>`;
    } else {
      const icon = fileExtensionIcon(next.filename || "");
      mediaStagePreviewEl.innerHTML = `<span style="font-size: 22px; line-height: 1; display: grid; place-items: center; width: 100%; height: 100%;">${icon}</span>`;
    }
    mediaStageEl.classList.add("open");
    syncComposerButtons();
  }

  const drawerEl = rootEl.querySelector("#rm-info-drawer") as HTMLElement;
  const drawerHeaderLabelEl = rootEl.querySelector("#rm-drawer-header-label") as HTMLElement;
  const drawerContentEl = rootEl.querySelector("#rm-drawer-content") as HTMLElement;

  const safetyModalEl = rootEl.querySelector("#rm-safety-modal") as HTMLElement;
  const safetyMeNameEl = rootEl.querySelector("#rm-safety-me-name") as HTMLElement;
  const safetyPeerNameEl = rootEl.querySelector("#rm-safety-peer-name") as HTMLElement;
  const safetyGridEl = rootEl.querySelector("#rm-safety-grid") as HTMLElement;
  const markVerifiedBtnEl = rootEl.querySelector("#rm-btn-mark-verified") as HTMLButtonElement;

  const newChatModalEl = rootEl.querySelector("#rm-new-chat-modal") as HTMLElement;
  const newChatInputEl = rootEl.querySelector("#rm-new-chat-input") as HTMLInputElement;
  const contactPickerListEl = rootEl.querySelector("#rm-contact-picker-list") as HTMLElement;

  const pollModalEl = rootEl.querySelector("#rm-poll-modal") as HTMLElement;
  const pollQuestionEl = rootEl.querySelector("#rm-poll-question") as HTMLInputElement;
  const pollOptionsEl = rootEl.querySelector("#rm-poll-options") as HTMLTextAreaElement;
  const pollMultiEl = rootEl.querySelector("#rm-poll-multi") as HTMLInputElement;
  const pollSubmitBtnEl = rootEl.querySelector("#rm-poll-submit") as HTMLButtonElement;

  // Lift modals to the chatModal parent, outside the Messenger card
  if (rootEl.parentElement) {
    if (safetyModalEl) rootEl.parentElement.appendChild(safetyModalEl);
    if (newChatModalEl) rootEl.parentElement.appendChild(newChatModalEl);
    if (pollModalEl) rootEl.parentElement.appendChild(pollModalEl);
  }
  // the lifted modals are no longer inside rootEl: look their buttons up in them (rootEl.querySelector finds nothing and
  // an optional call on null fails silently, which left their X, Cancel and Open DM buttons dead)
  const inModals = (sel: string) => rootEl.querySelector(sel) ?? safetyModalEl?.querySelector(sel) ?? newChatModalEl?.querySelector(sel) ?? pollModalEl?.querySelector(sel);

  function syncTranslateChip() {
    if (!translateChipEl || !translateChipTextEl) return;
    const to = draftTranslatedTo(composerInputEl);
    if (to) {
      translateChipTextEl.textContent = t("Translated to {lang} ·", { lang: LANGS[to] ?? to });
      translateChipEl.hidden = false;
    } else {
      translateChipEl.hidden = true;
    }
  }

  function fitInput() {
    if (!composerInputEl.value) {
      composerInputEl.style.height = "";
      composerInputEl.style.overflowY = "hidden";
      syncComposerButtons();
      syncTranslateChip();
      return;
    }
    composerInputEl.style.height = "auto";
    const sh = composerInputEl.scrollHeight;
    composerInputEl.style.height = `${Math.min(132, sh)}px`;
    composerInputEl.style.overflowY = sh > 132 ? "auto" : "hidden";
    syncComposerButtons();
    syncTranslateChip();
  }

  const { closeMentionPopup } = createMentions({ deps, rootEl, composerInputEl, fitInput });

  /** A bridge's relay line, masked per the reader's setting; null for anyone else (layer 1). A linked line (TASK-162) has its
   *  member's name; `label` is the name for quotes, pins and previews, where a member's name always says "via". */
  function relayOf(m: { sender: string; text: string; linked?: string }, room: PrivateRoom | null | undefined) {
    const relay = maskedRelay(m, room, (deps.maskBadWords?.() ?? true) ? maskProfanity : null);
    if (!relay) return null;
    const via = t("via {network}", { network: NET_NAMES[relay.net] });
    const name = m.linked ? deps.getAuthorDisplayName(m.linked) : relay.name;
    return { ...relay, name, via, label: m.linked ? `${name} · ${via}` : name };
  }

  const { refreshInbox, flushPendingInboxRefresh, updateStatusBanner, bindEvents: bindInboxEvents, I } = createInbox({ deps, NOTES_NAME, convListEl, chipUnreadCountEl, chipRequestsEl, nodePillEl, nodeLabelEl, inboxSearchEl, inboxSearchClearEl, filterBarEl, isVisible, activeConvKey, pinnedSet, isThreadVisible: () => isThreadVisible(), roomNameCache, relayOf });

  /** Computes real shared rooms & communities with a peer for the Signal First-Contact card & Drawer! */
  function sharedSpacesWithPeer(peerPk: string): string[] {
    const shared: string[] = [];
    for (const r of deps.getAllPrivateRooms()) {
      if (r.members.includes(peerPk)) {
        shared.push(roomNameCache.get(r.id) || t("Room ({id})", { id: r.id.slice(9, 15) }));
      }
    }
    for (const c of deps.getAllCommunities()) {
      if (c.members.includes(peerPk)) {
        const label = `r/${c.slug}`;
        if (!shared.includes(label)) shared.push(label);
      }
    }
    return shared;
  }

  function renderRequestBar() {
    const pk = deps.getActiveState().peer;
    const isBlocked = !!pk && (deps.isPeerBlocked ? deps.isPeerBlocked(pk) : freenet.blockedBy(deps.getIdentity()?.pubkey || "").has(pk));
    requestBarEl.hidden = !pk || isBlocked || !deps.isRequest?.(pk);
    if (!pk || requestBarEl.hidden) return;
    const level = deps.requestStage?.() ?? "";
    requestTextEl.textContent = t("You do not follow {name} and, as far as this node sees, their Linfa has not reached {level} yet. They are not told.", {
      name: deps.getAuthorDisplayName(pk),
      level: t(level),
    });
    requestAcceptBtn.textContent = t("Accept##request");
  }

  /** Plain direct messages only: never Secret Chats, Notes, blocked contacts or rooms. */
  function syncHeaderDot() {
    const st = deps.getActiveState();
    const me = deps.getIdentity()?.pubkey || "";
    const pk = st.peer;
    const isBlocked = !!pk && (deps.isPeerBlocked ? deps.isPeerBlocked(pk) : freenet.blockedBy(me).has(pk));
    headerAvatarSlotEl.querySelector(".rm-online-dot")?.remove();
    if (pk && !st.isSecret && pk !== me && !isBlocked && freenet.isPeerOnline(pk)) headerAvatarSlotEl.insertAdjacentHTML("beforeend", onlineDotHtml());
  }

  const presenceBtnEl = rootEl.querySelector("#rm-btn-presence") as HTMLButtonElement;
  const syncPresenceSwitch = () => presenceBtnEl.setAttribute("aria-checked", String(freenet.presenceOn()));

  function refreshPresence() {
    syncPresenceSwitch();
    syncHeaderDot();
    void refreshInbox(true);
  }

  function renderHeader() {
    headerTrustBadgeEl.removeAttribute("title");
    const st = deps.getActiveState();
    headerSubtitleEl.title = ""; // only some conversations set one: never keep the previous one's
    const verified = verifiedSet();
    const me = deps.getIdentity()?.pubkey || "";
    const openId = deps.openRoomId();
    const ttlBtn = rootEl.querySelector("#rm-btn-ttl-selector") as HTMLElement | null;

    if (st.peer) {
      composerOuterEl.style.display = "";
      const pk = st.peer;
      const name = deps.getAuthorDisplayName(pk);
      const avatar = deps.getAuthorAvatarUrl(pk);
      const fallback = generateDefaultAvatar(pk);
      const isVerified = verified.has(`dm:${pk}`);

      headerAvatarSlotEl.innerHTML = `<img class="rm-header-avatar" ${st.isSecret ? 'style="border: 2px solid #10b981;"' : ""} src="${safeUrl(avatar) || fallback}" alt="${escapeHtml(name)}" onerror="this.onerror=null;this.src='${fallback}'" />`;
      const isBlocked = deps.isPeerBlocked ? deps.isPeerBlocked(pk) : freenet.blockedBy(me).has(pk);
      if (isBlocked) {
        headerTitleEl.textContent = name;
        headerTrustBadgeEl.style.display = "inline-flex";
        headerTrustBadgeEl.className = "rm-trust-pill";
        headerTrustBadgeEl.style.background = "var(--rm-danger-soft)";
        headerTrustBadgeEl.style.color = "var(--rm-danger)";
        headerTrustBadgeEl.innerHTML = `${renderIcon("ban", { size: 11 })} <span>${t("Blocked")}</span>`;
        headerSubtitleEl.textContent = t("Blocked contact · Feed & direct messages disabled");
        composerInputEl.placeholder = t("Contact is blocked");
        composerInputEl.disabled = true;
        sendBtnEl.disabled = true;
        attachBtnEl.disabled = true;
        if (ttlBtn) ttlBtn.style.display = "none";
      } else {
        headerTrustBadgeEl.style.background = "";
        headerTrustBadgeEl.style.color = "";
        attachBtnEl.disabled = false;
        if (st.isSecret) {
          const curTtl = openId ? freenet.getSecretChatTTL(openId) : 0;
          const ttlLabel = formatTtlLabel(curTtl);
          headerTitleEl.textContent = name;
          headerTrustBadgeEl.style.display = "inline-flex";
          headerTrustBadgeEl.className = "rm-trust-pill secret";
          headerTrustBadgeEl.innerHTML = `${renderIcon("lock", { size: 11 })} <span>${t("Secret Chat · Device Only")}</span>`;
          setSecretSubtitle(st.peer, ttlLabel);
          composerInputEl.placeholder = t("Secret message…");
          if (ttlBtn) {
            ttlBtn.style.display = "inline-flex";
            ttlBtn.innerHTML = `${renderIcon("clock", { size: 12 })} <span>${escapeHtml(ttlLabel)}</span>`;
          }
        } else {
          headerTitleEl.textContent = name;
          headerTrustBadgeEl.style.display = "inline-flex";
          headerTrustBadgeEl.className = "rm-trust-pill";
          headerTrustBadgeEl.innerHTML = isVerified ? `${renderIcon("shield", { size: 11 })} <span>${t("E2EE · Verified")}</span>` : `${renderIcon("lock", { size: 11 })} <span>${t("E2EE Private")}</span>`;
          headerSubtitleEl.textContent = `${st.online ? t("Node online") : t("Local")} · ${peerHandleOrPersona(pk)} · X25519 + AES-256-GCM`;
          headerSubtitleEl.title = t("End-to-end encrypted with X25519 + AES-256-GCM on both identity keys: no forward secrecy (a stolen key opens past messages). Use a Secret Chat for the Double Ratchet.");
          composerInputEl.placeholder = t("Message…");
          if (ttlBtn) ttlBtn.style.display = "none";
        }
        composerInputEl.disabled = false;
        sendBtnEl.disabled = false;
      }
      inviteTopBtn.style.display = "none";
      safetyTopBtn.style.display = "inline-flex";
      if (resetSecretTopBtn) resetSecretTopBtn.style.display = st.isSecret && !isBlocked && pk !== me ? "inline-flex" : "none";
      if (pk === me && !st.isSecret) {
        // my Notes: no one else, nothing to verify
        headerAvatarSlotEl.innerHTML = `<div class="rm-header-monogram rm-room-monogram priv">${renderIcon("bookmark", { size: 20 })}</div>`;
        headerTitleEl.textContent = t(NOTES_NAME);
        headerTrustBadgeEl.style.display = "inline-flex";
        headerTrustBadgeEl.className = "rm-trust-pill";
        headerTrustBadgeEl.innerHTML = `${renderIcon("lock", { size: 11 })} <span>${t("Only you")}</span>`;
        headerSubtitleEl.textContent = t("Encrypted to your own devices · synced between them");
        headerSubtitleEl.title = t("Sealed with your own key (and your other devices' keys): no one else can read them.");
        composerInputEl.placeholder = t("Write a note…");
        safetyTopBtn.style.display = "none";
      }
      syncHeaderDot();
    } else if (st.privateRoom) {
      if (ttlBtn) ttlBtn.style.display = "none";
      const r = st.privateRoom;
      const name = roomNameCache.get(r.id) || t("Room ({id})", { id: r.id.slice(9, 15) });
      const memberCount = r.members.length;
      const isVerified = verified.has(`priv:${r.id}`);
      const isChannel = !!r.is_channel;
      const isOwnerOrMod = r.creator === me || (r.moderators ?? []).includes(me);

      if (r.avatar_url) {
        headerAvatarSlotEl.innerHTML = `<img class="rm-header-avatar" src="${safeUrl(r.avatar_url)}" alt="${escapeHtml(name)}" onerror="this.onerror=null;this.replaceWith((function(){const d=document.createElement('div');d.className='rm-header-monogram rm-room-monogram ${isChannel ? "chan" : "priv"}';if(isChannel){d.innerHTML = renderIcon('megaphone', { size: 22 });}else{d.textContent=makeMonogram(name);}return d;})());" />`;
      } else {
        headerAvatarSlotEl.innerHTML = `<div class="rm-header-monogram rm-room-monogram ${isChannel ? "chan" : "priv"}">${isChannel ? renderIcon("megaphone", { size: 22 }) : escapeHtml(makeMonogram(name))}</div>`;
      }
      headerTitleEl.textContent = name;
      headerTrustBadgeEl.style.display = "inline-flex";
      headerTrustBadgeEl.className = `rm-trust-pill ${isChannel ? "channel" : isRoomBridged(r) ? "public" : ""}`;
      headerTrustBadgeEl.innerHTML = isChannel
        ? (isOwnerOrMod ? `${renderIcon("megaphone", { size: 11 })} <span>${t("Broadcast Channel · Admin")}</span>` : `${renderIcon("megaphone", { size: 11 })} <span>${t("Broadcast Channel · Read-only")}</span>`)
        : isRoomBridged(r)
          ? `🌉 <span>${t("Bridged")}</span>`
          : (isVerified ? `${renderIcon("shield", { size: 11 })} <span>${t("E2EE Group · Verified")}</span>` : `${renderIcon("lock", { size: 11 })} <span>${t("E2EE Group")}</span>`);
      headerTrustBadgeEl.style.background = "";
      headerTrustBadgeEl.style.color = "";
      if (isRoomBridged(r)) headerTrustBadgeEl.title = `${t(BRIDGE_NOTICE)} ${t("Older Radica apps may not show this badge.")}`;

      const allRooms = deps.getAllPrivateRooms();
      const linkedRoom = r.linked_room_id ? allRooms.find((lr) => lr.id === r.linked_room_id) : undefined;
      const linkedName = linkedRoom ? (roomNameCache.get(linkedRoom.id) || (isChannel ? t("Comments") : t("Channel"))) : undefined;

      const linkedBtnHtml = linkedRoom
        ? ` · <button type="button" class="rm-header-link-pill" data-jump-room="${escapeHtml(linkedRoom.id)}" title="${isChannel ? t("Open discussion room") : t("Open broadcast channel")}">${isChannel ? renderIcon("messageCircle", { size: 11 }) + " " + t("Comments") : renderIcon("megaphone", { size: 11 }) + " " + t("Channel")}: ${escapeHtml(linkedName || "")}</button>`
        : "";

      const gardenerTagHtml = isRoomGardenerActive(r)
        ? ` · <span title="${t("Moderated by 🌱 The Gardener (owner's AI helper)")}">${t("🌱 AI Mod")}</span>`
        : "";
      const bridgeTagHtml = isRoomBridged(r)
        ? ` · <span title="${escapeHtml(t(BRIDGE_NOTICE))} ${t("Older Radica apps may not show this badge.")}">🌉 ${t("Bridged")}</span>`
        : "";

      headerSubtitleEl.innerHTML = isChannel
        ? `${tn(memberCount, "{n} subscribers", "{n} subscribers")} · ${t("Broadcast Channel")}${linkedBtnHtml}`
        : `${tn(memberCount, "{n} members", "{n} members")}${bridgeTagHtml} · ${r.river ? t("River archive · read-only") : "AES-256-GCM + X25519"}${gardenerTagHtml}${linkedBtnHtml}`;

      if (r.river || (isChannel && !isOwnerOrMod)) {
        composerOuterEl.style.display = "none";
        composerInputEl.placeholder = r.river ? t("This River room is a read-only archive…") : t("This broadcast channel is read-only for subscribers…");
        composerInputEl.disabled = true;
        sendBtnEl.disabled = true;
        attachBtnEl.disabled = true;
        attachMenuEl.classList.remove("open");
        replyBannerEl.classList.remove("open");
      } else {
        composerOuterEl.style.display = "";
        composerInputEl.placeholder = isChannel ? t("Broadcast…") : t("Message…");
        composerInputEl.disabled = false;
        sendBtnEl.disabled = false;
        attachBtnEl.disabled = false;
      }
      inviteTopBtn.style.display = r.river ? "none" : "inline-flex";
      safetyTopBtn.style.display = "inline-flex";
      if (resetSecretTopBtn) resetSecretTopBtn.style.display = "none";
    } else {
      composerOuterEl.style.display = "";
      headerAvatarSlotEl.innerHTML = "";
      headerTitleEl.textContent = t("Messages on Freenet");
      headerTrustBadgeEl.style.display = "none";
      headerSubtitleEl.textContent = t("Select a contact, E2EE group, or channel");
      composerInputEl.placeholder = t("Select a conversation first…");
      composerInputEl.disabled = true;
      sendBtnEl.disabled = true;
      inviteTopBtn.style.display = "none";
      safetyTopBtn.style.display = "none";
      if (resetSecretTopBtn) resetSecretTopBtn.style.display = "none";
    }
    const hasActiveConv = !!(st.peer || st.privateRoom);
    const canSendMedia = hasActiveConv && !composerInputEl.disabled;
    if (!hasActiveConv) {
      attachBtnEl.disabled = true;
    }
    // calls: a plain DM with someone else, not blocked, in an app that has them
    const callable = canSendMedia && !!st.peer && !st.isSecret && st.peer !== me && canCall();
    for (const b of callBtns) b.style.display = callable ? "inline-flex" : "none";
    pttBtnEl.disabled = !canSendMedia || !canRecordVoice();
    vnoteBtnEl.disabled = !canSendMedia || !canCaptureVideoNote();
    walkieBtnEl.disabled = !hasActiveConv;
    pttBtnEl.title = t("Hold for Push-to-Talk (or tap to record voice note)");
    vnoteBtnEl.title = canUseLiveMediaCapture()
      ? t("Record circular video message (up to 60s)")
      : t("Record camera video message (up to 60s)");
    syncComposerButtons();
    syncTranslateChip();
    voiceCtrl.syncWalkieUi();
    applySidebarWidth();
  }

  function renderReplyBanner() {
    const identity = deps.getIdentity();
    const reply = deps.getActiveState().replyingTo;
    const openId = deps.openRoomId();
    const st = deps.getActiveState();
    const me = identity?.pubkey || "";
    const isChannel = !!st.privateRoom?.is_channel;
    const isOwnerOrMod = st.privateRoom?.creator === me || (st.privateRoom?.moderators ?? []).includes(me);

    if (!reply || !openId || reply.room_id !== openId || (isChannel && !isOwnerOrMod)) {
      replyBannerEl.classList.remove("open");
      return;
    }
    const rRelay = relayOf(reply, st.privateRoom);
    const who = reply.sender === identity?.pubkey ? t("yourself") : rRelay ? rRelay.label : deps.getAuthorDisplayName(reply.sender);
    const excerpt = summarizeChatMediaText(shownMarker(rRelay ? rRelay.text : reply.text), (t) => plainMentions(t, deps.getAuthorDisplayName)).slice(0, 90);
    replyBannerTextEl.innerHTML = t("Replying to <b>{name}</b>: {text}", { name: escapeHtml(who), text: escapeHtml(excerpt) });
    replyBannerEl.classList.add("open");
  }

  // "N unread messages" pill: the read mark from before this open, frozen for the open. seenUnreadSince keeps the
  // value each room last rendered with, so a reopen with nothing new (same value) shows no pill.
  let sepSince: number | undefined;
  const seenUnreadSince = new Map<string, number | undefined>();
  // set by an inbox-row tap while the thread pane is hidden: re-opening the same chat is a new open for the pill
  let reopenPending = false;
  /** False on phones while the inbox covers the thread pane (desktop shows both); a pending row tap counts as shown. */
  const isThreadVisible = () => reopenPending || getComputedStyle(workspaceEl.querySelector(".rm-stage")!).display !== "none";

  /** Translate a message of the open thread on this device and show it under the original. */
  async function translateMessage(id: string, from: string): Promise<void> {
    const msg = deps.getActiveState().shownMessages.find((m) => m.id === id);
    if (!msg || chatTranslations.has(id)) return;
    const to = readerLang();
    chatTranslations.set(id, ""); // "" = in progress
    renderThread();
    try {
      chatTranslations.set(id, await translateText(parseChatMedia(msg.text).caption || msg.text, from, to));
    } catch (err: any) {
      chatTranslations.delete(id);
      showRetryToast(t("Could not translate: {error}", { error: err?.message || String(err) }), translationRetry(from, to), () => void translateMessage(id, from));
    }
    renderThread();
  }

  function renderThread(scrollToBottom = false) {
    if (!isVisible()) return;
    const identity = deps.getIdentity();
    if (!identity) return;
    const me = identity.pubkey;
    const st = deps.getActiveState();
    const curKey = activeConvKey() || "";
    const switchedConv = curKey !== lastRenderedConvKey;
    if (shouldDeferBackgroundRender({ isTouching: isScrollerTouching, isMomentum: isScrollerMomentum, forceImmediate: scrollToBottom || switchedConv || reopenPending })) {
      pendingThreadRender = true;
      return;
    }
    pendingThreadRender = false;
    hasRenderedBurnTags = false;
    const newOpen = switchedConv || reopenPending;
    // a render behind the inbox (phones, thread pane hidden) is not seen: it must not use up the pill
    const shown = reopenPending || workspaceEl.classList.contains("mobile-thread-open");
    reopenPending = false;
    if (switchedConv) {
      visibleMsgLimit = CHAT_PAGE_SIZE;
      setStagedMedia(null);
      cancelActiveRecording();
      const nextOpenId = deps.openRoomId() || "";
      voiceCtrl.resetRoomWalkie(nextOpenId, st.shownMessages);
      editingMessageId = null;
      editingMediaTokens = "";
      if (editBannerEl) editBannerEl.style.display = "none";
      showEditMedia([]);
    }
    lastRenderedConvKey = curKey;

    const wasNearBottom =
      messagesScrollerEl.scrollHeight - messagesScrollerEl.scrollTop - messagesScrollerEl.clientHeight < 90;
    const prevScrollTop = messagesScrollerEl.scrollTop;

    renderHeader();
    renderReplyBanner();
    renderRequestBar();

    const openId = deps.openRoomId();
    if (!openId) {
      messagesTrackEl.innerHTML = `
        <div class="rm-first-contact-card">
          <h3>${t("Welcome to Messages")}</h3>
          <div class="rm-first-contact-mutual">
            ${t("Choose a conversation from the left sidebar or start a new end-to-end encrypted direct message.")}
          </div>
          <button type="button" class="rm-icebreaker-btn" id="rm-empty-start-btn">${renderIcon("edit", { size: 14, className: "icon-xs" })} ${t("New Conversation")}</button>
        </div>
      `;
      messagesTrackEl.querySelector("#rm-empty-start-btn")?.addEventListener("click", () => openNewChatModal());
      return;
    }

    // River rooms are retired: the owner migrates, everyone else follows the new room (or keeps the read-only archive)
    const riverRetireBannerHtml = (room: PrivateRoom): string => {
      const to = freenet.riverMigratedTo(room);
      const target = to ? deps.getAllPrivateRooms().find((r) => r.id === to) : undefined;
      const btn = "margin-left:auto;padding:3px 8px;border-radius:6px;border:1px solid currentColor;background:transparent;color:inherit;cursor:pointer;font-weight:600;";
      const text = to
        ? t("This River room moved to a native Radica room. What is here stays as a read-only archive on this device.")
        : freenet.isRiverOwner(identity, room)
          ? t("River rooms are retired: this is a read-only archive. Migrate it to a native Radica room: its members get the new invite.")
          : t("River rooms are retired: this is a read-only archive. Its owner can migrate it to a native Radica room.");
      const action = target
        ? `<button type="button" style="${btn}" data-open-migrated="${escapeHtml(target.id)}">${t("Open new room")}</button>`
        : !to && freenet.isRiverOwner(identity, room)
          ? `<button type="button" style="${btn}" data-migrate-river="${escapeHtml(room.id)}">${t("Migrate")}</button>`
          : "";
      return `<div class="rm-e2ee-banner"><span style="display:inline-flex;align-items:center;gap:5px;">${renderIcon("repeat", { size: 13, className: "icon-xs" })} <span>${text}</span></span>${action}</div>`;
    };

    // Security / Public Context Banner at top of stream
    const curTtl = openId ? freenet.getSecretChatTTL(openId) : 0;
    const ttlLabel = formatTtlLabel(curTtl);
    const isPeerBlocked = !!(st.peer && (deps.isPeerBlocked ? deps.isPeerBlocked(st.peer) : freenet.blockedBy(me).has(st.peer)));
    const elsewhereCount = st.isSecret ? st.shownMessages.filter((m) => m.text === OTHER_DEVICE).length : 0;
    const unreadableCount = st.isSecret ? st.shownMessages.filter((m) => m.text === UNREADABLE).length : 0;
    const bannerHtml = isPeerBlocked
      ? `<div class="rm-e2ee-banner" style="background:var(--rm-danger-soft);border-color:var(--rm-danger);color:var(--rm-danger);">
          <span style="display:inline-flex;align-items:center;gap:5px;">${renderIcon("ban", { size: 13, className: "icon-xs" })} <span>${t("<b>{name}</b> is blocked. Feed posts, comments and direct messages are disabled.", { name: escapeHtml(deps.getAuthorDisplayName(st.peer!)) })}</span></span>
          <button type="button" style="margin-left:auto;padding:3px 8px;border-radius:6px;border:1px solid var(--rm-danger);background:transparent;color:var(--rm-danger);cursor:pointer;font-weight:600;" data-block-peer="${escapeHtml(st.peer!)}">${t("Unblock")}</button>
        </div>`
      : st.isSecret
      ? `<div class="rm-secret-banner">
          <div class="rm-secret-banner-icon">${renderIcon("lock", { size: 22 })}</div>
          <div class="rm-secret-banner-content">
            <div class="rm-secret-banner-title">${t("Secret Chat (Chat Segreta)")}</div>
            <div class="rm-secret-banner-desc">
              ${t("Protected by ephemeral ratchet keys (Forward Secrecy). Each device opens its own sealed copy; messages exist only on the devices that received them and can auto-destruct.")}
            </div>
            <div style="font-size: 0.74rem; color: #10b981; font-weight: 600; margin-top: 2px;">
              <span style="display:inline-flex;align-items:center;gap:4px;">${renderIcon("clock", { size: 12 })} ${t("Disappearing timer:")}</span> <span id="rm-secret-banner-ttl">${ttlLabel}</span>
            </div>
            ${elsewhereCount ? `<div class="rm-secret-banner-desc" style="margin-top: 4px; font-weight: 600;">${renderIcon("key", { size: 12, className: "icon-xs" })} ${tn(elsewhereCount, "{n} message here was sealed for another of your devices (this chat was used there): it opens only on that device. New messages reach this device too.", "{n} messages here were sealed for another of your devices (this chat was used there): they open only on that device. New messages reach this device too.")}</div>` : ""}
            ${unreadableCount && st.peer ? `<div class="rm-secret-banner-desc" style="margin-top: 6px; padding-top: 6px; border-top: 1px solid rgba(16, 185, 129, 0.22); display: flex; flex-wrap: wrap; align-items: center; gap: 8px;">
              <span style="flex: 1 1 200px; min-width: 0;">${renderIcon("alertTriangle", { size: 12, className: "icon-xs" })} ${tn(unreadableCount, "{n} message here could not be decrypted.", "{n} messages here could not be decrypted.")} ${t("Past unreadable messages cannot be recovered; pressing Reset session (or sending a reply) starts a fresh post-quantum session for new messages.")}</span>
              <button type="button" class="rm-link-btn" data-reset-secret-session="${escapeHtml(st.peer)}" aria-label="${t("Reset Secret Chat session")}">${t("Reset session")}</button>
            </div>` : ""}
          </div>
        </div>`
      : st.privateRoom?.river
      ? riverRetireBannerHtml(st.privateRoom)
      : `<div class="rm-e2ee-banner">
            <span style="display:inline-flex;align-items:center;gap:5px;">${renderIcon("lock", { size: 13, className: "icon-xs" })} <span>${
              isRoomGardenerActive(st.privateRoom)
                ? t("End-to-end encrypted group · 🌱 Moderated by The Gardener (AI moderation helper scans messages for spam/abuse).")
                : t("Messages in this conversation are end-to-end encrypted on your Freenet node.")
            }${
              isRoomBridged(st.privateRoom)
                ? ` · ${t("🌉 <b>Bridged</b>: the bridge reads messages in clear and copies them to a Matrix room or a Telegram group. Older Radica apps may not show this.")}`
                : ""
            }</span></span>
            <button type="button" id="rm-inline-verify-btn">${t("Verify safety number")}</button>
          </div>`;

    const since = deps.conversation.unreadSince(openId);
    if (newOpen) sepSince = since !== undefined && seenUnreadSince.get(openId) !== since ? since : undefined;
    if (shown) seenUnreadSince.set(openId, since);

    const allMsgs = st.shownMessages;
    const q = threadQuery.trim().toLowerCase();
    const msgs = q
      ? allMsgs.filter((m) => plainMentions(m.text, deps.getAuthorDisplayName).toLowerCase().includes(q))
      : allMsgs;

    if (msgs.length === 0) {
      pinnedBarEl.style.display = "none";
      let cardHtml = "";
      if (q) {
        cardHtml = `
          <div class="rm-first-contact-card">
            <h3>${t("No results")}</h3>
            <div class="rm-first-contact-mutual">${t('No messages contain "{query}".', { query: escapeHtml(threadQuery) })}</div>
          </div>
        `;
      } else if (st.peer === me && !st.isSecret) {
        cardHtml = `
          <div class="rm-first-contact-card">
            <div class="rm-room-monogram priv" style="width:68px;height:68px;">${renderIcon("bookmark", { size: 28 })}</div>
            <h3>${t(NOTES_NAME)}</h3>
            <div class="rm-first-contact-mutual">
              ${t("Keep links, photos, files and reminders here. They are encrypted to your own devices, appear on each of them, and no one else can read them. <b>Wipe all notes</b> (in this chat's info) removes them everywhere at once.")}
            </div>
          </div>
        `;
      } else if (st.peer) {
        const pk = st.peer;
        const name = deps.getAuthorDisplayName(pk);
        const avatar = deps.getAuthorAvatarUrl(pk);
        const fallback = generateDefaultAvatar(pk);
        const shared = sharedSpacesWithPeer(pk);
        if (isPeerBlocked) {
          cardHtml = `
            <div class="rm-first-contact-card">
              <img src="${safeUrl(avatar) || fallback}" alt="${escapeHtml(name)}" onerror="this.onerror=null;this.src='${fallback}'" />
              <h3>${escapeHtml(name)}</h3>
              <span class="rm-first-contact-key">${escapeHtml(peerHandleOrPersona(pk))}</span>
              <div class="rm-first-contact-mutual" style="color:var(--rm-danger);">
                ${t("This contact is currently blocked. Feed posts, comments and direct messages are disabled.")}
              </div>
              <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px;">
                <button type="button" class="rm-icebreaker-btn" style="margin-top:0;" data-block-peer="${escapeHtml(pk)}">${t("Unblock {name}", { name: escapeHtml(name) })}</button>
              </div>
            </div>
          `;
        } else {
          cardHtml = `
            <div class="rm-first-contact-card">
              <img src="${safeUrl(avatar) || fallback}" alt="${escapeHtml(name)}" onerror="this.onerror=null;this.src='${fallback}'" />
              <h3>${escapeHtml(name)}</h3>
              <span class="rm-first-contact-key">${escapeHtml(peerHandleOrPersona(pk))}</span>
              <div class="rm-first-contact-mutual">
                ${shared.length
                  ? t("In common on Freenet: <b>{list}</b>", { list: escapeHtml(shared.join(", ")) })
                  : t("Direct E2EE session ready · Zero central servers")}
              </div>
              <div style="display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; margin-top: 4px;">
                <button type="button" class="rm-link-btn" data-open-profile="${escapeHtml(pk)}">${t("View Profile")}</button>
                <button type="button" class="rm-icebreaker-btn" style="margin-top:0;" data-prefill-hello="${escapeHtml(name)}">${renderIcon("messageCircle", { size: 14, className: "icon-xs" })} ${t("Say hello to {name}", { name: escapeHtml(name) })}</button>
              </div>
            </div>
          `;
        }
      } else if (st.privateRoom) {
        const name = roomNameCache.get(st.privateRoom.id) || t("Private Room");
        const roomAvatarHtml = st.privateRoom.avatar_url
          ? `<img src="${safeUrl(st.privateRoom.avatar_url)}" alt="${escapeHtml(name)}" style="width:68px;height:68px;border-radius:50%;object-fit:cover;border:1px solid var(--rm-border-subtle);display:block;margin:0 auto 10px;" />`
          : `<div class="rm-room-monogram priv" style="width:68px;height:68px;font-size:1.4rem;">${escapeHtml(makeMonogram(name))}</div>`;
        cardHtml = `
          <div class="rm-first-contact-card">
            ${roomAvatarHtml}
            <h3>${escapeHtml(name)}</h3>
            <div class="rm-first-contact-mutual">
              ${t("End-to-end encrypted group room. Only authorized members hold the key to read messages.")}
            </div>
            <button type="button" class="rm-icebreaker-btn" id="rm-empty-invite-btn">${renderIcon("userPlus", { size: 14, className: "icon-xs" })} ${t("Invite Members")}</button>
          </div>
        `;
      }
      messagesTrackEl.innerHTML = bannerHtml + cardHtml;
      return;
    }

    // Group & render real messages in Signal style
    const isGroup = !st.peer;
    const isChannel = !!st.privateRoom?.is_channel;
    const roomCreator = st.privateRoom?.creator ?? "";
    const roomMods = st.privateRoom?.moderators ?? [];
    const isRoomCreator = roomCreator === me;
    const iAmRoomMod = roomMods.includes(me);
    const isOwnerOrMod = isRoomCreator || iAmRoomMod;
    const isChannelReadOnly = isChannel && !isOwnerOrMod;
    const canPin = st.peer ? true : (st.privateRoom ? (isRoomCreator || iAmRoomMod) : false);

    const msgById = new Map<string, ChatMessage>();
    for (const x of allMsgs) msgById.set(x.id, x);
    const dateLabels = msgs.map((m) => formatDateSeparator(m.timestamp));

    const pinnedMsgId = openId ? freenet.getRoomPinnedMessageId(openId) : null;
    if (pinnedMsgId) {
      const pMsg = msgById.get(pinnedMsgId) || allMsgs.find((m) => m.id === pinnedMsgId);
      if (pMsg) {
        pinnedBarEl.style.display = "flex";
        const pRelay = relayOf(pMsg, st.privateRoom);
        const authorName = pMsg.sender === me ? t("You") : pRelay ? pRelay.label : bridgeDisplayName(st.privateRoom, pMsg.sender, deps.getAuthorDisplayName(pMsg.sender));
        const excerpt = summarizeChatMediaText(shownMarker(pRelay ? pRelay.text : pMsg.text), (t) => plainMentions(t, deps.getAuthorDisplayName)).slice(0, 100);
        pinnedTextEl.innerHTML = `<b>${escapeHtml(authorName)}:</b> ${escapeHtml(excerpt)}`;
        pinnedContentEl.setAttribute("data-jump-pinned-id", pinnedMsgId);
        // Only the creator or a moderator may unpin a group pin.
        if (pinnedUnpinBtn) pinnedUnpinBtn.style.display = canPin ? "" : "none";
      } else {
        pinnedBarEl.style.display = "none";
      }
    } else {
      pinnedBarEl.style.display = "none";
    }

    let lastDateStr = "";
    let hasEmbeddedCards = false;
    const rowItems: { key: string; html: string }[] = [{ key: `banner:${curKey}`, html: bannerHtml }];

    const startIndex = !q && msgs.length > visibleMsgLimit ? msgs.length - visibleMsgLimit : 0;
    if (startIndex > 0) {
      rowItems.push({
        key: `load-older:${startIndex}`,
        html: `<div class="rm-load-older-wrap" style="text-align:center;padding:10px 0;"><button type="button" class="rm-link-btn" id="rm-btn-load-older" style="font-size:0.78rem;margin:0 auto;">${t("Load earlier messages ({n} older)", { n: startIndex })}</button></div>`,
      });
    }

    const unreadSep = q ? null : unreadSeparatorAt(msgs.slice(startIndex), me, sepSince);
    for (let i = startIndex; i < msgs.length; i++) {
      const m = msgs[i];
      const prev = msgs[i - 1];
      const next = msgs[i + 1];

      const dateLabel = dateLabels[i];
      if (dateLabel !== lastDateStr) {
        rowItems.push({ key: `sep:${dateLabel}:${i}`, html: `<div class="rm-date-sep">${escapeHtml(dateLabel)}</div>` });
        lastDateStr = dateLabel;
      }
      if (unreadSep && i === startIndex + unreadSep.index) {
        rowItems.push({
          key: `unread-sep:${openId}`,
          html: `<div class="rm-unread-sep" role="separator">${tn(unreadSep.count, "{n} unread message", "{n} unread messages")}</div>`,
        });
      }

      // System join event (River style)
      if (m.system_event === "join") {
        const members = m.join_members && m.join_members.length > 0 ? m.join_members : [m.sender];
        const joinText = formatJoinNotice(members, me, (pk) => escapeHtml(bridgeDisplayName(st.privateRoom, pk, deps.getAuthorDisplayName(pk))));
        rowItems.push({
          key: `join:${m.id}`,
          html: `<div class="rm-system-event-row" data-msg-id="${escapeHtml(m.id)}">
            <span class="rm-system-icon">→]</span>
            <span class="rm-system-text">${joinText}</span>
            <span class="rm-system-time">· ${escapeHtml(formatClock(m.timestamp))}</span>
          </div>`,
        });
        continue;
      }

      const isMine = m.sender === me;
      // bridged lines carry another person each: never grouped
      const fromBridge = isBridgeSender(st.privateRoom, m.sender);
      const relay = fromBridge ? relayOf(m, st.privateRoom) : null;
      const author = (relay && m.linked) || m.sender; // whose name, picture and profile the line shows
      const groupedPrev =
        !fromBridge &&
        !!prev &&
        dateLabels[i - 1] === dateLabel &&
        prev.sender === m.sender &&
        m.timestamp - prev.timestamp < 5 * 60 * 1000;
      const groupedNext =
        !fromBridge &&
        !!next &&
        dateLabels[i + 1] === dateLabel &&
        next.sender === m.sender &&
        next.timestamp - m.timestamp < 5 * 60 * 1000;

      const senderName = isMine
        ? t("You")
        : m.sender === "system"
          ? "Radica Genesis"
          : relay
            ? relay.name
            : bridgeDisplayName(st.privateRoom, m.sender, deps.getAuthorDisplayName(m.sender));
      const shownText = shownMarker(relay ? relay.text : m.text);

      // Sender label inside first bubble of a run in group/community rooms
      let roleBadge = "";
      if (isGroup && !isMine) {
        if (m.sender === roomCreator) roleBadge = `<span class="rm-role-tag">${renderIcon("crown", { size: 10, className: "icon-xs" })} ${t("Founder")}</span>`;
        else if (roomMods.includes(m.sender)) roleBadge = `<span class="rm-role-tag">${renderIcon("shield", { size: 10, className: "icon-xs" })} ${t("Mod")}</span>`;
      }
      const canOpenSender = !isMine && m.sender !== "system" && (!fromBridge || author !== m.sender);
      const senderHtml =
        isGroup && !isMine && !groupedPrev
          ? `<div class="rm-sender-label" ${canOpenSender ? `data-open-profile="${escapeHtml(author)}"` : ""} style="color: ${senderColor(author)};">
              <span>${escapeHtml(senderName)}</span>${relay ? `<span class="rm-role-tag rm-bridge-tag" title="${relay.net === "telegram" ? t("Relayed from a Telegram group by this group's bridge") : t("Relayed from a Matrix room by this group's bridge")}">${relay.via} 🌉</span>` : roleBadge}
            </div>`
          : "";

      // Reply quote lookup (O(1) via msgById)
      let quoteHtml = "";
      if (m.reply_to) {
        const orig = msgById.get(m.reply_to);
        const origRelay = orig ? relayOf(orig, st.privateRoom) : null;
        const origAuthor = orig
          ? orig.sender === me
            ? t("You")
            : origRelay
              ? origRelay.label
              : deps.getAuthorDisplayName(orig.sender)
          : t("Message");
        const origText = orig
          ? summarizeChatMediaText(shownMarker(origRelay ? origRelay.text : orig.text), (t) => plainMentions(t, deps.getAuthorDisplayName)).slice(0, 100)
          : t("no longer available");
        quoteHtml = `
          <div class="rm-quote-box" data-jump-msg="${escapeHtml(m.reply_to)}">
            <span class="rm-quote-author">${escapeHtml(origAuthor)}</span>
            <span class="rm-quote-text">${escapeHtml(origText)}</span>
          </div>
        `;
      }

      // Rich body + FreeTunes / FreePolls / Encrypted Media cards
      const { items: mediaItems, caption: textWithoutMedia } = parseChatMedia(shownText);
      const mediaCardsHtml = chatMediaCardsHtml(mediaItems, textWithoutMedia);
      const bodyHtml = textWithoutMedia ? renderChatText(textWithoutMedia, deps.getAuthorDisplayName) : "";
      const embeddedCards = freetunesCard(shownText) + freepollsCard(shownText) + asocialCard(shownText) + fhCard(shownText) + wormholeCard(shownText) + freetreeCard(shownText) + sporeRadioCard(shownText);
      const cardsHtml = mediaCardsHtml + embeddedCards;
      if (cardsHtml || mediaItems.length > 0) hasEmbeddedCards = true;

      // Reactions: any single emoji (never text), the 20 most used
      const reactionEntries = Object.entries(m.reactions ?? {})
        .filter(([emoji, who]) => reactionEmoji(emoji) === emoji && who.length > 0)
        .map(([emoji, who]) => ({ emoji, who, total: reactionTotal(who, m.reactionCounts?.[emoji], st.privateRoom) }))
        .sort((a, b) => b.total - a.total)
        .slice(0, 20);
      const hasReactions = reactionEntries.length > 0;
      const reactionsHtml = hasReactions
        ? `<div class="rm-reactions-row">
            ${reactionEntries
              .map(({ emoji, who, total }) => {
                const iReacted = who.includes(me);
                const names = who
                  .map((pk) => {
                    if (pk === me) return t("You");
                    const name = bridgeDisplayName(st.privateRoom, pk, deps.getAuthorDisplayName(pk));
                    const n = reactionTotal([pk], m.reactionCounts?.[emoji], st.privateRoom);
                    return n > 1 ? `${name} (${n})` : name;
                  })
                  .join(", ");
                return `<button type="button" class="rm-react-pill ${iReacted ? "mine" : ""}" data-react-emoji="${escapeHtml(emoji)}" data-room-id="${escapeHtml(openId)}" data-msg-id="${escapeHtml(m.id)}" title="${escapeHtml(names)}">
                  <span>${emoji}</span><span>${total}</span>
                </button>`;
              })
              .join("")}
          </div>`
        : "";

      const canDelete = st.isSecret
        ? true
        : st.privateRoom
          ? !st.privateRoom.river && (isMine || isOwnerOrMod)
          : true;

      const isPinned = pinnedMsgId === m.id;
      const archived = !!st.privateRoom?.river; // a River archive: read-only
      const tFrom = !isMine && textWithoutMedia ? translatableFrom(textWithoutMedia) : null;
      const translated = chatTranslations.get(m.id);
      const hoverBarHtml = `
        <div class="rm-hover-bar">
          ${tFrom ? `<button type="button" class="rm-hover-btn" data-translate-msg="${escapeHtml(m.id)}" data-from="${tFrom}" title="${translated ? t("Hide translation") : t("Translate from {lang} on this device", { lang: LANGS[tFrom] })}">${renderIcon("globe", { size: 13, className: "icon-xs" })}</button>` : ""}
          ${archived ? "" : `<button type="button" class="rm-hover-btn rm-open-react-btn" data-open-react="${escapeHtml(m.id)}" data-room-id="${escapeHtml(openId)}" title="${t("Add reaction")}">☺</button>`}
          ${!isChannelReadOnly && !archived ? `<button type="button" class="rm-hover-btn" data-reply-msg="${escapeHtml(m.id)}" title="${t("Reply")}">${renderIcon("reply", { size: 13, className: "icon-xs" })}</button>` : ""}
          ${isMine && !archived ? `<button type="button" class="rm-hover-btn" data-edit-msg="${escapeHtml(m.id)}" title="${t("Edit message")}">${renderIcon("edit", { size: 13, className: "icon-xs" })}</button>` : ""}
          ${canPin ? `<button type="button" class="rm-hover-btn" data-pin-msg="${escapeHtml(m.id)}" data-pinned="${isPinned ? "1" : "0"}" title="${isPinned ? t("Unpin message") : t("Pin message")}">${renderIcon("pin", { size: 13, className: "icon-xs" })}</button>` : ""}
          ${
            fromBridge && !isMine && m.linked !== me
              ? `<button type="button" class="rm-hover-btn" data-report-bridged="${escapeHtml(m.id)}" data-sender="${escapeHtml(m.sender)}" data-linked="${escapeHtml(m.linked ?? "")}" title="${t("Report message")}" aria-label="${t("Report message")}">${renderIcon("alertTriangle", { size: 13, className: "icon-xs" })}</button>
                 ${m.linked ? `<button type="button" class="rm-hover-btn" data-hide-linked="${escapeHtml(m.linked)}" title="${t("Hide author")}" aria-label="${t("Hide author")}">${renderIcon("userX", { size: 13, className: "icon-xs" })}</button>` : ""}
                 <button type="button" class="rm-hover-btn" data-hide-bridge="${escapeHtml(m.sender)}" title="${t("Hide bridge (hides every message it relays)")}" aria-label="${t("Hide bridge")}">${renderIcon(m.linked ? "ban" : "userX", { size: 13, className: "icon-xs" })}</button>`
              : ""
          }
          ${
            canDelete
              ? `<button type="button" class="rm-hover-btn rm-del-act" data-del-msg="${escapeHtml(m.id)}" data-room-id="${escapeHtml(openId)}" title="${t("Delete message")}">${renderIcon("trash2", { size: 13, className: "icon-xs" })}</button>`
              : ""
          }
        </div>
      `;

      // Avatar on last message of incoming run (Signal style)
      const fallbackAvatar = generateDefaultAvatar(author || "radica");
      const avatarGutterHtml = !isMine
        ? `<div class="rm-avatar-gutter">
            ${
              !groupedNext
                ? `<img class="rm-msg-avatar" src="${safeUrl(deps.getAuthorAvatarUrl(author)) || fallbackAvatar}" alt="${escapeHtml(senderName)}" ${canOpenSender ? `data-open-profile="${escapeHtml(author)}"` : ""} onerror="this.onerror=null;this.src='${fallbackAvatar}'" />`
                : ""
            }
          </div>`
        : "";

      const peerReadUpto = st.peer ? freenet.getPeerReadUpto(openId, st.peer) : 0;
      const msgChecksHtml = isMine ? checksHtml(deliveryOf(m, peerReadUpto, freenet.isOnNetwork(m.id)), "rm") : "";

      const editedTagHtml = m.edited_at
        ? `<span class="rm-edited-tag" title="${t("Edited {time}", { time: formatClock(m.edited_at) })}"> · ${t("edited")}</span>`
        : "";

      const burnAt = burnAtOf(m);
      if (burnAt) hasRenderedBurnTags = true;
      const ttlTagHtml = burnAt
        ? `<span class="rm-msg-ttl-tag" data-burn-at="${burnAt}" data-msg-id="${escapeHtml(m.id)}" title="${t("Disappearing message")}">⏱️ <span class="rm-ttl-val"></span></span>`
        : "";

      const channelCommentsBtnHtml = (st.privateRoom?.is_channel && st.privateRoom.linked_room_id)
        ? `<div class="rm-bubble-channel-footer"><button type="button" class="rm-channel-comments-btn" data-jump-room="${escapeHtml(st.privateRoom.linked_room_id)}" title="${t("Discuss this post in linked room")}">${renderIcon("messageCircle", { size: 12, className: "icon-xs" })} ${t("Comments")}</button></div>`
        : "";

      rowItems.push({
        key: `msg:${m.id}`,
        html: `<div class="rm-msg-row ${isMine ? "mine" : "theirs"} ${groupedPrev ? "grouped-prev" : "run-first"} ${groupedNext ? "grouped-next" : ""} ${hasReactions ? "has-reactions" : ""}" data-msg-id="${escapeHtml(m.id)}">
          ${isMine ? hoverBarHtml : avatarGutterHtml}
          <div class="rm-bubble-wrap">
            <div class="rm-bubble">
              ${senderHtml}
              ${quoteHtml}
              ${bodyHtml ? `<span class="rm-bubble-text">${bodyHtml}</span>` : ""}
              ${translated !== undefined ? `<span class="rm-translation">${translated ? escapeHtml(translated) : t("Translating on this device…")}</span>` : ""}
              ${cardsHtml}
              <span class="rm-meta-float">
                <span>${escapeHtml(formatClock(m.timestamp))}</span>
                ${editedTagHtml}
                ${m.via_lan ? `<span class="rm-lan-tag" title="${t("Arrived over the local network")}">${renderIcon("radio", { size: 11, className: "icon-xs" })}</span>` : ""}
                ${ttlTagHtml}
                ${msgChecksHtml}
              </span>
            </div>
            ${channelCommentsBtnHtml}
            ${reactionsHtml}
          </div>
          ${!isMine ? hoverBarHtml : ""}
        </div>`,
      });
    }

    const rowsChanged = reconcileRows(messagesTrackEl, rowItems);
    if (hasRenderedBurnTags) tickBurnCountdowns(messagesTrackEl);

    // Hydrate any embedded FreeTunes / FreePolls / Encrypted Media cards inside chat bubbles only when present & changed
    if (rowsChanged && hasEmbeddedCards) {
      fillFreetunes(messagesTrackEl, (id) => freenet.appContract(id));
      fillFreepolls(messagesTrackEl, deps.pollNet);
      fillChatMedia(messagesTrackEl, (h) => freenet.getMedia(h));
      fillAsocial(messagesTrackEl);
      fillFh(messagesTrackEl, freenet);
      fillWormhole(messagesTrackEl);
    }

    if (openId && !switchedConv) {
      voiceCtrl.ingestRoomMessages(
        openId,
        allMsgs,
        me,
        (pk) => (deps.isPeerBlocked ? deps.isPeerBlocked(pk) : freenet.blockedBy(me).has(pk)),
        (sender, caption) =>
          caption.split("\n").find((l) => l.trim())?.trim().slice(0, 80) || deps.getAuthorDisplayName(sender)
      );
    }

    const scrollAction = resolveThreadScrollAction({
      scrollToBottom,
      switchedConv,
      rowsChanged,
      wasNearBottom,
      isUserScrolling: isScrollerTouching || isScrollerMomentum,
    });
    if (scrollAction === "bottom") {
      messagesScrollerEl.scrollTop = messagesScrollerEl.scrollHeight;
    } else if (scrollAction === "preserve") {
      messagesScrollerEl.scrollTop = prevScrollTop;
    }
    // first render of this open: start at the unread pill, not the bottom
    const sepEl = newOpen && unreadSep ? messagesTrackEl.querySelector<HTMLElement>(".rm-unread-sep") : null;
    if (sepEl) messagesScrollerEl.scrollTop += sepEl.getBoundingClientRect().top - messagesScrollerEl.getBoundingClientRect().top - 12;
  }

  const { refreshDrawer, bindEvents: bindDrawerEvents } = createDrawer({ deps, NOTES_NAME, drawerContentEl, drawerHeaderLabelEl, messagesTrackEl, isVisible, activeConvKey, pinnedSet, togglePinned, verifiedSet, safetyTarget, sharedSpacesWithPeer, peerHandleOrPersona, roomNameCache, refreshInbox, openSafetyModal, setDrawer: (open: boolean) => setDrawer(open), S: { get drawerOpen() { return drawerOpen; } } });

  function openSafetyModal() {
    const identity = deps.getIdentity();
    const target = safetyTarget();
    if (!identity || !target) return;

    const blocks = computeSafetyBlocks(identity.pubkey, target.material);
    safetyMeNameEl.textContent = deps.getAuthorDisplayName(identity.pubkey);
    safetyPeerNameEl.textContent = target.label;
    safetyGridEl.innerHTML = blocks.map((b) => `<span>${escapeHtml(b)}</span>`).join("");

    const isVer = verifiedSet().has(target.id);
    markVerifiedBtnEl.innerHTML = isVer ? t("Unmark Verified") : `${renderIcon("check", { size: 14, className: "icon-xs" })} ${t("Mark Verified")}`;
    safetyModalEl.classList.add("open");
  }

  const { setNewChatSearch, openNewChatModal, bindEvents: bindNewChatEvents } = createNewChat({ deps, inModals, workspaceEl, newChatModalEl, newChatInputEl, contactPickerListEl, S: { get mobileShowThread() { return mobileShowThread; }, set mobileShowThread(v: boolean) { mobileShowThread = v; } } });

  // ---- Wire Interactive Listeners ----

  // Palette switcher (Radici Warm vs Signal Crisp)
  rootEl.querySelector("#rm-btn-palette")?.addEventListener("click", () => {
    const next = rootEl.getAttribute("data-palette") === "signal" ? "radici" : "signal";
    rootEl.setAttribute("data-palette", next);
    safeStorage.setItem(PALETTE_KEY, next);
    deps.showToast(next === "signal" ? t("Signal Crisp palette enabled") : t("Radici Warm palette enabled"), "info");
  });

  // Telegram-style menus: the trigger opens its list; a choice, a click elsewhere or Escape closes it
  const menus = Array.from(rootEl.querySelectorAll<HTMLElement>("[data-menu]")).map((trigger) => {
    const menu = rootEl.querySelector<HTMLElement>(`#${trigger.dataset.menu}`)!;
    return { trigger, menu };
  });
  const closeMenus = () =>
    menus.forEach(({ trigger, menu }) => {
      menu.hidden = true;
      trigger.setAttribute("aria-expanded", "false");
    });
  for (const { trigger, menu } of menus) {
    trigger.addEventListener("click", (e) => {
      e.stopPropagation();
      const open = menu.hidden;
      closeMenus();
      syncPresenceSwitch(); // the persona may have changed since
      menu.hidden = !open;
      trigger.setAttribute("aria-expanded", String(open));
      if (open) menu.querySelector<HTMLElement>(".rm-menu-item:not([style*='none'])")?.focus();
    });
    menu.addEventListener("click", closeMenus);
  }
  document.addEventListener("click", closeMenus);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeMenus();
  });

  bindInboxEvents();

  // Long press (touch or mouse) or right click on a conversation: Pin, Clear, Remove / Leave, without opening it
  let pressTimer = 0;
  let pressAt: { x: number; y: number } | null = null;
  let suppressClick = false;
  const closeConvMenu = () => rootEl.querySelector(".rm-conv-menu")?.remove();
  const openConvMenu = (key: string, x: number, y: number) => {
    const c = I.lastConvs.find((v) => v.key === key);
    if (!c) return;
    closeConvMenu();
    const item = (act: string, icon: IconName, label: string, danger = false) =>
      `<button type="button" class="rm-menu-item${danger ? " danger" : ""}" role="menuitem" data-conv-act="${act}">${renderIcon(icon, { size: 16 })}<span>${label}</span></button>`;
    const menu = document.createElement("div");
    menu.className = "rm-menu rm-conv-menu";
    menu.setAttribute("role", "menu");
    menu.innerHTML =
      item("pin", "pin", c.pinned ? t("Unpin") : t("Pin")) +
      item("clear", "trash2", t("Clear messages")) +
      (c.type === "dm" || c.type === "secret" ? item("remove", "x", t("Remove from chats"), true) : "") +
      (c.type === "priv" ? item("leave", "logOut", c.privateRoom?.creator === deps.getIdentity()?.pubkey ? t("Remove from chats") : t("Leave"), true) : "");
    rootEl.appendChild(menu);
    // inside the screen, next to the finger or the pointer
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - menu.offsetHeight - 8))}px`;
    menu.addEventListener("click", async (ev) => {
      const act = (ev.target as HTMLElement).closest<HTMLElement>("[data-conv-act]")?.dataset.convAct;
      if (!act) return;
      closeConvMenu();
      if (act === "pin") {
        deps.showToast(togglePinned(c.key) ? t("Conversation pinned") : t("Conversation unpinned"), "info");
      } else if (act === "clear") {
        if (c.roomId === deps.openRoomId()) return void (await deps.onClearActiveChat());
        if (!(await confirmDialog(t("Clear the messages with {name} on this device?", { name: c.name }), { okLabel: t("Clear"), danger: true }))) return;
        await freenet.clearChatRoom(c.roomId);
      } else if (act === "remove" && c.peerPk) {
        deps.onRemovePeer(c.peerPk, c.type === "secret");
      } else if (act === "leave" && c.privateRoom) {
        await deps.onLeavePrivateRoom(c.privateRoom);
      }
      void refreshInbox(false, true);
    });
  };
  convListEl.addEventListener("pointerdown", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-conv-key]");
    if (!row || e.button !== 0) return;
    pressAt = { x: e.clientX, y: e.clientY };
    clearTimeout(pressTimer);
    pressTimer = window.setTimeout(() => {
      suppressClick = true; // the release after a long press must not open the chat
      openConvMenu(row.dataset.convKey!, pressAt!.x, pressAt!.y);
      navigator.vibrate?.(15);
    }, 500);
  });
  const cancelPress = () => {
    clearTimeout(pressTimer);
    pressAt = null;
    clearInboxRowFocus();
  };
  convListEl.addEventListener("pointermove", (e) => {
    if (pressAt && Math.hypot(e.clientX - pressAt.x, e.clientY - pressAt.y) > 10) cancelPress(); // scrolling, not pressing
  }, { passive: true });
  convListEl.addEventListener("pointerup", cancelPress);
  convListEl.addEventListener("pointercancel", cancelPress);
  convListEl.addEventListener("contextmenu", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-conv-key]");
    if (!row) return;
    e.preventDefault();
    cancelPress();
    openConvMenu(row.dataset.convKey!, e.clientX, e.clientY);
  });

  const closeReactPicker = () => rootEl.querySelector(".rm-react-picker")?.remove();
  const openReactPicker = (msgId: string, roomId: string, anchorEl: HTMLElement) => {
    const existing = rootEl.querySelector<HTMLElement>(".rm-react-picker");
    if (existing && existing.dataset.forMsg === msgId) {
      closeReactPicker();
      return;
    }
    closeReactPicker();
    const picker = document.createElement("div");
    picker.className = "rm-react-picker";
    picker.dataset.forMsg = msgId;
    picker.setAttribute("role", "dialog");
    picker.setAttribute("aria-label", t("Reactions"));
    picker.innerHTML = `
      <div class="rm-react-grid">
        ${CHAT_REACTIONS.map((emoji) => `<button type="button" class="rm-react-opt" data-react-opt="${emoji}" title="${emoji}">${emoji}</button>`).join("")}
      </div>
    `;
    rootEl.appendChild(picker);
    const rect = anchorEl.getBoundingClientRect();
    const rootRect = rootEl.getBoundingClientRect();
    const pWidth = 168;
    const pHeight = 176;

    let left = rect.left - rootRect.left;
    if (left + pWidth > rootRect.width - 12) {
      left = rootRect.width - pWidth - 12;
    }
    if (left < 12) left = 12;

    let top = rect.top - rootRect.top - pHeight - 6;
    if (top < 10) {
      top = rect.bottom - rootRect.top + 6;
    }
    picker.style.left = `${Math.round(left)}px`;
    picker.style.top = `${Math.round(top)}px`;

    picker.addEventListener("click", async (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-react-opt]");
      if (!btn) return;
      const emoji = btn.dataset.reactOpt;
      if (!emoji) return;
      closeReactPicker();
      const st = deps.getActiveState();
      const peer = st.privateRoom ? undefined : st.peer ?? undefined;
      await deps.onReactMessage(roomId, msgId, emoji, peer);
    });
  };

  document.addEventListener("pointerdown", (e) => {
    if (!(e.target as HTMLElement).closest(".rm-conv-menu")) closeConvMenu();
    if (!(e.target as HTMLElement).closest(".rm-react-picker, [data-open-react]")) closeReactPicker();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeConvMenu();
      closeReactPicker();
    }
  });
  convListEl.addEventListener(
    "scroll",
    () => {
      closeConvMenu();
      I.isInboxMomentum = true;
      clearTimeout(I.inboxIdleTimer);
      I.inboxIdleTimer = window.setTimeout(() => {
        I.isInboxMomentum = false;
        flushPendingInboxRefresh();
      }, 180);
    },
    { passive: true }
  );
  messagesScrollerEl.addEventListener("scroll", closeReactPicker, { passive: true });

  // Conversation click in unified inbox
  let convSelectSeq = 0;
  convListEl.addEventListener("click", async (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-conv-key]");
    if (!row) return;
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const key = row.dataset.convKey!;
    const seq = ++convSelectSeq;
    if (!workspaceEl.classList.contains("mobile-thread-open")) reopenPending = true;

    // Immediate visual feedback (<16ms) on the inbox row; the box gets focus only when I tap it
    convListEl.querySelectorAll(".rm-conv-item.active").forEach((el) => el.classList.remove("active"));
    row.classList.add("active");
    (row as HTMLElement).blur();
    row.classList.remove("unread");
    row.querySelector(".rm-unread-pill")?.remove();

    composerInputEl.disabled = false;
    composerInputEl.placeholder = t("Type a message…");
    composerInputEl.blur(); // no focus on open: on phones it would pop the keyboard over the last messages

    // Load & render the selected conversation before switching panes on mobile so the previous chat never flashes.
    if (key.startsWith("dm:")) {
      await deps.onSelectPeer(key.slice(3), false);
    } else if (key.startsWith("secret:")) {
      await deps.onSelectPeer(key.slice(7), true);
    } else if (key.startsWith("priv:")) {
      const rId = key.slice(5);
      const found = deps.getAllPrivateRooms().find((r) => r.id === rId);
      if (found) await deps.onSelectPrivateRoom(found);
    }
    if (seq !== convSelectSeq) return;
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
    // start at the unread pill when there is one; the render ran while the pane was hidden on phones, so scroll here
    const sepEl = messagesTrackEl.querySelector<HTMLElement>(".rm-unread-sep");
    if (sepEl) messagesScrollerEl.scrollTop += sepEl.getBoundingClientRect().top - messagesScrollerEl.getBoundingClientRect().top - 12;
    else messagesScrollerEl.scrollTop = messagesScrollerEl.scrollHeight;
    syncMiniPlayerSlot();
  });

  const goBackToInboxOnMobile = () => {
    cancelActiveRecording();
    clearInboxRowFocus();
    // the conversation's Back step is on top: go back through it, so the next Back gesture is one step, not a skipped one
    if (history.state?.radica === "thread") {
      history.back();
      setTimeout(() => {
        if (mobileShowThread) {
          mobileShowThread = false;
          workspaceEl.classList.remove("mobile-thread-open");
          clearInboxRowFocus();
          syncMiniPlayerSlot();
        }
      }, 45);
      return;
    }
    mobileShowThread = false;
    workspaceEl.classList.remove("mobile-thread-open");
    syncMiniPlayerSlot();
  };

  // Mobile back button (returns to unified inbox on phones)
  rootEl.querySelector("#rm-btn-mobile-back")?.addEventListener("click", goBackToInboxOnMobile);

  // Phones: horizontal swipe-right inside the thread returns to the chat list without exiting browser fullscreen
  const stageEl = rootEl.querySelector(".rm-stage") as HTMLElement | null;
  let stageSwipeStart: { x: number; y: number; t: number } | null = null;
  stageEl?.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length !== 1 || !workspaceEl.classList.contains("mobile-thread-open")) {
        stageSwipeStart = null;
        return;
      }
      const tgt = e.target as HTMLElement | null;
      if (tgt?.closest(STAGE_SWIPE_IGNORED_SELECTOR)) {
        stageSwipeStart = null;
        return;
      }
      const touch = e.touches[0];
      if (touch.clientX < 18) {
        stageSwipeStart = null;
        return;
      }
      stageSwipeStart = { x: touch.clientX, y: touch.clientY, t: Date.now() };
    },
    { passive: true }
  );
  stageEl?.addEventListener(
    "touchend",
    (e) => {
      if (!stageSwipeStart || e.changedTouches.length !== 1) return;
      const start = stageSwipeStart;
      stageSwipeStart = null;
      const touch = e.changedTouches[0];
      const dx = touch.clientX - start.x;
      const dy = Math.abs(touch.clientY - start.y);
      const dt = Date.now() - start.t;
      if (isStageBackSwipe({ dx, dy, dt })) {
        if (drawerOpen) setDrawer(false);
        else goBackToInboxOnMobile();
      }
    },
    { passive: true }
  );

  // Tapping message background dismisses the soft keyboard and restores viewport height
  messagesScrollerEl.addEventListener("pointerdown", (e) => {
    if (document.activeElement === composerInputEl) {
      const t = e.target as HTMLElement | null;
      if (!t?.closest("button, a, input, textarea, [role='button'], .rm-msg-action-btn, .cm-card")) {
        composerInputEl.blur();
      }
    }
  });

  // Header & Footer buttons
  rootEl.querySelector("#rm-btn-new-chat")?.addEventListener("click", () => openNewChatModal());
  rootEl.querySelector("#rm-btn-create-room")?.addEventListener("click", () => deps.onOpenCreateRoomModal());
  rootEl.querySelector("#rm-btn-create-channel")?.addEventListener("click", () => {
    if (deps.onOpenCreateChannelModal) deps.onOpenCreateChannelModal();
    else deps.onOpenCreateRoomModal();
  });
  rootEl.querySelector("#rm-btn-invite-code")?.addEventListener("click", () => deps.onOpenJoinRoomModal());
  inviteTopBtn.addEventListener("click", () => deps.onOpenInviteRoomModal());
  safetyTopBtn.addEventListener("click", () => openSafetyModal());
  resetSecretTopBtn?.addEventListener("click", () => {
    const st = deps.getActiveState();
    if (st.peer && st.isSecret) void deps.onResetSecretSession?.(st.peer);
  });
  rootEl.querySelector("#rm-btn-fullwidth")?.addEventListener("click", () => deps.onToggleFullWidth?.());
  rootEl.querySelector("#rm-btn-fullscreen")?.addEventListener("click", () => deps.onToggleFullscreen());
  rootEl.querySelector("#rm-btn-identity")?.addEventListener("click", () => deps.onOpenIdentity?.());
  rootEl.querySelector("#rm-btn-edit-profile")?.addEventListener("click", () => deps.onOpenEditProfile?.());
  presenceBtnEl.addEventListener("click", async (e) => {
    e.stopPropagation(); // the menu stays open, so the check mark is seen changing
    try {
      await freenet.setPresenceOn(!freenet.presenceOn());
    } catch (err: any) {
      deps.showToast(t("Could not save: {error}", { error: err.message || err }), "error");
    }
    refreshPresence();
  });
  rootEl.querySelector("#rm-btn-blocklists")?.addEventListener("click", () => deps.onOpenBlocklists?.());
  rootEl.querySelector("#rm-btn-settings")?.addEventListener("click", () => deps.onOpenSettings?.());
  rootEl.querySelector("#rm-btn-close")?.addEventListener("click", () => {
    cancelActiveRecording();
    deps.onCloseChat();
  });
  rootEl.querySelector("#rm-btn-inbox-close")?.addEventListener("click", () => {
    cancelActiveRecording();
    deps.onCloseChat();
  });

  // Drawer toggle
  const setDrawer = (open: boolean) => {
    drawerOpen = open;
    drawerEl.classList.toggle("open", open);
    drawerToggleBtn.classList.toggle("active", open);
    if (open) refreshDrawer();
  };
  drawerToggleBtn.addEventListener("click", () => setDrawer(!drawerOpen));
  rootEl.querySelector("#rm-header-peer-trigger")?.addEventListener("click", (e) => {
    const jumpBtn = (e.target as HTMLElement).closest<HTMLElement>("[data-jump-room]");
    if (jumpBtn?.dataset.jumpRoom) {
      e.stopPropagation();
      const targetRoom = deps.getAllPrivateRooms().find((r) => r.id === jumpBtn.dataset.jumpRoom);
      if (targetRoom) void deps.onSelectPrivateRoom(targetRoom);
      return;
    }
    if (activeConvKey()) setDrawer(!drawerOpen);
  });
  rootEl.querySelector("#rm-btn-drawer-close")?.addEventListener("click", () => setDrawer(false));

  // In-thread Search
  let threadSearchTimer = 0;
  rootEl.querySelector("#rm-btn-thread-search")?.addEventListener("click", () => {
    const open = threadSearchBarEl.classList.toggle("open");
    if (open) threadSearchInputEl.focus();
    else {
      clearTimeout(threadSearchTimer);
      threadQuery = "";
      threadSearchInputEl.value = "";
      renderThread();
    }
  });
  threadSearchInputEl.addEventListener("input", () => {
    threadQuery = threadSearchInputEl.value;
    clearTimeout(threadSearchTimer);
    threadSearchTimer = window.setTimeout(() => renderThread(), 120);
  });
  rootEl.querySelector("#rm-thread-search-close")?.addEventListener("click", () => {
    clearTimeout(threadSearchTimer);
    threadQuery = "";
    threadSearchInputEl.value = "";
    threadSearchBarEl.classList.remove("open");
    renderThread();
  });

  // Delegated interactions inside messages stream
  // phones: swipe a message to the right to reply to it, like its Reply button (not from the screen edge: that is Back)
  let swipe: { row: HTMLElement; x: number; y: number; dx: number; phase: MessageSwipePhase } | null = null;
  const clearRowSwipe = (s: typeof swipe) => {
    if (!s) return;
    if (s.phase === "horizontal") {
      s.row.style.transform = "";
      s.row.style.willChange = "";
    }
  };
  messagesTrackEl.addEventListener("touchstart", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".rm-msg-row");
    const t = e.touches[0];
    swipe = row && e.touches.length === 1 && t.clientX > 24 ? { row, x: t.clientX, y: t.clientY, dx: 0, phase: "pending" } : null;
    if (swipe) stageSwipeStart = null;
  }, { passive: true });
  messagesTrackEl.addEventListener("touchmove", (e) => {
    if (!swipe) return;
    stageSwipeStart = null;
    const step = resolveMessageSwipeStep({
      phase: swipe.phase,
      dx: e.touches[0].clientX - swipe.x,
      dy: e.touches[0].clientY - swipe.y,
    });
    if (!step) {
      clearRowSwipe(swipe);
      swipe = null;
      return;
    }
    swipe.phase = step.phase;
    swipe.dx = step.offset;
    if (step.phase === "horizontal") {
      swipe.row.style.willChange = "transform";
      swipe.row.style.transform = `translateX(${swipe.dx}px)`;
    }
  }, { passive: true });
  messagesTrackEl.addEventListener("touchend", () => {
    if (!swipe) return;
    stageSwipeStart = null;
    const finished = swipe;
    swipe = null;
    clearRowSwipe(finished);
    // the Reply button is only rendered where replying is allowed (not read-only channels, not River archives)
    const replyId = finished.row.querySelector<HTMLElement>("[data-reply-msg]")?.dataset.replyMsg;
    const m = finished.phase === "horizontal" && finished.dx >= 60 && replyId
      ? deps.getActiveState().shownMessages.find((x) => x.id === replyId)
      : undefined;
    if (!m) return;
    deps.onSetReply(m);
    composerInputEl.focus();
  }, { passive: true });
  messagesTrackEl.addEventListener("touchcancel", () => {
    clearRowSwipe(swipe);
    swipe = null;
  }, { passive: true });

  messagesTrackEl.addEventListener("click", async (e) => {
    const hit = e.target as HTMLElement;

    const identity = deps.getIdentity();
    const migrateBtn = hit.closest<HTMLButtonElement>("[data-migrate-river]");
    if (identity && migrateBtn?.dataset.migrateRiver) {
      const roomId = migrateBtn.dataset.migrateRiver;
      // River held the name and history: the owner names the new room, the history stays in this archive
      const name = (await promptDialog(t("Migrate this River room to a native Radica room.\n\nIts Radica members and moderators are invited to the new room; this River room stays a read-only archive.\n\nName for the new room:"), { okLabel: t("Migrate") }))?.trim();
      if (!name) return;
      try {
        const native = await withBusy(migrateBtn, t("Migrating…"), () => freenet.migrateRiverRoom(identity, roomId, name));
        deps.showToast(t("Room migrated: members got the new invite."), "info");
        await deps.onSelectPrivateRoom(native);
      } catch (err: any) {
        deps.showToast(t("Could not migrate: {error}", { error: err.message || err }), "error");
      }
      return;
    }
    const openMigrated = hit.closest<HTMLElement>("[data-open-migrated]")?.dataset.openMigrated;
    if (openMigrated) {
      const target = deps.getAllPrivateRooms().find((r) => r.id === openMigrated);
      if (target) await deps.onSelectPrivateRoom(target);
      return;
    }

    const loadOlderBtn = hit.closest<HTMLElement>("#rm-btn-load-older");
    if (loadOlderBtn) {
      const prevHeight = messagesScrollerEl.scrollHeight;
      visibleMsgLimit += CHAT_PAGE_SIZE;
      renderThread(false);
      const newHeight = messagesScrollerEl.scrollHeight;
      messagesScrollerEl.scrollTop += (newHeight - prevHeight);
      return;
    }

    const blkBtn = hit.closest<HTMLElement>("[data-block-peer]");
    if (blkBtn?.dataset.blockPeer) {
      if (deps.onToggleBlockPeer) {
        await deps.onToggleBlockPeer(blkBtn.dataset.blockPeer);
      }
      return;
    }

    const postLink = hit.closest<HTMLAnchorElement>(".post-link");
    if (postLink) {
      deps.onOpenPostLink(e, postLink);
      return;
    }

    const mentionEl = hit.closest<HTMLElement>(".mention[data-author]");
    if (mentionEl?.dataset.author) {
      deps.onOpenUserProfile(mentionEl.dataset.author);
      return;
    }

    const profileBtn = hit.closest<HTMLElement>("[data-open-profile]");
    if (profileBtn?.dataset.openProfile) {
      deps.onOpenUserProfile(profileBtn.dataset.openProfile);
      return;
    }

    const helloBtn = hit.closest<HTMLElement>("[data-prefill-hello]");
    if (helloBtn) {
      const name = helloBtn.dataset.prefillHello!;
      composerInputEl.value = `Hi ${name}!`; // sent to the other person: not translated
      fitInput();
      composerInputEl.focus();
      return;
    }

    if (hit.closest("#rm-inline-verify-btn")) {
      openSafetyModal();
      return;
    }

    const resetSecretBtn = hit.closest<HTMLElement>("[data-reset-secret-session]");
    if (resetSecretBtn?.dataset.resetSecretSession) {
      e.stopPropagation();
      await deps.onResetSecretSession?.(resetSecretBtn.dataset.resetSecretSession);
      return;
    }

    if (hit.closest("#rm-empty-invite-btn")) {
      deps.onOpenInviteRoomModal();
      return;
    }

    const openReactBtn = hit.closest<HTMLElement>("[data-open-react]");
    if (openReactBtn) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      openReactPicker(openReactBtn.dataset.openReact!, openReactBtn.dataset.roomId!, openReactBtn);
      return;
    }

    const reactBtn = hit.closest<HTMLElement>("[data-react-emoji]");
    if (reactBtn) {
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const st = deps.getActiveState();
      const peer = st.privateRoom ? undefined : st.peer ?? undefined;
      await deps.onReactMessage(reactBtn.dataset.roomId!, reactBtn.dataset.msgId!, reactBtn.dataset.reactEmoji!, peer);
      return;
    }

    const translateBtn = hit.closest<HTMLElement>("[data-translate-msg]");
    if (translateBtn) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const id = translateBtn.dataset.translateMsg!;
      if (chatTranslations.get(id) === "") return;
      if (chatTranslations.delete(id)) return renderThread();
      await translateMessage(id, translateBtn.dataset.from!);
      return;
    }

    const replyBtn = hit.closest<HTMLElement>("[data-reply-msg]");
    if (replyBtn) {
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const msg = deps.getActiveState().shownMessages.find((m) => m.id === replyBtn.dataset.replyMsg) ?? null;
      deps.onSetReply(msg);
      composerInputEl.focus();
      return;
    }

    const reportBridgedBtn = hit.closest<HTMLElement>("[data-report-bridged]");
    if (reportBridgedBtn && deps.onReportMessage) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const reason = await promptDialog(t("Report this bridged message. Reason (optional):"), { placeholder: t("spam, abuse…"), okLabel: t("Report") });
      if (reason === null) return;
      try {
        const { sender, linked, reportBridged } = reportBridgedBtn.dataset;
        await withBusy(reportBridgedBtn, "", async () => {
          // a linked line is reported under both keys: readers whose app does not know the link see the bridge's
          for (const author of linked ? [linked, sender!] : [sender!]) await deps.onReportMessage!(author, reportBridged!, reason.trim() || "Reported from a bridged room");
        });
        deps.showToast(t("Message reported: hidden for you and whoever trusts your list."), "info");
      } catch (err: any) {
        deps.showToast(t("Could not report: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const hideLinkedBtn = hit.closest<HTMLElement>("[data-hide-linked]");
    if (hideLinkedBtn && deps.onHideAuthor) {
      e.stopPropagation();
      const pk = hideLinkedBtn.dataset.hideLinked!;
      if (!(await confirmDialog(t("Hide {name} on this device? Everything they write disappears for you, here and through the bridge.", { name: deps.getAuthorDisplayName(pk) }), { okLabel: t("Hide author"), danger: true }))) return;
      deps.onHideAuthor(pk);
      return;
    }

    const hideBridgeBtn = hit.closest<HTMLElement>("[data-hide-bridge]");
    if (hideBridgeBtn && deps.onHideAuthor) {
      e.stopPropagation();
      if (!(await confirmDialog(t("Hide this bridge on this device? Every message it relays (from everyone on the other side) disappears for you."), { okLabel: t("Hide bridge"), danger: true }))) return;
      deps.onHideAuthor(hideBridgeBtn.dataset.hideBridge!);
      return;
    }

    const delBtn = hit.closest<HTMLElement>("[data-del-msg]");
    if (delBtn) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      await deps.onDeleteMessage(delBtn.dataset.roomId!, delBtn.dataset.delMsg!);
      return;
    }

    const editBtn = hit.closest<HTMLElement>("[data-edit-msg]");
    if (editBtn?.dataset.editMsg) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const msgId = editBtn.dataset.editMsg;
      const msg = deps.getActiveState().shownMessages.find((m) => m.id === msgId);
      if (msg && msg.sender === deps.getIdentity()?.pubkey) {
        editingMessageId = msg.id;
        const { caption, items } = parseChatMedia(msg.text);
        showEditMedia(items);
        composerInputEl.value = caption || msg.text;
        fitInput();
        const excerpt = summarizeChatMediaText(shownMarker(msg.text), (txt) => plainMentions(txt, deps.getAuthorDisplayName)).slice(0, 80);
        editBannerTextEl.textContent = t("Editing: {text}", { text: excerpt });
        editBannerEl.style.display = "flex";
        composerInputEl.focus();
      }
      return;
    }

    const pinBtn = hit.closest<HTMLElement>("[data-pin-msg]");
    if (pinBtn?.dataset.pinMsg) {
      e.stopPropagation();
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      const msgId = pinBtn.dataset.pinMsg;
      const isPinned = pinBtn.dataset.pinned === "1";
      const openId = deps.openRoomId();
      if (openId && deps.onPinMessage) {
        await deps.onPinMessage(openId, isPinned ? null : (msgId || null));
      }
      return;
    }

    const jumpEl = hit.closest<HTMLElement>("[data-jump-msg]");
    if (jumpEl?.dataset.jumpMsg) {
      const row = messagesTrackEl.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(jumpEl.dataset.jumpMsg)}"]`);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.add("flash-highlight");
        setTimeout(() => row.classList.remove("flash-highlight"), 1500);
      }
      return;
    }

    const jumpRoomEl = hit.closest<HTMLElement>("[data-jump-room]");
    if (jumpRoomEl?.dataset.jumpRoom) {
      e.stopPropagation();
      const targetRoom = deps.getAllPrivateRooms().find((r) => r.id === jumpRoomEl.dataset.jumpRoom);
      if (targetRoom) {
        void deps.onSelectPrivateRoom(targetRoom);
      }
      return;
    }

    // Mobile tap on bubble toggles floating quick-action bar cleanly
    const tappedBubble = hit.closest<HTMLElement>(".rm-bubble");
    if (tappedBubble && !hit.closest(".fp-card, .ft-card, a, button") && !window.getSelection()?.toString()) {
      const row = tappedBubble.closest<HTMLElement>(".rm-msg-row");
      const wasOpen = row?.classList.contains("actions-open");
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
      if (row && !wasOpen) row.classList.add("actions-open");
    } else {
      messagesTrackEl.querySelectorAll(".rm-msg-row.actions-open").forEach((el) => el.classList.remove("actions-open"));
    }
  });

  bindDrawerEvents();

  // Pinned bar interactions
  pinnedContentEl?.addEventListener("click", () => {
    const pinnedId = pinnedContentEl.getAttribute("data-jump-pinned-id");
    if (pinnedId) {
      const row = messagesTrackEl.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(pinnedId)}"]`);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.add("flash-highlight");
        setTimeout(() => row.classList.remove("flash-highlight"), 1500);
      }
    }
  });

  pinnedUnpinBtn?.addEventListener("click", async (e) => {
    e.stopPropagation();
    const openId = deps.openRoomId();
    if (openId && deps.onPinMessage) {
      await deps.onPinMessage(openId, null);
    }
  });

  // Reply banner cancel
  rootEl.querySelector("#rm-reply-banner-cancel")?.addEventListener("click", () => {
    deps.onSetReply(null);
  });

  // Edit banner cancel
  const cancelEditing = () => {
    editingMessageId = null;
    editingMediaTokens = "";
    if (editBannerEl) editBannerEl.style.display = "none";
    showEditMedia([]);
    syncComposerButtons();
    syncTranslateChip();
  };

  editBannerCancelBtn?.addEventListener("click", () => {
    cancelEditing();
    composerInputEl.value = "";
    fitInput();
  });

  // Composer input & submit
  composerInputEl.addEventListener("input", fitInput);
  composerInputEl.addEventListener("keydown", (e) => {
    if (!enterSends(e, window.matchMedia("(pointer: coarse)").matches)) return;
    e.preventDefault();
    composerFormEl.requestSubmit();
  });

  translateUndoBtn?.addEventListener("click", () => {
    undoDraftTranslate(composerInputEl);
    composerInputEl.focus();
  });

  const sendCurrentPayload = async () => {
    if (composerInputEl.disabled || uploadingMedia) return;
    const raw = composerInputEl.value.trim();
    if (!raw && !stagedMedia && !(editingMessageId && editingMediaTokens)) return; // an edit may keep only its attachments

    if (!activeConvKey()) {
      deps.showToast(t("Select a conversation first."), "warning");
      return;
    }

    let finalPayload = raw;
    let newToken = "";
    if (stagedMedia) {
      uploadingMedia = true;
      sendBtnEl.disabled = true;
      const prevSendHtml = sendBtnEl.innerHTML;
      sendBtnEl.innerHTML = renderIcon("lock", { size: 14, className: "icon-sm" });
      try {
        const stageSub = rootEl.querySelector<HTMLElement>(".rm-media-stage-sub");
        const token = await sendChatAttachment(stagedMedia, (b) => freenet.putMedia(b), (done, total) => {
          sendBtnEl.innerHTML = total > 1 ? `<span style="font-size:0.7rem;">${done}/${total}</span>` : renderIcon("lock", { size: 14, className: "icon-sm" });
          if (stageSub) stageSub.textContent = total > 1 ? t("⏳ Uploading to Freenet… {pct}% ({done}/{total} pieces)", { pct: Math.round((done / total) * 100), done, total }) : t("⏳ Uploading to Freenet… {pct}%", { pct: Math.round((done / total) * 100) });
        });
        newToken = token;
        finalPayload = raw ? `${raw}\n${token}` : token;
      } catch (err: any) {
        deps.showToast(t("Could not send media: {error}", { error: err.message || err }), "error");
        uploadingMedia = false;
        sendBtnEl.disabled = false;
        sendBtnEl.innerHTML = prevSendHtml;
        return;
      } finally {
        uploadingMedia = false;
        sendBtnEl.disabled = false;
        sendBtnEl.innerHTML = prevSendHtml;
        const stageSub = rootEl.querySelector<HTMLElement>(".rm-media-stage-sub");
        if (stageSub) stageSub.innerHTML = `${renderIcon("lock", { size: 11, className: "icon-xs" })} ${t("Encrypted with random 256-bit AES-GCM key on Freenet")}`;
      }
    }

    if (editingMessageId) {
      const openId = deps.openRoomId();
      if (!openId) return;
      const targetMsgId = editingMessageId;
      const editedText = [raw, editingMediaTokens, newToken].filter(Boolean).join("\n");
      cancelEditing();
      composerInputEl.value = "";
      fitInput();
      setStagedMedia(null);
      if (deps.onEditMessage) {
        await deps.onEditMessage(openId, targetMsgId, editedText);
      }
      return;
    }

    let cleared = false;
    const clearComposer = () => {
      if (cleared) return;
      cleared = true;
      composerInputEl.value = "";
      closeMentionPopup();
      fitInput();
      setStagedMedia(null);
    };
    const sent = await deps.onSendMessage(finalPayload, composerInputEl, clearComposer);
    if (sent) clearComposer();
  };

  composerFormEl.addEventListener("submit", (e) => {
    e.preventDefault();
    void sendCurrentPayload();
  });

  // Media stage cancel
  rootEl.querySelector("#rm-media-stage-cancel")?.addEventListener("click", () => {
    setStagedMedia(null);
  });

  // Walkie-Talkie & Push-to-Talk controls
  voiceCtrl.bindEvents();

  // Circular Video Note recorder + file picker. `conv`: the conversation it was made for; never sent to another
  const processAndSendVideoNote = async (file: File | Blob, knownDurationSec?: number, conv = activeConvKey()) => {
    if (composerInputEl.disabled || uploadingMedia || !conv || activeConvKey() !== conv) return;
    try {
      deps.showToast(t("Preparing circular video note (checking frames on device)…"), "info");
      const prep = await prepareChatVideoNote(file, {
        knownDurationSec,
        scan: analyzeImageFile,
        stopAt: NSFW_BLOCK,
        onProgress: (stage, pct) => {
          vnoteRecStatusEl.textContent =
            stage === "scan"
              ? t("Checking frames on device… {pct}%", { pct: Math.round(pct * 100) })
              : t("Encoding square MP4… {pct}%", { pct: Math.round(pct * 100) });
        },
      });
      if (activeConvKey() !== conv) {
        if (prep.previewUrl) URL.revokeObjectURL(prep.previewUrl);
        return;
      }
      if (composerInputEl.value.trim()) {
        setStagedMedia(prep);
        mobileShowThread = true;
        workspaceEl.classList.add("mobile-thread-open");
        composerInputEl.focus();
      } else {
        await sendPreparedImmediate(prep);
      }
    } catch (err: any) {
      showRetryToast(err.message || String(err), err.retry, () => void processAndSendVideoNote(file, knownDurationSec, conv));
    }
  };

  /** Check a picked, dropped or pasted photo and stage it, unless the conversation or the staged media changed meanwhile. */
  const stageChatImage = async (file: File, busyText: string, limit?: number) => {
    const conv = activeConvKey();
    chatImagePick = file;
    const stale = () => chatImagePick !== file || activeConvKey() !== conv;
    const run = async () => {
      if (stale()) return;
      try {
        deps.showToast(busyText, "info");
        const prep = await prepareChatImageFile(file, undefined, limit);
        if (stale()) {
          if (prep.previewUrl) URL.revokeObjectURL(prep.previewUrl);
          return;
        }
        setStagedMedia(prep);
        mobileShowThread = true;
        workspaceEl.classList.add("mobile-thread-open");
        composerInputEl.focus();
      } catch (err: any) {
        if (!stale()) showRetryToast(err.message || String(err), err.retry, () => void run());
      }
    };
    await run();
  };

  /** A GIF chosen for the conversation `conv`, where the picker was opened: dropped if another one is open now. */
  const stageChatGif = async (pick: string | File, conv: string) => {
    if (activeConvKey() !== conv || composerInputEl.disabled) return;
    const busyText = t("Optimizing photo for Freenet…");
    if (typeof pick !== "string") return stageChatImage(pick, busyText, NSFW_SENSITIVE);
    if (!STOCK_GIF.test(pick)) {
      composerInputEl.value += (composerInputEl.value ? "\n" : "") + pick;
      composerInputEl.focus();
      composerInputEl.dispatchEvent(new Event("input", { bubbles: true }));
      return;
    }
    const mine = (chatImagePick = {});
    const stale = () => chatImagePick !== mine || activeConvKey() !== conv;
    try {
      const file = await stockGifFile(pick);
      if (!stale()) await stageChatImage(file, busyText, NSFW_BLOCK); // ours: the scanner rates harmless ones over 50%
    } catch (err: any) {
      if (!stale()) deps.showToast(t("Failed to process image: {error}", { error: err.message || String(err) }), "error");
    }
  };

  const finishVnoteRecord = async () => {
    if (!activeVnoteRec || vnoteFinishing) return;
    vnoteFinishing = true;
    const rec = activeVnoteRec;
    activeVnoteRec = null;
    try {
      const res = await rec.stop();
      resetVnoteUi();
      if (res && res.blob.size > 0) {
        await processAndSendVideoNote(res.blob, res.durationSec);
      }
    } catch (err: any) {
      resetVnoteUi();
      deps.showToast(err.message || String(err), "error");
    } finally {
      vnoteFinishing = false;
    }
  };

  const openVnoteRecorder = async (facing: "user" | "environment" = vnoteFacingMode) => {
    if (activeVnoteRec || vnoteStarting || voiceCtrl.isRecordingVoice() || composerInputEl.disabled || !activeConvKey()) return;
    vnoteFacingMode = facing;
    vnoteStarting = true;
    vnoteRecorderEl.hidden = false;
    vnoteRecStatusEl.textContent = t("Starting camera…");
    try {
      const session = await startVideoNoteRecording({
        facingMode: facing,
        maxSec: MAX_VNOTE_SEC,
        onTick: (sec, maxSec) => {
          vnoteRecTimerEl.textContent = `${formatMediaDuration(sec)} / ${formatMediaDuration(maxSec)}`;
          const pct = Math.min(100, Math.round((sec / maxSec) * 100));
          vnoteRecRingEl.value = pct;
          vnoteRecRingEl.setAttribute("value", String(pct));
          vnoteRecRingEl.style.setProperty("--value", String(pct));
        },
        onMaxReached: () => {
          void finishVnoteRecord();
        },
      });
      vnoteStarting = false;
      activeVnoteRec = session;
      vnotePreviewEl.srcObject = session.stream;
      vnotePreviewEl.play().catch(() => {});
      vnoteRecStatusEl.textContent = t("Recording circular video…");
    } catch (err: any) {
      vnoteStarting = false;
      resetVnoteUi();
      if (err?.code === "FALLBACK_CAPTURE") {
        deps.showToast(t("Camera blocked in sandbox — pick or record a video file"), "info");
        deps.markPickingFile?.(45000);
        fileVideoEl.value = "";
        fileVideoEl.click();
      } else {
        deps.showToast(err?.message || t("Could not start camera"), "error");
      }
    }
  };

  vnoteBtnEl.addEventListener("click", () => {
    if (!canCaptureVideoNote()) return;
    if (!canUseLiveMediaCapture()) {
      if (composerInputEl.disabled || uploadingMedia || !activeConvKey()) return;
      deps.markPickingFile?.(45000);
      fileVideoEl.value = "";
      fileVideoEl.click();
      return;
    }
    void openVnoteRecorder("user");
  });
  vnoteRecCancelBtn.addEventListener("click", () => cancelVnoteRec());
  vnoteRecSendBtn.addEventListener("click", () => void finishVnoteRecord());
  vnoteRecFlipBtn.addEventListener("click", () => {
    const next = vnoteFacingMode === "user" ? "environment" : "user";
    cancelVnoteRec();
    void openVnoteRecorder(next);
  });
  vnoteRecFileBtn.addEventListener("click", () => {
    cancelVnoteRec();
    deps.markPickingFile?.(45000);
    fileVideoEl.value = "";
    fileVideoEl.click();
  });

  fileVideoEl.addEventListener("change", async () => {
    deps.clearPickingFile?.(1500);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
    const f = fileVideoEl.files?.[0];
    if (!f) return;
    await processAndSendVideoNote(f);
  });
  fileVideoEl.addEventListener("cancel", () => {
    deps.clearPickingFile?.(1000);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
  });

  // File pickers
  fileImageEl.addEventListener("change", async () => {
    deps.clearPickingFile?.(1500);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
    const f = fileImageEl.files?.[0];
    if (f) await stageChatImage(f, t("Optimizing photo for Freenet…"));
  });
  fileImageEl.addEventListener("cancel", () => {
    deps.clearPickingFile?.(1000);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
  });

  fileAudioEl.addEventListener("change", async () => {
    deps.clearPickingFile?.(1500);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
    const f = fileAudioEl.files?.[0];
    if (!f) return;
    try {
      deps.showToast(t("Preparing audio file…"), "info");
      const prep = await prepareChatAudioFile(f, "audio");
      setStagedMedia(prep);
      mobileShowThread = true;
      workspaceEl.classList.add("mobile-thread-open");
      composerInputEl.focus();
    } catch (err: any) {
      deps.showToast(err.message || String(err), "error");
    }
  });
  fileAudioEl.addEventListener("cancel", () => {
    deps.clearPickingFile?.(1000);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
  });

  fileDocEl.addEventListener("change", async () => {
    deps.clearPickingFile?.(1500);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
    const f = fileDocEl.files?.[0];
    if (!f) return;
    try {
      deps.showToast(t("Preparing document file…"), "info");
      const prep = await prepareChatDocFile(f);
      setStagedMedia(prep);
      mobileShowThread = true;
      workspaceEl.classList.add("mobile-thread-open");
      composerInputEl.focus();
    } catch (err: any) {
      deps.showToast(err.message || String(err), "error");
    }
  });
  fileDocEl.addEventListener("cancel", () => {
    deps.clearPickingFile?.(1000);
    mobileShowThread = true;
    workspaceEl.classList.add("mobile-thread-open");
  });

  // Drag & drop support on composer
  const handleDropFiles = async (files: FileList | null) => {
    if (!files || !files.length) return;
    const file = files[0];
    try {
      if (file.type.startsWith("image/")) {
        await stageChatImage(file, t("Optimizing dropped photo…"));
      } else if (file.type.startsWith("audio/") || normalizeAudioMime(file.type, file.name)) {
        deps.showToast(t("Preparing dropped audio…"), "info");
        const prep = await prepareChatAudioFile(file, "audio");
        setStagedMedia(prep);
      } else if ((file.type.startsWith("video/") || normalizeVideoMime(file.type, file.name)) && file.size <= MAX_VNOTE_BYTES) {
        await processAndSendVideoNote(file);
      } else {
        deps.showToast(t("Preparing dropped file…"), "info");
        const prep = await prepareChatDocFile(file);
        setStagedMedia(prep);
      }
    } catch (err: any) {
      deps.showToast(err.message || String(err), "error");
    }
  };

  composerOuterEl.addEventListener("dragover", (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  composerOuterEl.addEventListener("drop", (e) => {
    e.preventDefault();
    e.stopPropagation();
    void handleDropFiles(e.dataTransfer?.files ?? null);
  });

  // Clipboard paste support on textarea
  composerInputEl.addEventListener("paste", async (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      if (items[i].type.startsWith("image/")) {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          await stageChatImage(file, t("Pasting photo…"));
          break;
        }
      } else if (items[i].kind === "file") {
        const file = items[i].getAsFile();
        if (file) {
          e.preventDefault();
          try {
            if (file.type.startsWith("audio/") || normalizeAudioMime(file.type, file.name)) {
              deps.showToast(t("Pasting audio…"), "info");
              const prep = await prepareChatAudioFile(file, "audio");
              setStagedMedia(prep);
            } else if ((file.type.startsWith("video/") || normalizeVideoMime(file.type, file.name)) && file.size <= MAX_VNOTE_BYTES) {
              await processAndSendVideoNote(file);
            } else {
              deps.showToast(t("Pasting file…"), "info");
              const prep = await prepareChatDocFile(file);
              setStagedMedia(prep);
            }
          } catch (err: any) {
            deps.showToast(err.message || String(err), "error");
          }
          break;
        }
      }
    }
  });

  // Click on chat photo to open Radica Lightbox
  messagesTrackEl.addEventListener("click", (e) => {
    const img = (e.target as HTMLElement).closest(".cm-img-wrap img") as HTMLImageElement | null;
    if (!img || !img.src) return;
    const box = document.createElement("div");
    box.className = "lightbox";
    box.setAttribute("role", "dialog");
    box.setAttribute("aria-modal", "true");
    box.setAttribute("aria-label", t("Photo"));
    box.innerHTML = `<img src="${safeUrl(img.src)}" alt="${t("Chat photo")}" />`;
    const close = () => {
      box.remove();
      document.removeEventListener("keydown", onKey);
    };
    const onKey = (ev: KeyboardEvent) => ev.key === "Escape" && close();
    box.addEventListener("click", close);
    document.addEventListener("keydown", onKey);
    document.body.appendChild(box);
  });

  // Attachment Popover Menu (100% real Freenet actions)
  rootEl.querySelector("#rm-btn-attach")?.addEventListener("click", (e) => {
    e.stopPropagation();
    const roomLinkBtn = rootEl.querySelector("#rm-attach-room-link") as HTMLElement | null;
    if (roomLinkBtn) {
      roomLinkBtn.style.display = deps.getAllPrivateRooms().length > 0 ? "flex" : "none";
    }
    const voiceBtn = attachMenuEl.querySelector<HTMLElement>('[data-attach="voice"]');
    if (voiceBtn) voiceBtn.style.display = canRecordVoice() ? "flex" : "none";
    const vnoteBtn = attachMenuEl.querySelector<HTMLElement>('[data-attach="vnote"]');
    if (vnoteBtn) vnoteBtn.style.display = canCaptureVideoNote() ? "flex" : "none";
    if (attachTranslateEl) {
      const hasText = composerInputEl.value.trim().length > 0;
      attachTranslateEl.classList.toggle("disabled", !hasText);
      attachTranslateEl.setAttribute("aria-disabled", String(!hasText));
      if (attachTranslateSel) attachTranslateSel.disabled = !hasText;
    }
    attachMenuEl.classList.toggle("open");
  });

  attachTranslateSel?.addEventListener("change", () => {
    attachMenuEl.classList.remove("open");
  });

  document.addEventListener("click", () => attachMenuEl.classList.remove("open"));

  attachMenuEl.addEventListener("click", async (e) => {
    e.stopPropagation();
    const btn = (e.target as HTMLElement).closest<HTMLElement>("[data-attach]");
    if (!btn) return;
    attachMenuEl.classList.remove("open");
    const kind = btn.dataset.attach;
    const identity = deps.getIdentity();
    if (!identity) return;

    if (kind === "image") {
      deps.markPickingFile?.(45000);
      fileImageEl.value = "";
      fileImageEl.click();
    } else if (kind === "gif") {
      const conv = activeConvKey();
      if (conv && !composerInputEl.disabled) openGifPicker({ getContract: deps.getContract, onSelect: (pick) => void stageChatGif(pick, conv) });
    } else if (kind === "audio") {
      deps.markPickingFile?.(45000);
      fileAudioEl.value = "";
      fileAudioEl.click();
    } else if (kind === "voice") {
      if (canRecordVoice()) void voiceCtrl.startPtt(true, null);
    } else if (kind === "vnote") {
      if (!canCaptureVideoNote()) return;
      if (!canUseLiveMediaCapture()) {
        if (composerInputEl.disabled || uploadingMedia || !activeConvKey()) return;
        deps.markPickingFile?.(45000);
        fileVideoEl.value = "";
        fileVideoEl.click();
      } else {
        void openVnoteRecorder("user");
      }
    } else if (kind === "file") {
      deps.markPickingFile?.(45000);
      fileDocEl.value = "";
      fileDocEl.click();
    } else if (kind === "mention") {
      composerInputEl.value += (composerInputEl.value && !composerInputEl.value.endsWith(" ") ? " " : "") + "@";
      composerInputEl.focus();
      composerInputEl.dispatchEvent(new Event("input", { bubbles: true }));
    } else if (kind === "my-key") {
      composerInputEl.value += (composerInputEl.value ? "\n" : "") + identity.pubkey;
      fitInput();
      composerInputEl.focus();
    } else if (kind === "room-link") {
      const st = deps.getActiveState();
      const targetRoom = st.privateRoom ?? deps.getAllPrivateRooms()[0];
      if (!targetRoom) {
        deps.showToast(t("You don't have any private rooms to share yet."), "warning");
        return;
      }
      const link = await deps.onGetInviteLink(targetRoom);
      if (link) {
        const rName = await freenet.getPrivateRoomDecryptedName(identity, targetRoom, true); // English: it is sent
        composerInputEl.value += (composerInputEl.value ? "\n" : "") + `Invite to "${rName}": ${link}`;
        fitInput();
        composerInputEl.focus();
      }
    } else if (kind === "poll") {
      if (!activeConvKey()) {
        deps.showToast(t("Select a conversation first."), "warning");
        return;
      }
      pollQuestionEl.value = "";
      pollOptionsEl.value = "";
      pollMultiEl.checked = false;
      pollModalEl.classList.add("open");
      setTimeout(() => pollQuestionEl.focus(), 30);
    }
  });

  // Safety Modal listeners
  inModals("#rm-safety-modal-close")?.addEventListener("click", () => safetyModalEl.classList.remove("open"));
  safetyModalEl.addEventListener("click", (e) => {
    if (e.target === safetyModalEl) safetyModalEl.classList.remove("open");
  });
  inModals("#rm-btn-copy-safety")?.addEventListener("click", async () => {
    const identity = deps.getIdentity();
    const target = safetyTarget();
    if (!identity || !target) return;
    const blocks = computeSafetyBlocks(identity.pubkey, target.material).join(" ");
    await navigator.clipboard.writeText(blocks);
    deps.showToast(t("Safety number copied to clipboard!"), "info");
  });
  markVerifiedBtnEl.addEventListener("click", () => {
    const target = safetyTarget();
    if (!target) return;
    const on = toggleVerified(target.id);
    safetyModalEl.classList.remove("open");
    renderHeader();
    if (drawerOpen) refreshDrawer();
    deps.showToast(on ? t("{name} marked as verified", { name: target.label }) : t("Verification removed"), "info");
  });

  bindNewChatEvents();

  // Disappearing messages timer toggle listener
  rootEl.querySelector("#rm-btn-ttl-selector")?.addEventListener("click", () => {
    const st = deps.getActiveState();
    if (!st.peer || !st.isSecret) return;
    const openId = deps.openRoomId();
    if (!openId) return;
    const nextPreset = { seconds: nextTtl(freenet.getSecretChatTTL(openId)), label: "" };
    nextPreset.label = formatTtlLabel(nextPreset.seconds);
    freenet.setSecretChatTTL(openId, nextPreset.seconds);
    const ttlBtnEl = rootEl.querySelector("#rm-btn-ttl-selector");
    if (ttlBtnEl) ttlBtnEl.innerHTML = `${renderIcon("clock", { size: 12 })} <span>${escapeHtml(nextPreset.label)}</span>`;
    setSecretSubtitle(deps.getActiveState().peer, nextPreset.label);
    const bannerTtl = rootEl.querySelector("#rm-secret-banner-ttl");
    if (bannerTtl) bannerTtl.textContent = nextPreset.label;
    deps.showToast(t("Disappearing messages set to {ttl}", { ttl: nextPreset.label }), "info");
    void refreshInbox(true, true);
  });


  // Typing indicator broadcast and listener
  composerInputEl.addEventListener("input", () => {
    const openId = deps.openRoomId();
    if (openId) deps.conversation.localTyping(openId);
  });

  deps.conversation.onTypingChange((roomId) => {
    if (roomId !== deps.openRoomId()) return;
    const typingBar = rootEl.querySelector("#rm-typing-bar") as HTMLElement | null;
    const typingText = rootEl.querySelector("#rm-typing-text") as HTMLElement | null;
    if (!typingBar || !typingText) return;
    const typers = deps.conversation.typersIn(roomId);
    typingText.textContent = typers.length ? t("{names} is typing", { names: typers.map((s) => deps.getAuthorDisplayName(s)).join(", ") }) : "";
    typingBar.style.display = typers.length ? "flex" : "none";
  });

  // FreePolls Creator Modal listeners
  const closePollModal = () => pollModalEl.classList.remove("open");
  inModals("#rm-poll-close")?.addEventListener("click", closePollModal);
  inModals("#rm-poll-cancel")?.addEventListener("click", closePollModal);
  pollModalEl.addEventListener("click", (e) => {
    if (e.target === pollModalEl) closePollModal();
  });
  pollSubmitBtnEl.addEventListener("click", async () => {
    const question = pollQuestionEl.value.trim();
    const options = [...new Set(pollOptionsEl.value.split("\n").map((o) => o.trim()).filter(Boolean))].slice(0, 20);
    if (!question || options.length < 2) {
      deps.showToast(t("Enter a question and at least two options (one per line)."), "warning");
      return;
    }
    pollSubmitBtnEl.disabled = true;
    pollSubmitBtnEl.textContent = t("Publishing to node…");
    try {
      const link = await deps.onCreatePollLink(question, options, pollMultiEl.checked);
      closePollModal();
      await deps.onSendMessage(`[Poll] ${question}\n${link}`);
    } catch (err: any) {
      deps.showToast(t("Could not create poll: {error}", { error: err.message || err }), "error");
    } finally {
      pollSubmitBtnEl.disabled = false;
      pollSubmitBtnEl.textContent = t("Publish & Send");
    }
  });

  let lastViewportHeight = typeof window !== "undefined" ? (window.visualViewport?.height ?? window.innerHeight) : 0;
  function onViewportResize(nextHeight: number) {
    const prev = lastViewportHeight;
    lastViewportHeight = nextHeight;
    if (!isVisible() || prev <= 0) return;
    const delta = prev - nextHeight;
    if (delta > 24) {
      const distFromBottom = messagesScrollerEl.scrollHeight - messagesScrollerEl.scrollTop - messagesScrollerEl.clientHeight;
      if (document.activeElement === composerInputEl || distFromBottom < delta + 120) {
        messagesScrollerEl.scrollTop = Math.min(messagesScrollerEl.scrollHeight, messagesScrollerEl.scrollTop + delta);
      }
    }
  }

  return {
    composerInputEl,
    refreshInbox,
    refreshPresence,
    renderThread,
    refreshDrawer: () => {
      if (drawerOpen) refreshDrawer();
    },
    renderReplyBanner,
    updateStatusBanner,
    onViewportResize,
    hasBurnCountdowns: () => hasRenderedBurnTags,
    showInboxOnMobileIfEmpty: () => {
      if (!activeConvKey()) {
        mobileShowThread = false;
        workspaceEl.classList.remove("mobile-thread-open");
        clearInboxRowFocus();
      } else {
        workspaceEl.classList.toggle("mobile-thread-open", mobileShowThread);
        if (!mobileShowThread) clearInboxRowFocus();
      }
      syncMiniPlayerSlot();
    },
    openThreadOnMobile: () => {
      mobileShowThread = true;
      workspaceEl.classList.add("mobile-thread-open");
      messagesScrollerEl.scrollTop = messagesScrollerEl.scrollHeight;
      syncMiniPlayerSlot();
    },
    /** Phones: back to the conversations list (the thread stays selected). */
    showInboxOnMobile: () => {
      mobileShowThread = false;
      workspaceEl.classList.remove("mobile-thread-open");
      clearInboxRowFocus();
      syncMiniPlayerSlot();
    },
    isThreadVisible,
    isThreadOpenOnMobile: () => workspaceEl.classList.contains("mobile-thread-open") && getComputedStyle(workspaceEl.querySelector(".rm-inbox")!).display === "none",
    /** Peel one mobile overlay/drawer/thread layer inside Messenger chat; returns true if handled. */
    stepBackOnMobile: (): boolean => {
      if (deps.isPickingFile?.()) return false;
      if (pollModalEl.classList.contains("open")) {
        pollModalEl.classList.remove("open");
        return true;
      }
      if (newChatModalEl.classList.contains("open")) {
        newChatModalEl.classList.remove("open");
        return true;
      }
      if (safetyModalEl.classList.contains("open")) {
        safetyModalEl.classList.remove("open");
        return true;
      }
      if (drawerOpen) {
        setDrawer(false);
        return true;
      }
      if (attachMenuEl.classList.contains("open") || rootEl.querySelector(".rm-react-picker")) {
        attachMenuEl.classList.remove("open");
        closeReactPicker();
        return true;
      }
      if (workspaceEl.classList.contains("mobile-thread-open") && getComputedStyle(workspaceEl.querySelector(".rm-inbox")!).display === "none") {
        mobileShowThread = false;
        workspaceEl.classList.remove("mobile-thread-open");
        clearInboxRowFocus();
        syncMiniPlayerSlot();
        return true;
      }
      return false;
    },
    openSafetyModal: () => openSafetyModal(),
    openNewChatModal: (preferSecret = false) => {
      openNewChatModal();
      if (preferSecret) setNewChatSearch(true);
      if (preferSecret) {
        const secretBtn = newChatModalEl.querySelector("#rm-new-chat-secret-go") as HTMLElement | null;
        if (secretBtn) secretBtn.style.boxShadow = "0 0 0 2px #10b981";
      } else {
        const secretBtn = newChatModalEl.querySelector("#rm-new-chat-secret-go") as HTMLElement | null;
        if (secretBtn) secretBtn.style.boxShadow = "";
      }
    },
    openPollModal: () => {
      pollQuestionEl.value = "";
      pollOptionsEl.value = "";
      pollMultiEl.checked = false;
      pollModalEl.classList.add("open");
      setTimeout(() => pollQuestionEl.focus(), 30);
    },
    cancelActiveRecording,
    onVoiceEnded: (endedHash: string) => voiceCtrl.onVoiceEnded(endedHash),
  };
}
