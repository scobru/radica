// Messenger room info drawer (moved from messengerChat.ts, TASK-050).
import { RADICA_MAINTAINER, type ChatMessage, type PrivateRoom, type UserIdentity } from "./types.ts";
import { fileExtensionIcon, fillChatMedia, formatBytes, formatMediaDuration, parseChatMedia } from "./chatMedia.ts";
import { escapeHtml, safeUrl } from "./html.ts";
import { renderIcon } from "./icons.ts";
import { GARDENER_PK, isRoomBridged, BRIDGE_NOTICE, makeMonogram, formatClock } from "./messengerFormat.ts";
import { withBusy } from "./busy.ts";
import { confirmDialog, promptDialog, showRetryToast } from "./dialogs.ts";
import { compressAvatarFile, generateDefaultAvatar } from "./avatar.ts";
import { renderChatText } from "./caption.ts";
import { computeSafetyBlocks } from "./messengerLogic.ts";
import { analyzeTextContent, checkUploadImage, maskProfanity } from "./moderation.ts";
import { ROOM_DESCRIPTION_MAX } from "./privateRooms.ts";
import { bridgeDisplayName, isBridgeSender, NET_NAMES } from "./bridge.ts";
import { freenet } from "./freenet.ts";
import type { MessengerDeps } from "./messengerChat.ts";
import { t, tn } from "./i18n.ts";

export function renderSharedMediaDrawerSection(messages: ChatMessage[]): string {
    const photos: { msgId: string; item: any }[] = [];
    const files: { msgId: string; item: any; sender: string; ts: number }[] = [];
    const audios: { msgId: string; item: any; sender: string; ts: number }[] = [];
    const links: { msgId: string; url: string; sender: string; ts: number }[] = [];

    const urlRegex = /(?:https?:\/\/|freenet:)[^\s<>"'`]+/gi;

    for (const m of messages) {
      const { items, caption } = parseChatMedia(m.text);
      for (const item of items) {
        if (item.kind === "img" || item.kind === "vnote") {
          photos.push({ msgId: m.id, item });
        } else if (item.kind === "file") {
          files.push({ msgId: m.id, item, sender: m.sender, ts: m.timestamp });
        } else if (item.kind === "audio" || item.kind === "voice") {
          audios.push({ msgId: m.id, item, sender: m.sender, ts: m.timestamp });
        }
      }
      const textToScan = caption || m.text;
      const matches = textToScan.match(urlRegex);
      if (matches) {
        for (const u of matches) {
          links.push({ msgId: m.id, url: u, sender: m.sender, ts: m.timestamp });
        }
      }
    }

    const total = photos.length + files.length + audios.length + links.length;
    if (total === 0) {
      return `
        <div class="rm-drawer-section">
          <h4>${t("Shared Content")}</h4>
          <div style="font-size: 0.78rem; color: var(--rm-text-muted); padding: 4px 0;">${t("No shared photos, files, or links yet.")}</div>
        </div>
      `;
    }

    let photosHtml = "";
    if (photos.length > 0) {
      photosHtml = `<div class="rm-shared-photos-grid">
        ${photos
          .map((p) => {
            if (p.item.kind === "vnote") {
              if (p.item.posterHash) {
                return `
          <div class="cm-card cm-card-img rm-shared-photo-item rm-shared-vnote-item" data-jump-msg="${escapeHtml(p.msgId)}" data-cm-kind="img" data-cm-hash="${escapeHtml(p.item.posterHash)}" data-cm-key="${escapeHtml(p.item.keyHex)}" data-cm-mime="image/jpeg" title="${t("Jump to video message in chat")}">
            <div class="cm-img-wrap"><div class="cm-img-status">${t("Decrypting…")}</div></div>
            <span class="rm-shared-vnote-tag">${renderIcon("video", { size: 11, className: "icon-xs" })} <span>${escapeHtml(formatMediaDuration(p.item.durationSec))}</span></span>
          </div>
        `;
              }
              return `
          <div class="rm-shared-photo-item rm-shared-vnote-placeholder" data-jump-msg="${escapeHtml(p.msgId)}" title="${t("Jump to video message in chat")}">
            ${renderIcon("video", { size: 22 })}
            <span class="rm-shared-vnote-tag">${escapeHtml(formatMediaDuration(p.item.durationSec))}</span>
          </div>
        `;
            }
            return `
          <div class="cm-card cm-card-img rm-shared-photo-item" data-jump-msg="${escapeHtml(p.msgId)}" data-cm-kind="img" data-cm-hash="${escapeHtml(p.item.hash)}" data-cm-key="${escapeHtml(p.item.keyHex)}" data-cm-mime="${escapeHtml(p.item.mime || "image/jpeg")}" title="${t("Jump to photo in chat")}">
            <div class="cm-img-wrap"><div class="cm-img-status">${t("Decrypting…")}</div></div>
          </div>
        `;
          })
          .join("")}
      </div>`;
    } else {
      photosHtml = `<div class="rm-shared-empty">${t("No photos shared in this chat.")}</div>`;
    }

    let filesHtml = "";
    if (files.length > 0) {
      filesHtml = `<div class="rm-shared-files-list">
        ${files
          .map((f) => {
            const icon = fileExtensionIcon(f.item.filename);
            const name = f.item.filename || t("Attachment");
            const sz = formatBytes(f.item.sizeBytes);
            return `
            <div class="rm-shared-file-row" data-jump-msg="${escapeHtml(f.msgId)}" title="${t("Jump to message")}">
              <span class="rm-shared-file-icon">${icon}</span>
              <div class="rm-shared-file-meta">
                <span class="rm-shared-file-name">${escapeHtml(name)}</span>
                <span class="rm-shared-file-sub">${escapeHtml(sz)} · ${escapeHtml(formatClock(f.ts))}</span>
              </div>
              <button type="button" class="rm-mini-act" title="${t("Go to message")}">${renderIcon("arrowRight", { size: 12 })}</button>
            </div>
          `;
          })
          .join("")}
      </div>`;
    } else {
      filesHtml = `<div class="rm-shared-empty">${t("No files shared in this chat.")}</div>`;
    }

    let audioHtml = "";
    if (audios.length > 0) {
      audioHtml = `<div class="rm-shared-files-list">
        ${audios
          .map((a) => {
            const name = a.item.kind === "voice" ? t("Voice message") : (a.item.filename || t("Audio memo"));
            const dur = a.item.durationSec ? formatMediaDuration(a.item.durationSec) : "";
            const sz = formatBytes(a.item.sizeBytes);
            return `
            <div class="rm-shared-file-row" data-jump-msg="${escapeHtml(a.msgId)}" title="${t("Jump to message")}">
              <span class="rm-shared-file-icon">${renderIcon("music", { size: 16 })}</span>
              <div class="rm-shared-file-meta">
                <span class="rm-shared-file-name">${escapeHtml(name)}</span>
                <span class="rm-shared-file-sub">${dur ? `${dur} · ` : ""}${escapeHtml(sz)} · ${escapeHtml(formatClock(a.ts))}</span>
              </div>
              <button type="button" class="rm-mini-act" title="${t("Go to message")}">${renderIcon("arrowRight", { size: 12 })}</button>
            </div>
          `;
          })
          .join("")}
      </div>`;
    } else {
      audioHtml = `<div class="rm-shared-empty">${t("No audio or voice memos shared in this chat.")}</div>`;
    }

    let linksHtml = "";
    if (links.length > 0) {
      linksHtml = `<div class="rm-shared-files-list">
        ${links
          .map((l) => {
            let domain = "";
            try {
              domain = new URL(l.url).hostname;
            } catch {
              domain = l.url.startsWith("freenet:") ? t("Freenet Contract") : t("Link");
            }
            return `
            <div class="rm-shared-file-row" data-jump-msg="${escapeHtml(l.msgId)}" title="${t("Jump to message")}">
              <span class="rm-shared-file-icon">${renderIcon("link", { size: 16 })}</span>
              <div class="rm-shared-file-meta">
                <a href="${safeUrl(l.url)}" target="_blank" rel="noopener noreferrer" class="rm-shared-link-url" onclick="event.stopPropagation();">${escapeHtml(l.url)}</a>
                <span class="rm-shared-file-sub">${escapeHtml(domain)} · ${escapeHtml(formatClock(l.ts))}</span>
              </div>
              <button type="button" class="rm-mini-act" title="${t("Go to message")}">${renderIcon("arrowRight", { size: 12 })}</button>
            </div>
          `;
          })
          .join("")}
      </div>`;
    } else {
      linksHtml = `<div class="rm-shared-empty">${t("No links shared in this chat.")}</div>`;
    }

    return `
      <div class="rm-drawer-section rm-shared-media-section">
        <h4>${t("Shared Content")}</h4>
        <div class="rm-media-tabs">
          <button type="button" class="rm-media-tab-btn active" data-media-tab="media">${t("Media ({n})", { n: photos.length })}</button>
          <button type="button" class="rm-media-tab-btn" data-media-tab="files">${t("Files ({n})", { n: files.length })}</button>
          <button type="button" class="rm-media-tab-btn" data-media-tab="audio">${t("Audio ({n})", { n: audios.length })}</button>
          <button type="button" class="rm-media-tab-btn" data-media-tab="links">${t("Links ({n})", { n: links.length })}</button>
        </div>
        <div class="rm-media-tab-pane" data-media-pane="media">${photosHtml}</div>
        <div class="rm-media-tab-pane" data-media-pane="files" style="display:none;">${filesHtml}</div>
        <div class="rm-media-tab-pane" data-media-pane="audio" style="display:none;">${audioHtml}</div>
        <div class="rm-media-tab-pane" data-media-pane="links" style="display:none;">${linksHtml}</div>
      </div>
    `;
  }

export interface DrawerCtx {
  deps: MessengerDeps;
  NOTES_NAME: string;
  drawerContentEl: HTMLElement;
  drawerHeaderLabelEl: HTMLElement;
  messagesTrackEl: HTMLElement;
  isVisible: () => boolean;
  activeConvKey: () => string | null;
  pinnedSet: () => Set<string>;
  togglePinned: (convKey: string) => boolean;
  verifiedSet: () => Set<string>;
  safetyTarget: () => { id: string; material: string; label: string } | null;
  sharedSpacesWithPeer: (peerPk: string) => string[];
  peerHandleOrPersona: (pk: string) => string;
  roomNameCache: Map<string, string>;
  refreshInbox: (skipHydrate?: boolean, immediate?: boolean) => Promise<void>;
  openSafetyModal: () => void;
  setDrawer: (open: boolean) => void;
  S: { readonly drawerOpen: boolean };
}

export function createDrawer(ctx: DrawerCtx): { refreshDrawer: () => void; bindEvents: () => void } {
  let groupImagePick: File | null = null; // the file being checked; null once the group image is removed
  const { deps, NOTES_NAME, drawerContentEl, drawerHeaderLabelEl, messagesTrackEl, isVisible, activeConvKey, pinnedSet, togglePinned, verifiedSet, safetyTarget, sharedSpacesWithPeer, peerHandleOrPersona, roomNameCache, refreshInbox, openSafetyModal, setDrawer, S } = ctx;

  /** Group description being edited inline (survives drawer re-renders). */
  let descEdit: { roomId: string; text: string } | null = null;

  // Linked accounts (TASK-162). Both survive drawer re-renders; the code exists only here, it is never stored.
  let linkForm: { roomId: string; bridge: string; badge: boolean; user: boolean } | null = null;
  const linkCodeOf = new Map<string, { line: string; exp: number }>(); // `<room>|<bridge>` → the code to paste
  let linkTimer: ReturnType<typeof setTimeout> | undefined;
  let linkBusy = false; // a re-render replaces a busy button

  /** One row per bridge of the room that supports linking; "" when none does. */
  function linkedAccountsHtml(identity: UserIdentity, room: PrivateRoom): string {
    clearTimeout(linkTimer);
    const accounts = freenet.bridgeAccounts(identity, room);
    if (!accounts.length || room.river || room.is_channel) return "";
    const nextExp = Math.min(...accounts.filter((a) => a.state === "waiting").map((a) => a.exp));
    if (Number.isFinite(nextExp)) linkTimer = setTimeout(() => refreshDrawer(), Math.max(0, nextExp - Date.now()) + 500);

    const rows = accounts.map(({ bridge, net, pinned, state, exp }) => {
      const network = NET_NAMES[net];
      const id = `data-bridge="${escapeHtml(bridge)}"`;
      const form = linkForm?.roomId === room.id && linkForm.bridge === bridge ? linkForm : null;
      const code = linkCodeOf.get(`${room.id}|${bridge}`);
      const btn = (act: string, label: string, cls = "") => `<button type="button" class="rm-link-btn ${cls}" data-link-act="${act}" ${id}>${label}</button>`;
      let status = t("Not linked");
      let body = "";
      if (state === "linked") {
        status = t("Linked");
        body = `<p>${t("What you write on {network} shows here with your Radica name and picture.", { network })}</p>
          <div class="rm-link-actions">${btn("unlink", t("Unlink"), "danger")}</div>`;
      } else if (form) {
        const choice = (key: "badge" | "user", label: string, note: string) =>
          `<label class="rm-link-choice"><input type="checkbox" data-link-choice="${key}" ${form[key] ? "checked" : ""} ${key === "user" && !form.badge ? "disabled" : ""} /><span>${label}<small>${note}</small></span></label>`;
        body = `<p>${t("What you write on {network} will show here with your Radica name and picture, always marked via {network}.", { network })}</p>
          <p>${t("<b>Who can see the link</b>: members, former members, people with an invite link, and everyone if the group is listed in Rooms.")}</p>
          <p>${t("<b>The code</b>: you will send one line in the bridged {network} group. People there see it, and the bridge answers with both your names. Send it only in that group, and never send a code that someone else gives you.", { network })}</p>
          <p>${t("You can unlink at any time, but signed records already on the network cannot surely be erased.")}</p>
          ${
            pinned
              ? choice("badge", t("Show a {network} badge on my Radica profile", { network }), t("Public: everyone sees that you have a {network} account.", { network })) +
                choice("user", t("Show my {network} username too", { network }), t("Public, in clear, also in this group's record."))
              : ""
          }
          <div class="rm-link-actions">${btn("cancel-form", t("Cancel"))}${btn("start", t("Get my code"), "primary")}</div>`;
      } else if (state === "waiting") {
        status = t("Waiting until {time}", { time: formatClock(exp) });
        // the code of an older request does not work any more
        body =
          code?.exp === exp
            ? `<p>${t("Send this line from your {network} account in the bridged group, and nowhere else. It works once.", { network })}</p>
              <code class="rm-link-code">${escapeHtml(code.line)}</code>
              <div class="rm-link-actions">${btn("unlink-now", t("Cancel request"))}${btn("copy", `${renderIcon("copy", { size: 12 })} ${t("Copy line")}`, "primary")}</div>`
            : `<p>${t("You asked for a code, but it is shown only once, where you asked for it. If you no longer have it, get a new one.")}</p>
              <div class="rm-link-actions">${btn("unlink-now", t("Cancel request"))}${btn("form", t("Get a new code"), "primary")}</div>`;
      } else {
        if (state === "expired") {
          status = t("Code expired");
          body = `<p>${t("The code was not used in time: nothing is linked.")}</p>`;
        }
        body += `<div class="rm-link-actions">${btn("form", state === "expired" ? t("Get a new code") : t("Link my {network} account", { network }), "primary")}</div>`;
      }
      return `<div class="rm-link-card" ${id}>
        <div class="rm-link-head">${renderIcon(net, { size: 16 })}<strong>${network}</strong><span class="rm-link-status ${state}" role="status">${status}</span></div>
        ${body}
      </div>`;
    });
    return `<div class="rm-drawer-section rm-linked-accounts"><h4>${t("Linked accounts")}</h4>${rows.join("")}</div>`;
  }

  async function onLinkAction(btn: HTMLElement, identity: UserIdentity, room: PrivateRoom): Promise<void> {
    const bridge = btn.dataset.bridge!;
    const net = freenet.bridgeAccounts(identity, room).find((a) => a.bridge === bridge)?.net;
    if (!net || linkBusy) return;
    const network = NET_NAMES[net];
    const key = `${room.id}|${bridge}`;
    /** Redraw, then put the focus on what comes next: the pressed button is gone. */
    const redraw = (next: string) => {
      refreshDrawer();
      drawerContentEl.querySelector<HTMLElement>(`.rm-link-card[data-bridge="${CSS.escape(bridge)}"] ${next}`)?.focus();
    };
    const act = btn.dataset.linkAct;
    if (act === "form") {
      linkForm = { roomId: room.id, bridge, badge: false, user: false };
      return redraw("[data-link-choice], [data-link-act]");
    }
    if (act === "cancel-form") {
      linkForm = null;
      return redraw("[data-link-act]");
    }
    if (act === "copy") {
      try {
        await navigator.clipboard.writeText(linkCodeOf.get(key)?.line ?? "");
        deps.showToast(t("Copied: now send it in the {network} group", { network }), "info");
      } catch {
        deps.showToast(t("Could not copy: select the line and copy it by hand"), "error");
      }
      return;
    }
    if (
      act === "unlink" &&
      !(await confirmDialog(
        t("Unlink your {network} account?\n\nYour messages, older ones too, go back to your {network} name, and the badge this link gave leaves your profile. Signed records already on the network cannot surely be erased.", { network }),
        { okLabel: t("Unlink"), danger: true },
      ))
    )
      return;
    linkBusy = true;
    try {
      if (act === "start") {
        const { badge, user } = linkForm ?? { badge: false, user: false };
        linkCodeOf.set(key, await withBusy(btn, t("Preparing…"), () => freenet.startBridgeLink(identity, room, bridge, { badge, user: badge && user })));
        linkForm = null;
      } else {
        await withBusy(btn, t("Unlinking…"), () => freenet.unlinkBridge(identity, room, bridge));
        linkCodeOf.delete(key);
      }
    } catch (err: any) {
      const error = err.message || err;
      deps.showToast(act === "start" ? t("Could not start the link: {error}", { error }) : t("Could not unlink: {error}", { error }), "error");
    } finally {
      linkBusy = false;
    }
    redraw(act === "start" ? ".primary" : "[data-link-act]");
  }

  async function fillRoomDescription(identity: UserIdentity, room: PrivateRoom, canEdit: boolean): Promise<void> {
    const el = drawerContentEl.querySelector<HTMLElement>(".rm-drawer-desc");
    if (!el) return;
    if (descEdit?.roomId === room.id) {
      el.innerHTML = `
        <textarea class="rm-desc-input" rows="4" maxlength="${ROOM_DESCRIPTION_MAX}" aria-label="${t("Group description")}" placeholder="${t("What is this group about? Links are clickable.")}"></textarea>
        <div class="rm-desc-actions">
          <span class="rm-desc-count" aria-live="polite"></span>
          <button type="button" class="rm-mini-act" data-desc-cancel="1">${t("Cancel")}</button>
          <button type="button" class="rm-mini-act primary" data-desc-save="1">${t("Save")}</button>
        </div>`;
      const ta = el.querySelector("textarea")!;
      const count = el.querySelector<HTMLElement>(".rm-desc-count")!;
      const sync = () => {
        if (descEdit) descEdit.text = ta.value;
        count.textContent = `${ta.value.length}/${ROOM_DESCRIPTION_MAX}`;
      };
      ta.value = descEdit.text;
      sync();
      ta.addEventListener("input", sync);
      ta.focus();
      return;
    }
    const d = await freenet.getRoomDescription(identity, room);
    if (!el.isConnected) return;
    const shown = d && !deps.isRoomContentHidden?.(room, d.by, d.id) ? d : null;
    const editBtn = canEdit ? `<button type="button" class="rm-mini-act" data-desc-edit="1">${shown ? t("Edit") : t("Add description")}</button>` : "";
    if (!shown) {
      el.innerHTML = editBtn ? `<div class="rm-desc-actions">${editBtn}</div>` : "";
      return;
    }
    const text = (deps.maskBadWords?.() ?? true) ? maskProfanity(shown.text) : shown.text;
    const by = escapeHtml(shown.by);
    const mod =
      shown.by !== identity.pubkey
        ? `${deps.onReportMessage ? `<button type="button" class="rm-mini-act" data-desc-report="${escapeHtml(shown.id)}" data-sender="${by}" aria-label="${t("Report group description")}">${t("Report")}</button>` : ""}
           ${deps.onHideAuthor ? `<button type="button" class="rm-mini-act" data-desc-hide="${by}" aria-label="${t("Hide the author of the group description")}">${t("Hide author")}</button>` : ""}`
        : "";
    el.innerHTML = `<div class="rm-desc-text">${renderChatText(text, deps.getAuthorDisplayName)}</div><div class="rm-desc-actions">${editBtn}${mod}</div>`;
  }

  function refreshDrawer() {
    if (!S.drawerOpen || !isVisible()) return;
    const identity = deps.getIdentity();
    if (!identity) return;
    const me = identity.pubkey;
    const st = deps.getActiveState();
    const curKey = activeConvKey();
    if (!curKey) {
      drawerHeaderLabelEl.textContent = t("Details");
      drawerContentEl.innerHTML = `<div style="padding: 18px; font-size: 0.82rem; color: var(--rm-text-muted);">${t("Select a conversation to view details and members.")}</div>`;
      return;
    }

    const isPinned = pinnedSet().has(curKey);
    const verified = verifiedSet();
    const sTarget = safetyTarget();
    const safetyPreview = sTarget ? computeSafetyBlocks(me, sTarget.material).slice(0, 4).join(" ") + " ••••" : "";

    if (st.peer) {
      const pk = st.peer;
      const isBlocked = deps.isPeerBlocked ? deps.isPeerBlocked(pk) : freenet.blockedBy(me).has(pk);
      const name = deps.getAuthorDisplayName(pk);
      const avatar = deps.getAuthorAvatarUrl(pk);
      const fallback = generateDefaultAvatar(pk);
      const shared = sharedSpacesWithPeer(pk);
      const isVer = verified.has(`dm:${pk}`);

      if (pk === me && !st.isSecret) {
        drawerHeaderLabelEl.textContent = t(NOTES_NAME);
        drawerContentEl.innerHTML = `
          <div class="rm-drawer-hero">
            <div class="rm-room-monogram priv" style="width:72px;height:72px;margin:0 auto 8px;">${renderIcon("bookmark", { size: 30 })}</div>
            <div class="rm-drawer-name">${t(NOTES_NAME)}</div>
            <div class="rm-drawer-handle">${t("Only you · encrypted to your own devices")}</div>
          </div>
          ${renderSharedMediaDrawerSection(st.shownMessages)}
          <div class="rm-drawer-section" style="border-bottom:none;">
            <button type="button" class="rm-link-btn" data-wipe-notes="1" style="width:100%;justify-content:center;color:var(--rm-danger);border-color:var(--rm-danger-soft);background:var(--rm-danger-soft);">
              ${renderIcon("trash2", { size: 14, className: "icon-xs" })} ${t("Wipe all notes")}
            </button>
          </div>
        `;
        fillChatMedia(drawerContentEl, (h) => freenet.getMedia(h));
        return;
      }
      drawerHeaderLabelEl.textContent = t("Contact Info");
      drawerContentEl.innerHTML = `
        <div class="rm-drawer-hero">
          <img src="${safeUrl(avatar) || fallback}" alt="${escapeHtml(name)}" onerror="this.onerror=null;this.src='${fallback}'" />
          <div class="rm-drawer-name">${escapeHtml(name)}</div>
          <div class="rm-drawer-handle">${escapeHtml(peerHandleOrPersona(pk))}</div>
          <div class="rm-quick-tiles">
            <button type="button" class="rm-tile-btn" data-open-profile="${escapeHtml(pk)}">${renderIcon("user", { size: 18 })}<span>${t("Profile")}</span></button>
            <button type="button" class="rm-tile-btn" data-toggle-pin="${escapeHtml(curKey)}">
              ${renderIcon("pin", { size: 18 })}<span>${isPinned ? t("Pinned") : t("Pin")}</span>
            </button>
            <button type="button" class="rm-tile-btn" data-clear-chat="1">
              ${renderIcon("trash2", { size: 18 })}<span>${t("Clear")}</span>
            </button>
          </div>
        </div>

        <div class="rm-drawer-section">
          <h4>${t("E2EE Session Security")}</h4>
          <div class="rm-safety-card">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <strong>${st.isSecret ? "Double Ratchet + ML-KEM-768" : "X25519 + AES-256-GCM"}</strong>
              <span style="color:var(--rm-online);font-weight:700;font-size:0.72rem;display:inline-flex;align-items:center;gap:3px;">${isVer ? renderIcon("check", { size: 11, className: "icon-xs" }) + " " + t("Verified") : t("Active")}</span>
            </div>
            <div class="rm-safety-code">${escapeHtml(safetyPreview)}</div>
            <button type="button" class="rm-link-btn" style="align-self:flex-start;" id="rm-drawer-verify-btn">${t("Verify full safety number")}</button>
            ${st.isSecret && pk !== me ? `<button type="button" class="rm-link-btn" style="align-self:flex-start;" data-reset-secret-session="${escapeHtml(pk)}">${t("Reset Secret session")}</button>` : ""}
          </div>
        </div>

        <div class="rm-drawer-section">
          <h4>${t("Full Public Key")}</h4>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;background:var(--rm-bg-subtle);padding:8px 10px;border-radius:10px;">
            <code style="font-size:0.68rem;word-break:break-all;color:var(--rm-text-secondary);">${escapeHtml(pk)}</code>
            <button type="button" class="rm-mini-act" data-copy-pk="${escapeHtml(pk)}">${t("Copy")}</button>
          </div>
        </div>

        ${
          shared.length > 0
            ? `<div class="rm-drawer-section">
                <h4>${t("Shared Rooms & Communities")}</h4>
                <div style="display:flex;flex-wrap:wrap;gap:6px;">
                  ${shared.map((s) => `<span class="rm-link-btn" style="cursor:default;">${escapeHtml(s)}</span>`).join("")}
                </div>
              </div>`
            : ""
        }

        ${renderSharedMediaDrawerSection(st.shownMessages)}

        <div class="rm-drawer-section" style="border-bottom:none; display:flex; flex-direction:column; gap:8px;">
          <button type="button" class="rm-link-btn" data-block-peer="${escapeHtml(pk)}" style="width:100%;justify-content:center;color:var(--rm-danger);border-color:var(--rm-danger-soft);background:var(--rm-danger-soft);">
            ${isBlocked ? t("Unblock contact") : `${renderIcon("ban", { size: 13, className: "icon-xs" })} ${t("Block contact")}`}
          </button>
          <button type="button" class="rm-link-btn" data-remove-peer="${escapeHtml(pk)}" style="width:100%;justify-content:center;color:var(--rm-text-muted);border-color:var(--rm-border-subtle);background:transparent;">
            ${t("Remove from recent chats")}
          </button>
        </div>
      `;
      fillChatMedia(drawerContentEl, (h) => freenet.getMedia(h));
      return;
    }

    if (st.privateRoom) {
      const room = st.privateRoom;
      const name = roomNameCache.get(room.id) || t("Private Room");
      const members = [...new Set(room.members)];
      const creator = room.creator;
      const roomMods = room.moderators ?? [];
      const isRoomCreator = me === creator;
      const iAmRoomMod = roomMods.includes(me);
      const isOwnerOrMod = isRoomCreator || iAmRoomMod;
      const isVer = verified.has(`priv:${room.id}`);

      const isChannel = !!room.is_channel;
      const isRadicaOwner = me.toLowerCase() === RADICA_MAINTAINER.toLowerCase();
      const gardenerInMembers = !!GARDENER_PK && members.some((m) => m.toLowerCase() === GARDENER_PK);
      const hasGardener = gardenerInMembers && roomMods.some((m) => m.toLowerCase() === GARDENER_PK);
      drawerHeaderLabelEl.textContent = isChannel ? t("Broadcast Channel Info") : t("E2EE Group Info");
      const memberRows = members
        .map((mPk) => {
          const isCreator = mPk === creator;
          const isYou = mPk === me;
          const isMod = roomMods.includes(mPk);
          const isGardenerRow = !!GARDENER_PK && mPk.toLowerCase() === GARDENER_PK;
          const isBridgeRow = isBridgeSender(room, mPk);
          const canKick = !isBridgeRow && !isYou && !isCreator && (isRoomCreator || (iAmRoomMod && (!isMod || isGardenerRow)));
          const mName = bridgeDisplayName(room, mPk, deps.getAuthorDisplayName(mPk));
          const mAvatar = deps.getAuthorAvatarUrl(mPk);
          const mFallback = generateDefaultAvatar(mPk);

          return `
            <div class="rm-member-row">
              <img src="${safeUrl(mAvatar) || mFallback}" alt="${escapeHtml(mName)}" ${!isYou && !isBridgeRow ? `data-open-profile="${escapeHtml(mPk)}"` : ""} onerror="this.onerror=null;this.src='${mFallback}'" />
              <div class="rm-member-meta">
                <div class="rm-member-name">
                  <span>${escapeHtml(mName)}</span>
                  ${isCreator ? `<span class="rm-role-tag">${renderIcon("crown", { size: 10, className: "icon-xs" })} ${t("Founder")}</span>` : ""}
                  ${isMod ? `<span class="rm-role-tag">${renderIcon("shield", { size: 10, className: "icon-xs" })} ${t("Mod")}</span>` : ""}
                  ${isYou ? `<span class="rm-role-tag">${t("You")}</span>` : ""}
                  ${isBridgeRow ? `<span class="rm-role-tag rm-bridge-tag">🌉 Bridge</span>` : ""}
                </div>
                <div class="rm-member-sub">${escapeHtml(peerHandleOrPersona(mPk))}</div>
              </div>
              <div class="rm-member-actions">
                ${!isYou && !isBridgeRow ? `<button type="button" class="rm-mini-act" data-dm-pk="${escapeHtml(mPk)}" title="${t("Direct Message")}">${renderIcon("messageCircle", { size: 12 })}</button>` : ""}
                <button type="button" class="rm-mini-act" data-copy-pk="${escapeHtml(mPk)}" title="${t("Copy public key")}">${renderIcon("copy", { size: 12 })}</button>
                ${
                  !isYou
                    ? `<button type="button" class="rm-mini-act" data-block-peer="${escapeHtml(mPk)}" title="${deps.isPeerBlocked?.(mPk) ? t("Unblock contact") : t("Block contact")}">${deps.isPeerBlocked?.(mPk) ? t("Unblock") : renderIcon("ban", { size: 12 })}</button>`
                    : ""
                }
                ${
                  isRoomCreator && !isYou && !isCreator && !isBridgeRow
                    ? `<button type="button" class="rm-mini-act" data-room-mod="${escapeHtml(mPk)}" data-mod-on="${isMod ? "0" : "1"}">${isMod ? t("Unmod") : t("Mod")}</button>`
                    : ""
                }
                ${
                  isBridgeRow && isOwnerOrMod && !isYou
                    ? `<button type="button" class="rm-mini-act danger" data-room-bridge-remove="${escapeHtml(mPk)}" title="${t("Remove the bridge and rotate the key")}" aria-label="${t("Remove bridge")}">${t("Remove")}</button>`
                    : ""
                }
                ${
                  canKick
                    ? `<button type="button" class="rm-mini-act danger" data-room-kick="${escapeHtml(mPk)}" title="${t("Kick and rotate key")}">${t("Kick")}</button>`
                    : ""
                }
              </div>
            </div>
          `;
        })
        .join("");

      const allRooms = deps.getAllPrivateRooms();
      const linkedRoom = room.linked_room_id ? allRooms.find((lr) => lr.id === room.linked_room_id) : undefined;
      const linkedName = linkedRoom ? (roomNameCache.get(linkedRoom.id) || (isChannel ? t("Discussion Room") : t("Channel"))) : undefined;

      const discussionSectionHtml = isChannel
        ? `<div class="rm-drawer-section">
            <h4>${renderIcon("messageCircle", { size: 13, className: "icon-xs" })} ${t("Discussion Room")}</h4>
            ${
              linkedRoom
                ? `<button type="button" class="rm-link-btn" data-jump-room="${escapeHtml(linkedRoom.id)}" style="display:inline-flex;align-items:center;gap:6px;font-weight:600;">
                    ${renderIcon("messageCircle", { size: 13, className: "icon-xs" })} ${t("Open Comments ({name}) →", { name: escapeHtml(linkedName || "") })}
                  </button>`
                : isRoomCreator
                ? `<button type="button" class="rm-link-btn" data-create-disc-room="1" style="display:inline-flex;align-items:center;gap:6px;font-weight:600;">
                    ${t("+ Create & Link Discussion Room")}
                  </button>`
                : `<span style="font-size:0.75rem;color:var(--rm-text-muted);">${t("No linked discussion room configured.")}</span>`
            }
          </div>`
        : linkedRoom
        ? `<div class="rm-drawer-section">
            <h4>${renderIcon("megaphone", { size: 13, className: "icon-xs" })} ${t("Broadcast Channel")}</h4>
            <button type="button" class="rm-link-btn" data-jump-room="${escapeHtml(linkedRoom.id)}" style="display:inline-flex;align-items:center;gap:6px;font-weight:600;">
              ${renderIcon("megaphone", { size: 13, className: "icon-xs" })} ${t("Go to Broadcast Channel ({name}) →", { name: escapeHtml(linkedName || "") })}
            </button>
          </div>`
        : "";

      drawerContentEl.innerHTML = `
        <div class="rm-drawer-hero">
          <div class="rm-drawer-avatar-wrap">
            ${
              room.avatar_url
                ? `<img class="rm-drawer-avatar" src="${safeUrl(room.avatar_url)}" alt="${escapeHtml(name)}" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='grid';" /><div class="rm-drawer-monogram rm-room-monogram ${isChannel ? "chan" : "priv"}" style="display:none;">${isChannel ? renderIcon("megaphone", { size: 28 }) : escapeHtml(makeMonogram(name))}</div>`
                : `<div class="rm-drawer-monogram rm-room-monogram ${isChannel ? "chan" : "priv"}">${isChannel ? renderIcon("megaphone", { size: 28 }) : escapeHtml(makeMonogram(name))}</div>`
            }
            ${
              isOwnerOrMod
                ? `<button type="button" class="rm-drawer-avatar-edit-btn" id="rm-edit-room-avatar-btn" title="${t("Change group image")}">${renderIcon("camera", { size: 14 })}</button>`
                : ""
            }
          </div>
          <input type="file" id="rm-drawer-avatar-file-input" accept="image/*" style="display:none;" />
          <div class="rm-drawer-name">${escapeHtml(name)}</div>
          <div class="rm-drawer-handle">${isChannel ? tn(members.length, "{n} subscribers", "{n} subscribers") : tn(members.length, "{n} members", "{n} members")} · ${isChannel ? t("Broadcast Channel (Read-Only)") : (room.river ? t("River archive") : "AES-256-GCM")}</div>
          ${room.river ? "" : `<div class="rm-drawer-desc"></div>`}
          <div class="rm-quick-tiles">
            <button type="button" class="rm-tile-btn" data-invite-room="1">${renderIcon("userPlus", { size: 18 })}<span>${t("Invite")}</span></button>
            <button type="button" class="rm-tile-btn" data-toggle-pin="${escapeHtml(curKey)}">${renderIcon("pin", { size: 18 })}<span>${isPinned ? t("Pinned") : t("Pin")}</span></button>
            <button type="button" class="rm-tile-btn" data-copy-room-link="1">${renderIcon("link", { size: 18 })}<span>${t("Link")}</span></button>
            ${
              isRadicaOwner && isOwnerOrMod && !room.river && !isChannel && GARDENER_PK
                ? `<button type="button" class="rm-tile-btn" data-room-gardener="${hasGardener ? "0" : "1"}"><span>${hasGardener ? "🗑️" : "🌱"}</span><span>${hasGardener ? t("Remove Gardener") : t("Add Gardener")}</span></button>`
                : ""
            }
            ${
              isOwnerOrMod && !room.river && !isChannel
                ? `<button type="button" class="rm-tile-btn" data-room-bridge="1"><span>🌉</span><span>${t("Add bridge")}</span></button>`
                : ""
            }
            ${
              isOwnerOrMod && room.avatar_url
                ? `<button type="button" class="rm-tile-btn" data-remove-room-avatar="1">${renderIcon("trash2", { size: 18 })}<span>${t("Remove Image")}</span></button>`
                : ""
            }
          </div>
        </div>

        ${
          isOwnerOrMod && !room.river && !isChannel
            ? `<div class="rm-drawer-section">
            <h4>${t("Group ID")}</h4>
            <div style="display:flex;align-items:center;gap:8px;">
              <code style="flex:1;min-width:0;overflow-wrap:anywhere;font-size:0.75rem;">${escapeHtml(room.id)}</code>
              <button type="button" class="rm-mini-act" data-copy-room-id="${escapeHtml(room.id)}" aria-label="${t("Copy Group ID")}">${renderIcon("copy", { size: 12 })} ${t("Copy")}</button>
            </div>
            <span style="font-size:0.72rem;color:var(--rm-text-muted);">${t("Used in the bridge's BRIDGE_ROOMS (Matrix) or TELEGRAM_ROOMS (Telegram) setting.")}</span>
          </div>`
            : ""
        }

        ${discussionSectionHtml}

        ${linkedAccountsHtml(identity, room)}

        <div class="rm-drawer-section">
          <h4>${t("Room Security")}</h4>
          <div class="rm-safety-card">
            <div style="display:flex;align-items:center;justify-content:space-between;">
              <strong>${room.river ? t("River archive (read-only)") : t("AES-256 Symmetric Key")}</strong>
              <span style="color:var(--rm-online);font-weight:700;font-size:0.72rem;display:inline-flex;align-items:center;gap:3px;">${isVer ? renderIcon("check", { size: 11, className: "icon-xs" }) + " " + t("Verified") : t("Encrypted")}</span>
            </div>
            ${
              !room.river && !isChannel && gardenerInMembers
                ? `<p style="margin:6px 0 4px;font-size:0.76rem;color:var(--rm-text-secondary);line-height:1.4;">${t("🌱 <b>The Gardener</b> (AI moderation helper) is a moderator in this group and decrypts messages to filter spam/abuse.")}</p>`
                : ""
            }
            ${
              isRoomBridged(room)
                ? `<p class="rm-bridge-notice" style="margin:6px 0 4px;font-size:0.76rem;color:var(--rm-text-secondary);line-height:1.4;">🌉 ${escapeHtml(t(BRIDGE_NOTICE))} ${t("Remove the bridge to stop it.")}</p>`
                : ""
            }
            <div class="rm-safety-code">${escapeHtml(safetyPreview)}</div>
            <button type="button" class="rm-link-btn" style="align-self:flex-start;" id="rm-drawer-verify-btn">${t("Verify room fingerprint")}</button>
          </div>
        </div>

        <div class="rm-drawer-section">
          <h4>${t("Members ({n})", { n: members.length })}</h4>
          <div>${memberRows}</div>
        </div>

        ${renderSharedMediaDrawerSection(st.shownMessages)}

        <div class="rm-drawer-section" style="border-bottom:none;">
          <button type="button" class="rm-link-btn" data-clear-chat="1" style="width:100%;justify-content:center;">${renderIcon("trash2", { size: 14, className: "icon-xs" })} ${t("Clear local history")}</button>
          <button type="button" class="rm-link-btn" data-leave-room="1" style="width:100%;justify-content:center;color:var(--rm-danger);border-color:var(--rm-danger-soft);background:var(--rm-danger-soft);">
            ${isRoomCreator ? t("Remove room from list") : t("Leave room")}
          </button>
        </div>
      `;

      void fillRoomDescription(identity, room, isOwnerOrMod);

      const avatarFileInput = drawerContentEl.querySelector("#rm-drawer-avatar-file-input") as HTMLInputElement | null;
      if (avatarFileInput) {
        avatarFileInput.addEventListener("change", () => {
          const file = avatarFileInput.files?.[0];
          if (!file || !st.privateRoom) return;
          const roomId = st.privateRoom.id;
          groupImagePick = file;
          const stale = () => groupImagePick !== file || deps.getActiveState().privateRoom?.id !== roomId;
          const run = async () => {
            if (stale()) return;
            const { block, retry } = await checkUploadImage(file);
            if (stale()) return;
            if (block) {
              avatarFileInput.value = "";
              return showRetryToast(block, retry, () => void run());
            }
            try {
              deps.showToast(t("Compressing and updating group image…"), "info");
              const dataUrl = await compressAvatarFile(file, 96, 0.6);
              if (stale()) return;
              const updated = await freenet.setRoomAvatar(identity, roomId, dataUrl);
              if (updated) {
                await deps.onSelectPrivateRoom(updated);
                deps.showToast(t("Group image updated!"), "info");
                refreshDrawer();
                void refreshInbox(false, true);
              }
            } catch (err: any) {
              deps.showToast(t("Could not update image: {error}", { error: err.message || err }), "error");
            }
          };
          void run();
        });
      }

      fillChatMedia(drawerContentEl, (h) => freenet.getMedia(h));
      return;
    }
  }

  function bindEvents() {
  drawerContentEl.addEventListener("change", (e) => {
    const box = e.target as HTMLInputElement;
    const choice = box.dataset.linkChoice as "badge" | "user" | undefined;
    if (!choice || !linkForm) return;
    linkForm[choice] = box.checked;
    if (choice === "user") return;
    const user = box.closest(".rm-link-card")!.querySelector<HTMLInputElement>('[data-link-choice="user"]')!;
    linkForm.user = user.checked = false; // the username is a second yes, given with the badge on
    user.disabled = !box.checked;
  });

  // Delegated interactions inside Info Drawer
  drawerContentEl.addEventListener("click", async (e) => {
    const hit = e.target as HTMLElement;
    const identity = deps.getIdentity();
    const st = deps.getActiveState();
    if (!identity) return;

    const mediaTabBtn = hit.closest<HTMLElement>("[data-media-tab]");
    if (mediaTabBtn?.dataset.mediaTab) {
      const tabName = mediaTabBtn.dataset.mediaTab;
      drawerContentEl.querySelectorAll(".rm-media-tab-btn").forEach((btn) => btn.classList.remove("active"));
      mediaTabBtn.classList.add("active");
      drawerContentEl.querySelectorAll<HTMLElement>(".rm-media-tab-pane").forEach((pane) => {
        pane.style.display = pane.dataset.mediaPane === tabName ? "block" : "none";
      });
      return;
    }

    const jumpMediaEl = hit.closest<HTMLElement>("[data-jump-msg]");
    if (jumpMediaEl?.dataset.jumpMsg) {
      const targetId = jumpMediaEl.dataset.jumpMsg;
      const row = messagesTrackEl.querySelector<HTMLElement>(`[data-msg-id="${CSS.escape(targetId)}"]`);
      if (row) {
        row.scrollIntoView({ behavior: "smooth", block: "center" });
        row.classList.add("flash-highlight");
        setTimeout(() => row.classList.remove("flash-highlight"), 1500);
      }
      return;
    }

    if (hit.closest("#rm-drawer-verify-btn")) {
      openSafetyModal();
      return;
    }

    const resetSecretBtn = hit.closest<HTMLElement>("[data-reset-secret-session]");
    if (resetSecretBtn?.dataset.resetSecretSession) {
      await deps.onResetSecretSession?.(resetSecretBtn.dataset.resetSecretSession);
      return;
    }

    const jumpRoomEl = hit.closest<HTMLElement>("[data-jump-room]");
    if (jumpRoomEl?.dataset.jumpRoom) {
      const targetRoom = deps.getAllPrivateRooms().find((r) => r.id === jumpRoomEl.dataset.jumpRoom);
      if (targetRoom) {
        setDrawer(false);
        void deps.onSelectPrivateRoom(targetRoom);
      } else deps.showToast(t("You are not in this channel's discussion room yet. Ask the channel's founder for a new invite link: it now lets you into both."), "warning");
      return;
    }

    const discBtn = hit.closest<HTMLElement>("[data-create-disc-room]");
    if (discBtn && st.privateRoom?.is_channel) {
      const channel = st.privateRoom;
      try {
        const name = await freenet.getPrivateRoomDecryptedName(identity, channel, true); // English: it is stored
        await withBusy(discBtn, t("Creating the comments room…"), async (say) => {
          const disc = await freenet.createPrivateRoom(identity, `${name} · Comments`, channel.members, undefined, {});
          say(t("Linking it to the channel…"));
          await freenet.setRoomLinkedDiscussion(identity, channel.id, disc.id);
          await freenet.setRoomLinkedDiscussion(identity, disc.id, channel.id);
        });
        deps.showToast(t("Discussion room linked successfully!"), "info");
        refreshDrawer();
      } catch (err: any) {
        deps.showToast(t("Could not create discussion room: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const prof = hit.closest<HTMLElement>("[data-open-profile]");
    if (prof?.dataset.openProfile) {
      deps.onOpenUserProfile(prof.dataset.openProfile);
      return;
    }

    const pinBtn = hit.closest<HTMLElement>("[data-toggle-pin]");
    if (pinBtn?.dataset.togglePin) {
      const on = togglePinned(pinBtn.dataset.togglePin);
      deps.showToast(on ? t("Conversation pinned") : t("Conversation unpinned"), "info");
      refreshDrawer();
      void refreshInbox(false, true);
      return;
    }

    if (hit.closest("[data-clear-chat]")) {
      await deps.onClearActiveChat();
      return;
    }

    if (hit.closest("[data-invite-room]")) {
      deps.onOpenInviteRoomModal();
      return;
    }

    const linkBtn = hit.closest<HTMLElement>("[data-link-act]");
    if (linkBtn && st.privateRoom) {
      await onLinkAction(linkBtn, identity, st.privateRoom);
      return;
    }

    if (hit.closest("[data-desc-edit]") && st.privateRoom) {
      const d = await freenet.getRoomDescription(identity, st.privateRoom);
      descEdit = { roomId: st.privateRoom.id, text: d?.text ?? "" };
      refreshDrawer();
      return;
    }

    if (hit.closest("[data-desc-cancel]")) {
      descEdit = null;
      refreshDrawer();
      return;
    }

    const descSaveBtn = hit.closest<HTMLElement>("[data-desc-save]");
    if (descSaveBtn && st.privateRoom && descEdit) {
      const roomId = st.privateRoom.id;
      const text = descEdit.text.trim();
      const textMod = text ? analyzeTextContent(text) : null;
      if (textMod && (textMod.containsPII || textMod.isToxic)) {
        if (!(await confirmDialog(t("Local moderation warning: {warnings}. Save anyway?", { warnings: textMod.warnings.map((w) => t(w)).join(", ") || t("flagged content") }), { okLabel: t("Save anyway") }))) return;
      }
      try {
        const updated = await withBusy(descSaveBtn, t("Saving…"), () => freenet.setRoomDescription(identity, roomId, text));
        descEdit = null;
        if (updated) await deps.onSelectPrivateRoom(updated);
        deps.showToast(text ? t("Group description saved") : t("Group description removed"), "info");
        refreshDrawer();
      } catch (err: any) {
        deps.showToast(t("Could not save description: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const descReportBtn = hit.closest<HTMLElement>("[data-desc-report]");
    if (descReportBtn && deps.onReportMessage) {
      const reason = await promptDialog(t("Report this group description. Reason (optional):"), { placeholder: t("spam, abuse…"), okLabel: t("Report") });
      if (reason === null) return;
      try {
        await withBusy(descReportBtn, "", () => deps.onReportMessage!(descReportBtn.dataset.sender!, descReportBtn.dataset.descReport!, reason.trim() || "Reported group description"));
        deps.showToast(t("Description reported: hidden for you and whoever trusts your list."), "info");
        refreshDrawer();
      } catch (err: any) {
        deps.showToast(t("Could not report: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const descHideBtn = hit.closest<HTMLElement>("[data-desc-hide]");
    if (descHideBtn && deps.onHideAuthor) {
      if (!(await confirmDialog(t("Hide this author on this device? Their messages and this description disappear for you."), { okLabel: t("Hide author"), danger: true }))) return;
      deps.onHideAuthor(descHideBtn.dataset.descHide!);
      refreshDrawer();
      return;
    }

    if (hit.closest("#rm-edit-room-avatar-btn") && st.privateRoom) {
      const input = drawerContentEl.querySelector("#rm-drawer-avatar-file-input") as HTMLInputElement | null;
      input?.click();
      return;
    }

    if (hit.closest("[data-remove-room-avatar]") && st.privateRoom) {
      groupImagePick = null;
      try {
        const updated = await freenet.setRoomAvatar(identity, st.privateRoom.id, undefined);
        if (updated) {
          await deps.onSelectPrivateRoom(updated);
          deps.showToast(t("Group image removed"), "info");
          refreshDrawer();
          void refreshInbox(false, true);
        }
      } catch (err: any) {
        deps.showToast(t("Could not remove image: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    if (hit.closest("[data-copy-room-link]") && st.privateRoom) {
      const link = await deps.onGetInviteLink(st.privateRoom);
      if (link) {
        await navigator.clipboard.writeText(link);
        deps.showToast(t("Zero-knowledge invite link copied to clipboard!"), "info");
      }
      return;
    }

    const wipeBtn = hit.closest<HTMLElement>("[data-wipe-notes]");
    if (wipeBtn && st.peer === identity.pubkey) {
      if (!(await confirmDialog(t("Wipe all your notes?\n\nThey are deleted on every one of your devices. This cannot be undone."), { okLabel: t("Wipe"), danger: true }))) return;
      const roomId = freenet.getRoomId(identity.pubkey, identity.pubkey);
      try {
        await withBusy(wipeBtn, t("Wiping…"), async (say) => {
          const mine = (await freenet.getChatMessages(identity, identity.pubkey)).filter((m) => m.sender === identity.pubkey);
          for (const [i, m] of mine.entries()) {
            say(t("Wiping {i}/{total}…", { i: i + 1, total: mine.length }));
            await freenet.deleteChatMessage(roomId, m.id); // marks each deleted and lets go of its attachments
          }
          await freenet.clearChatRoom(roomId); // and hides anything left, on my other devices too
        });
        deps.showToast(t("All notes wiped."), "info");
        refreshDrawer();
      } catch (err: any) {
        deps.showToast(t("Could not wipe notes: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const leaveBtn = hit.closest<HTMLElement>("[data-leave-room]");
    if (leaveBtn && st.privateRoom) {
      const room = st.privateRoom;
      await withBusy(leaveBtn, t("Leaving…"), () => deps.onLeavePrivateRoom(room));
      if (!deps.getActiveState().privateRoom) setDrawer(false);
      return;
    }

    const rmPeer = hit.closest<HTMLElement>("[data-remove-peer]");
    if (rmPeer?.dataset.removePeer) {
      deps.onRemovePeer(rmPeer.dataset.removePeer);
      if (!deps.getActiveState().peer) setDrawer(false);
      return;
    }

    const blkPeer = hit.closest<HTMLElement>("[data-block-peer]");
    if (blkPeer?.dataset.blockPeer) {
      if (deps.onToggleBlockPeer) {
        await deps.onToggleBlockPeer(blkPeer.dataset.blockPeer);
      }
      return;
    }

    const dmBtn = hit.closest<HTMLElement>("[data-dm-pk]");
    if (dmBtn?.dataset.dmPk) {
      await deps.onSelectPeer(dmBtn.dataset.dmPk);
      return;
    }

    const copyBtn = hit.closest<HTMLElement>("[data-copy-pk]");
    if (copyBtn?.dataset.copyPk) {
      await navigator.clipboard.writeText(copyBtn.dataset.copyPk);
      deps.showToast(t("Public key copied to clipboard!"), "info");
      return;
    }

    const copyRoomIdBtn = hit.closest<HTMLElement>("[data-copy-room-id]");
    if (copyRoomIdBtn?.dataset.copyRoomId) {
      try {
        await navigator.clipboard.writeText(copyRoomIdBtn.dataset.copyRoomId);
        deps.showToast(t("Group ID copied"), "info");
      } catch {
        deps.showToast(t("Could not copy the Group ID"), "error");
      }
      return;
    }

    const modBtn = hit.closest<HTMLElement>("[data-room-mod]");
    if (modBtn?.dataset.roomMod && st.privateRoom) {
      const [roomId, target, on] = [st.privateRoom.id, modBtn.dataset.roomMod, modBtn.dataset.modOn === "1"];
      try {
        const updated = await withBusy(modBtn, t("Saving…"), () => freenet.setPrivateRoomModerator(identity, roomId, target, on));
        await deps.onSelectPrivateRoom(updated);
      } catch (err: any) {
        deps.showToast(t("Could not update moderator: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const kickBtn = hit.closest<HTMLElement>("[data-room-kick]");
    if (kickBtn?.dataset.roomKick && st.privateRoom) {
      const pk = kickBtn.dataset.roomKick;
      const name = deps.getAuthorDisplayName(pk);
      if (!(await confirmDialog(t("Kick {name} from this private room?\n\nA new encryption key will be rotated for remaining members.", { name }), { okLabel: t("Kick"), danger: true }))) return;
      try {
        const roomId = st.privateRoom.id;
        const updated = await withBusy(kickBtn, t("Removing…"), () => freenet.kickMemberFromPrivateRoom(identity, roomId, pk));
        await deps.onSelectPrivateRoom(updated);
        deps.showToast(t("{name} removed from room.", { name }), "info");
      } catch (err: any) {
        deps.showToast(t("Could not kick member: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const bridgeAddBtn = hit.closest<HTMLElement>("[data-room-bridge]");
    const bridgeRemoveBtn = hit.closest<HTMLElement>("[data-room-bridge-remove]");
    if ((bridgeAddBtn || bridgeRemoveBtn) && st.privateRoom) {
      const room = st.privateRoom;
      const roomId = room.id;
      try {
        if (bridgeAddBtn) {
          const key = (await promptDialog(t("Paste the bridge key (64 hex characters, printed by the bridge at start):"), { placeholder: t("bridge public key"), okLabel: t("Next") }))?.trim().toLowerCase();
          if (!key) return;
          if (
            !(await confirmDialog(
              t("Add a bridge to this group?\n\nThe bridge becomes a member: it decrypts every message and copies it in clear to a Matrix room or a Telegram group. Matrix servers (and every network bridged to that room, such as WhatsApp) or Telegram can read them. Messages there are no longer end-to-end encrypted. Only add a bridge you or someone you trust runs."),
              { okLabel: t("Add bridge"), danger: true },
            ))
          )
            return;
          const updated: PrivateRoom = await withBusy(bridgeAddBtn, t("Adding…"), () => freenet.addBridgeToPrivateRoom(identity, roomId, key));
          deps.showToast(t("🌉 Bridge added. It starts relaying once its operator enables this group."), "info");
          await deps.onSelectPrivateRoom(updated);
        } else {
          const pk = bridgeRemoveBtn!.dataset.roomBridgeRemove!;
          if (!(await confirmDialog(t("Remove the bridge and rotate the encryption key?"), { okLabel: t("Remove"), danger: true }))) return;
          const updated: PrivateRoom = await withBusy(bridgeRemoveBtn!, t("Removing…"), () => freenet.kickMemberFromPrivateRoom(identity, roomId, pk));
          deps.showToast(t("🌉 Bridge removed and room key rotated."), "info");
          await deps.onSelectPrivateRoom(updated);
        }
      } catch (err: any) {
        deps.showToast(t("Could not update the bridge: {error}", { error: err.message || err }), "error");
      }
      return;
    }

    const gardenerRoomBtn = hit.closest<HTMLElement>("[data-room-gardener]");
    if (
      gardenerRoomBtn &&
      st.privateRoom &&
      GARDENER_PK &&
      identity.pubkey.toLowerCase() === RADICA_MAINTAINER.toLowerCase() &&
      (st.privateRoom.creator.toLowerCase() === identity.pubkey.toLowerCase() ||
        (st.privateRoom.moderators ?? []).some((m) => m.toLowerCase() === identity.pubkey.toLowerCase())) &&
      !st.privateRoom.river &&
      !st.privateRoom.is_channel
    ) {
      const add = gardenerRoomBtn.dataset.roomGardener === "1";
      if (!add && !(await confirmDialog(t("Remove 🌱 The Gardener from this group and rotate the encryption key?"), { okLabel: t("Remove"), danger: true }))) return;
      try {
        const roomId = st.privateRoom.id;
        const updated: PrivateRoom = await withBusy(gardenerRoomBtn, add ? t("Adding…") : t("Removing…"), () =>
          add ? freenet.addGardenerToPrivateRoom(identity, roomId) : freenet.kickMemberFromPrivateRoom(identity, roomId, GARDENER_PK),
        );
        deps.showToast(
          add
            ? t("🌱 The Gardener added as AI moderator for this group.")
            : t("🌱 The Gardener removed and room key rotated."),
          "info"
        );
        await deps.onSelectPrivateRoom(updated);
      } catch (err: any) {
        deps.showToast(t("Could not update Gardener: {error}", { error: err.message || err }), "error");
      }
      return;
    }
  });
  }

  return { refreshDrawer, bindEvents };
}
