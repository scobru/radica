// UI wiring for TASK-179 Optional Modern Layout (Beta):
// promo pill, sticky feed filter popover, unified composer toolbar + Quick Compose modal,
// grouped More rail popover, bottom mini-profile quick menu, discovery sidebar,
// post card synthesized badge popover, and moderation-aware Floating Chat Dock.
import { freenet } from "./freenet";
import { safeStorage } from "./storage";
import { escapeHtml, safeUrl } from "./html.ts";
import { t } from "./i18n.ts";
import { imeComposing } from "./messengerLogic.ts";
import { maskProfanity } from "./moderation.ts";
import { showToast } from "./dialogs.ts";
import { getChatDockPeers, onChatBadgeChange } from "./chatGlue.ts";
import {
  MASK_BAD_WORDS_KEY,
  dismissUiPromo,
  getUiLayout,
  isUiPromoDismissed,
  setRail,
  setUiLayout,
} from "./preferences.ts";
import {
  dockUnreadTotal,
  filterDockMessages,
  formatFilterChipLabel,
  selectDockConversations,
  shouldShowLayoutPromo,
  type UiLayoutMode,
} from "./modernLayout.ts";
import type { ChatMessage, UserIdentity } from "./types.ts";

export interface ModernLayoutUiDeps {
  isMessengerApp(): boolean;
  getIdentity(): UserIdentity | null;
  requireIdentity(action?: string): boolean;
  getScope(): string;
  getSort(): string;
  getCategory(): string;
  getAuthorDisplayName(pk: string): string;
  getAuthorAvatarUrl(pk: string): string;
  isHiddenAuthor(pk: string): boolean;
  isChatMessageHidden(msg: ChatMessage): boolean;
  hideAuthorWithToast(pk: string): void;
  okToPublish(text: string): Promise<boolean>;
  openChatWithPeer(peer: string): void;
  openMyProfile(): void;
  onLayoutChanged?(mode: UiLayoutMode): void;
}

const isModern = () =>
  typeof document !== "undefined" &&
  document.documentElement.getAttribute("data-ui") === "modern" &&
  !document.body.classList.contains("messenger-mode");

const shouldMask = () => safeStorage.getItem(MASK_BAD_WORDS_KEY) !== "0";

let deps: ModernLayoutUiDeps;
let dockOpen = false;
let dockPeer: string | null = null;
let dockLastIncomingId: string | null = null;
let composeModalOpen = false;

export function closeModernComposeModal(): void {
  const modal = document.getElementById("ml-compose-modal");
  const isVisible = !!modal && modal.style.display !== "none";
  if (!composeModalOpen && !isVisible) return;
  const anchor = document.getElementById("ml-composer-anchor");
  const card = document.querySelector<HTMLElement>("#ml-compose-modal-body .composer-card");
  if (card && anchor?.parentElement) {
    anchor.parentElement.insertBefore(card, anchor.nextSibling);
  }
  if (modal) modal.style.display = "none";
  composeModalOpen = false;
}

export function openModernComposeModal(): void {
  if (!isModern()) return;
  if (!deps.requireIdentity(t("publish posts"))) return;
  const modal = document.getElementById("ml-compose-modal");
  const body = document.getElementById("ml-compose-modal-body");
  const card = document.querySelector<HTMLElement>("#feed-view > .composer-card");
  if (!modal || !body || !card) return;
  body.appendChild(card);
  modal.style.display = "flex";
  composeModalOpen = true;
  document.getElementById("post-caption")?.focus();
}

export function closeModernPopovers(): void {
  const ids = ["ml-more-popover", "ml-profile-menu", "ml-filter-popover", "ml-scope-more-popover"];
  for (const id of ids) {
    const el = document.getElementById(id);
    if (el) el.hidden = true;
  }
  const triggers: [string, string][] = [
    ["rail-more-btn", "ml-more-popover"],
    ["ml-rail-profile-card", "ml-profile-menu"],
    ["ml-filter-btn", "ml-filter-popover"],
    ["ml-scope-more-btn", "ml-scope-more-popover"],
  ];
  for (const [btnId] of triggers) {
    document.getElementById(btnId)?.setAttribute("aria-expanded", "false");
  }
  document.querySelectorAll<HTMLElement>(".ml-badge-popover:not([hidden])").forEach((p) => {
    p.hidden = true;
    p.closest(".ml-badge-wrap")?.querySelector(".ml-badge-pill")?.setAttribute("aria-expanded", "false");
  });
}

function togglePopover(popId: string, btnId: string): void {
  const pop = document.getElementById(popId);
  if (!pop) return;
  const wasOpen = !pop.hidden;
  closeModernPopovers();
  if (!wasOpen) {
    pop.hidden = false;
    document.getElementById(btnId)?.setAttribute("aria-expanded", "true");
  }
}

function renderMorePopover(): void {
  const pop = document.getElementById("ml-more-popover");
  if (!pop) return;
  const blBadge = document.getElementById("blocklists-badge");
  const blVisible = !!blBadge && blBadge.style.display !== "none" && blBadge.textContent && blBadge.textContent !== "0";
  const debugVisible = !document.getElementById("open-debug-btn")?.hidden;

  const groups: { title: string; items: { id: string; label: string; badge?: string }[] }[] = [
    {
      title: t("Media & Content"),
      items: [
        { id: "open-media-btn", label: t("Moments") },
        { id: "open-tube-btn", label: t("Tube") },
        { id: "open-music-btn", label: t("Music") },
        { id: "open-radio-btn", label: t("Radio") },
        { id: "open-articles-btn", label: t("Articles") },
      ],
    },
    {
      title: t("Network & Ecosystem"),
      items: [
        { id: "open-rooms-btn", label: t("Rooms") },
        { id: "greenhouse-open-btn", label: t("Greenhouse") },
        { id: "open-apps-btn", label: t("Apps") },
      ],
    },
    {
      title: t("Account & Radica"),
      items: [
        { id: "open-identity-btn", label: t("Identity") },
        { id: "blocklists-open-btn", label: t("Blocklists"), badge: blVisible ? blBadge!.textContent ?? undefined : undefined },
        { id: "updates-open-btn", label: t("Updates") },
        { id: "guide-open-btn", label: t("Guide") },
        { id: "open-support-btn", label: t("Support") },
        { id: "settings-open-btn", label: t("Settings") },
        ...(debugVisible ? [{ id: "open-debug-btn", label: t("Debug") }] : []),
      ],
    },
  ];

  pop.innerHTML = groups
    .map(
      (g) => `<div>
        <div class="ml-more-group-title">${escapeHtml(g.title)}</div>
        <div class="ml-more-grid">${g.items
          .map(
            (it) => `<button type="button" class="ml-more-item" role="menuitem" data-ml-trigger="${it.id}"><span>${escapeHtml(it.label)}</span>${it.badge ? `<span class="badge notif-badge">${escapeHtml(it.badge)}</span>` : ""}</button>`,
          )
          .join("")}</div>
      </div>`,
    )
    .join("");
}

function syncPromo(): void {
  const promo = document.getElementById("modern-layout-promo");
  if (!promo) return;
  promo.hidden = !shouldShowLayoutPromo(getUiLayout(), isUiPromoDismissed(), deps.isMessengerApp());
}

function syncFilters(): void {
  const sort = deps.getSort();
  const cat = deps.getCategory();
  const scope = deps.getScope();
  const btn = document.getElementById("ml-filter-btn");
  const label = document.getElementById("ml-filter-label");
  const wrap = btn?.closest<HTMLElement>(".ml-filter-wrap");
  if (wrap) wrap.hidden = scope === "fediverse";
  const { label: text, filtered } = formatFilterChipLabel(sort, cat, (k) => t(k));
  if (label) label.textContent = text;
  btn?.classList.toggle("is-filtered", filtered);
  document.getElementById("ml-scope-more-btn")?.classList.toggle("active", scope === "saved" || scope === "myposts");
  document.getElementById("ml-scope-saved-item")?.classList.toggle("active", scope === "saved");
  document.getElementById("ml-scope-myposts-item")?.classList.toggle("active", scope === "myposts");
  document.querySelectorAll<HTMLButtonElement>("[data-ml-sort]").forEach((b) => {
    const active = b.dataset.mlSort === sort;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
  document.querySelectorAll<HTMLButtonElement>("[data-ml-cat]").forEach((b) => {
    const active = b.dataset.mlCat === cat;
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

function syncComposerDest(): void {
  const src = document.getElementById("composer-community-select") as HTMLSelectElement | null;
  const dst = document.getElementById("ml-composer-dest-select") as HTMLSelectElement | null;
  if (!src || !dst) return;
  if (dst.innerHTML !== src.innerHTML) dst.innerHTML = src.innerHTML;
  dst.value = src.value;
}

function syncComposerToolbarState(): void {
  const living = document.getElementById("living-toggle-btn")?.getAttribute("aria-pressed") === "true";
  const pollOpen = !document.getElementById("poll-fields")?.hidden;
  const activeTab = document.querySelector<HTMLElement>(".composer-tab.active")?.dataset.type;
  document.getElementById("ml-comp-living-btn")?.classList.toggle("active", living);
  document.getElementById("ml-comp-poll-btn")?.classList.toggle("active", pollOpen);
  document.getElementById("ml-comp-event-btn")?.classList.toggle("active", activeTab === "event");
  document.getElementById("ml-comp-media-btn")?.classList.toggle("active", activeTab === "moment");
}

function syncProfileMirror(): void {
  const srcImg = document.getElementById("sidebar-avatar") as HTMLImageElement | null;
  const srcName = document.getElementById("sidebar-name");
  const srcHandle = document.getElementById("sidebar-handle");
  const dstImg = document.getElementById("ml-rail-avatar") as HTMLImageElement | null;
  const dstName = document.getElementById("ml-rail-name");
  const dstHandle = document.getElementById("ml-rail-handle");
  if (srcImg && dstImg && dstImg.src !== srcImg.src) dstImg.src = srcImg.src;
  if (srcName && dstName) dstName.textContent = srcName.textContent || "";
  if (srcHandle && dstHandle) dstHandle.textContent = srcHandle.textContent || "";
}

function syncNodeStatusMirror(): void {
  const dot = document.getElementById("freenet-dot");
  const label = document.getElementById("freenet-status-label");
  const roots = document.getElementById("roots-count");
  const mlDot = document.getElementById("ml-freenet-dot");
  const mlLabel = document.getElementById("ml-node-status-label");
  const mlRoots = document.getElementById("ml-node-roots");
  if (dot && mlDot) mlDot.classList.toggle("online", dot.classList.contains("online"));
  if (label && mlLabel) mlLabel.textContent = label.textContent || "";
  if (roots && mlRoots) {
    const n = roots.textContent?.trim() || "0";
    mlRoots.textContent = `${n} ${t("roots")} 🌿`;
  }
}

function syncTrendingMirror(): void {
  const src = document.getElementById("trending-tags");
  const dstCard = document.getElementById("ml-trending-card");
  const dstList = document.getElementById("ml-sidebar-trending");
  if (!src || !dstCard || !dstList) return;
  const chips = Array.from(src.querySelectorAll<HTMLButtonElement>(".trend-chip"));
  dstCard.hidden = chips.length === 0;
  dstList.innerHTML = chips
    .map((c) => {
      const tag = c.dataset.tag ?? "";
      return `<button type="button" class="trend-chip${c.classList.contains("active") ? " active" : ""}" aria-pressed="${c.classList.contains("active")}" data-ml-trend="${escapeHtml(tag)}">#${escapeHtml(tag)}</button>`;
    })
    .join("");
}

function syncSearchMirror(): void {
  const src = document.getElementById("feed-search-input") as HTMLInputElement | null;
  const dst = document.getElementById("ml-sidebar-search") as HTMLInputElement | null;
  if (src && dst && document.activeElement !== dst && dst.value !== src.value) {
    dst.value = src.value;
  }
  const srcLink = document.getElementById("feed-search-freenet") as HTMLAnchorElement | null;
  const dstLink = document.getElementById("ml-search-freenet") as HTMLAnchorElement | null;
  if (srcLink && dstLink) {
    dstLink.hidden = srcLink.hidden;
    if (srcLink.href) dstLink.href = srcLink.href;
  }
}

function syncChatDockVisibility(): void {
  const dock = document.getElementById("ml-chat-dock");
  if (!dock) return;
  const show = isModern() && !!deps.getIdentity() && !document.body.classList.contains("guest-mode");
  dock.hidden = !show;
  if (!show) {
    dockOpen = false;
    dockPeer = null;
    const panel = document.getElementById("ml-dock-panel");
    if (panel) panel.hidden = true;
    document.getElementById("ml-dock-toggle-btn")?.setAttribute("aria-expanded", "false");
  }
}

function renderDockList(): void {
  const listEl = document.getElementById("ml-dock-list");
  const badgeEl = document.getElementById("ml-dock-badge");
  const id = deps.getIdentity();
  if (!listEl || !id) return;
  const maskFn = shouldMask() ? (s: string) => maskProfanity(s) : undefined;
  const convs = selectDockConversations({
    items: getChatDockPeers(),
    me: id.pubkey,
    isHiddenAuthor: deps.isHiddenAuthor,
    maskFn,
    limit: 12,
  });
  const total = dockUnreadTotal(convs);
  if (badgeEl) {
    badgeEl.hidden = total <= 0;
    badgeEl.textContent = total > 99 ? "99+" : String(total);
  }
  if (!convs.length) {
    listEl.innerHTML = `<div class="ml-dock-empty">${escapeHtml(t("No conversations yet."))}</div>`;
    return;
  }
  listEl.innerHTML = convs
    .map((c) => {
      const name = deps.getAuthorDisplayName(c.peer);
      const avatar = deps.getAuthorAvatarUrl(c.peer);
      return `<button type="button" class="ml-dock-row" data-dock-peer="${escapeHtml(c.peer)}">
        <span class="ml-dock-avatar-wrap">
          <img class="ml-dock-avatar" src="${safeUrl(avatar)}" alt="" />
          ${c.online ? `<span class="ml-dock-online-dot" aria-label="${escapeHtml(t("Online"))}"></span>` : ""}
        </span>
        <span class="ml-dock-row-meta">
          <span class="ml-dock-row-name">${escapeHtml(name)}</span>
          <span class="ml-dock-row-preview">${escapeHtml(c.preview || t("Direct message"))}</span>
        </span>
        ${c.unread > 0 ? `<span class="badge">${c.unread > 99 ? "99+" : c.unread}</span>` : ""}
      </button>`;
    })
    .join("");
}

async function renderDockThread(peer: string): Promise<void> {
  const id = deps.getIdentity();
  const box = document.getElementById("ml-dock-messages");
  const title = document.getElementById("ml-dock-title");
  if (!id || !box) return;
  if (title) title.textContent = deps.getAuthorDisplayName(peer);
  box.innerHTML = `<div class="ml-dock-empty">${escapeHtml(t("Loading…"))}</div>`;
  try {
    const raw = await freenet.getChatMessages(id, peer);
    if (dockPeer !== peer) return;
    const maskFn = shouldMask() ? (s: string) => maskProfanity(s) : undefined;
    const shown = filterDockMessages(raw, id.pubkey, deps.isChatMessageHidden, maskFn).slice(-30);
    const lastIncoming = [...shown].reverse().find((m) => m.sender !== id.pubkey);
    dockLastIncomingId = lastIncoming?.id ?? null;
    if (!shown.length) {
      box.innerHTML = `<div class="ml-dock-empty">${escapeHtml(t("No messages yet."))}</div>`;
      return;
    }
    box.innerHTML = shown
      .map((m) => `<div class="ml-dock-msg${m.sender === id.pubkey ? " is-mine" : ""}">${escapeHtml(m.text)}</div>`)
      .join("");
    box.scrollTop = box.scrollHeight;
  } catch {
    if (dockPeer === peer) box.innerHTML = `<div class="ml-dock-empty">${escapeHtml(t("Could not load messages."))}</div>`;
  }
}

function setDockMode(peer: string | null): void {
  dockPeer = peer;
  const listEl = document.getElementById("ml-dock-list");
  const threadEl = document.getElementById("ml-dock-thread");
  const backBtn = document.getElementById("ml-dock-back-btn");
  const menuEl = document.getElementById("ml-dock-thread-menu") as HTMLDetailsElement | null;
  const titleEl = document.getElementById("ml-dock-title");
  if (menuEl) {
    menuEl.open = false;
    menuEl.hidden = !peer;
  }
  if (backBtn) backBtn.hidden = !peer;
  if (listEl) listEl.hidden = !!peer;
  if (threadEl) threadEl.hidden = !peer;
  if (peer) {
    void renderDockThread(peer);
  } else {
    dockLastIncomingId = null;
    if (titleEl) titleEl.textContent = t("Messages");
    renderDockList();
  }
}

export function syncModernLayoutUi(): void {
  syncPromo();
  syncChatDockVisibility();
  if (!isModern()) {
    closeModernPopovers();
    closeModernComposeModal();
    return;
  }
  syncFilters();
  syncComposerDest();
  syncComposerToolbarState();
  syncProfileMirror();
  syncNodeStatusMirror();
  syncTrendingMirror();
  syncSearchMirror();
  renderMorePopover();
  if (dockOpen && !dockPeer) renderDockList();
  else if (deps.getIdentity()) {
    const maskFn = shouldMask() ? (s: string) => maskProfanity(s) : undefined;
    const total = dockUnreadTotal(
      selectDockConversations({
        items: getChatDockPeers(),
        me: deps.getIdentity()!.pubkey,
        isHiddenAuthor: deps.isHiddenAuthor,
        maskFn,
      }),
    );
    const badgeEl = document.getElementById("ml-dock-badge");
    if (badgeEl) {
      badgeEl.hidden = total <= 0;
      badgeEl.textContent = total > 99 ? "99+" : String(total);
    }
  }
}

export function announceLayoutSwitch(mode: UiLayoutMode): void {
  if (mode === "modern") {
    showToast(
      t("Modern layout (Beta) active — switch back to Classic anytime from Settings, the account menu, or the footer."),
      "info",
    );
  } else {
    showToast(t("Switched back to Classic layout."), "info");
  }
}

export function initModernLayoutUi(d: ModernLayoutUiDeps): void {
  deps = d;

  // Promo pill & Updates teaser
  document.getElementById("modern-layout-try-btn")?.addEventListener("click", () => {
    setUiLayout("modern");
    syncModernLayoutUi();
    deps.onLayoutChanged?.("modern");
  });
  document.getElementById("updates-layout-try-btn")?.addEventListener("click", () => {
    setUiLayout("modern");
    const updatesModal = document.getElementById("updates-modal");
    if (updatesModal) updatesModal.style.display = "none";
    syncModernLayoutUi();
    deps.onLayoutChanged?.("modern");
  });
  document.getElementById("modern-layout-dismiss-btn")?.addEventListener("click", () => {
    dismissUiPromo();
    syncPromo();
  });

  // Return-to-classic triggers
  for (const id of ["ml-qm-classic", "ml-footer-classic-btn"]) {
    document.getElementById(id)?.addEventListener("click", () => {
      closeModernPopovers();
      setUiLayout("classic");
      syncModernLayoutUi();
      deps.onLayoutChanged?.("classic");
    });
  }

  // Left rail buttons
  document.getElementById("ml-rail-home-btn")?.addEventListener("click", () => document.getElementById("rail-home-btn")?.click());
  document.getElementById("ml-rail-explore-btn")?.addEventListener("click", () => {
    const s = document.getElementById("ml-sidebar-search") as HTMLInputElement | null;
    if (s && s.offsetParent) s.focus();
    else document.getElementById("global-search-btn")?.click();
  });
  document.getElementById("ml-rail-profile-btn")?.addEventListener("click", () => deps.openMyProfile());
  document.getElementById("ml-rail-compose-btn")?.addEventListener("click", () => openModernComposeModal());
  document.getElementById("ml-compose-close-btn")?.addEventListener("click", () => closeModernComposeModal());
  document.getElementById("ml-compose-modal")?.addEventListener("click", (e) => {
    if (e.target === e.currentTarget) closeModernComposeModal();
  });

  // Collapse the rail to icons: the feed column changes width, so keep the post being read where it was
  let resized: ResizeObserver | undefined;
  document.getElementById("ml-rail-toggle-btn")?.addEventListener("click", () => {
    resized?.disconnect(); // a quick second click: the first one must not scroll too
    // the post being read starts under the sticky bar, in the upper half; else it is the long one that crosses the bar
    const bar = document.querySelector(".feed-scope-nav")?.getBoundingClientRect().bottom ?? 0;
    const shown = Array.from(document.querySelectorAll<HTMLElement>(".main-feed .gram-card")).filter((c) => c.getBoundingClientRect().bottom > bar);
    const starting = shown.find((c) => c.getBoundingClientRect().top >= bar - 1);
    const card = window.scrollY <= 10 ? undefined : starting && starting.getBoundingClientRect().top < window.innerHeight / 2 ? starting : shown[0];
    const pageTop = () => (card ? card.getBoundingClientRect().top + window.scrollY : 0);
    let before = pageTop();
    const keepPlace = () => {
      if (!card?.isConnected) return;
      const now = pageTop();
      window.scrollBy({ top: now - before, behavior: "instant" });
      before = now;
    };
    setRail(document.documentElement.getAttribute("data-rail") !== "icons");
    keepPlace();
    if (!card?.parentElement) return;
    // off-screen posts (content-visibility: auto) take their new height only some frames later
    const observer = (resized = new ResizeObserver(keepPlace));
    observer.observe(card.parentElement);
    setTimeout(() => observer.disconnect(), 500);
  });

  // Intercept More button in Modern mode to show the grouped 3-section popover
  document.getElementById("rail-more-btn")?.addEventListener(
    "click",
    (e) => {
      if (!isModern() || window.matchMedia("(max-width: 768px)").matches) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      renderMorePopover();
      togglePopover("ml-more-popover", "rail-more-btn");
      const pop = document.getElementById("ml-more-popover");
      const btn = e.currentTarget as HTMLElement;
      if (pop && !pop.hidden) {
        // the rectangle and the window are in screen pixels, left/top are scaled by the text size
        const zoom = Number(document.documentElement.style.getPropertyValue("--ui-zoom")) || 1;
        const rect = btn.getBoundingClientRect();
        const winH = window.innerHeight / zoom;
        const popW = 268;
        const left = Math.max(8, Math.min(rect.right / zoom + 8, window.innerWidth / zoom - popW - 12));
        pop.style.left = `${left}px`;
        pop.style.right = "auto";
        const popH = Math.min(pop.scrollHeight || 360, winH - 32);
        const top = Math.max(16, Math.min(rect.top / zoom, winH - popH - 16));
        pop.style.top = `${top}px`;
        pop.style.bottom = "auto";
      }
    },
    true,
  );

  // the More menu is placed once, when it opens
  window.addEventListener("resize", () => {
    if (document.getElementById("ml-more-popover")?.hidden === false) closeModernPopovers();
  });

  // Delegated triggers inside More popover & micro-footer
  document.addEventListener("click", (e) => {
    const trig = (e.target as HTMLElement).closest<HTMLElement>("[data-ml-trigger]");
    if (trig) {
      closeModernPopovers();
      const targetId = trig.dataset.mlTrigger;
      if (targetId) document.getElementById(targetId)?.click();
      return;
    }

    // Badge popover toggle on post cards
    const badgeBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(".ml-badge-pill");
    if (badgeBtn) {
      e.stopPropagation();
      const pop = badgeBtn.parentElement?.querySelector<HTMLElement>(".ml-badge-popover");
      if (!pop) return;
      const open = !pop.hidden;
      closeModernPopovers();
      pop.hidden = open;
      badgeBtn.setAttribute("aria-expanded", String(!open));
      return;
    }

    if (!(e.target as HTMLElement).closest(".ml-popover, .ml-more-popover, .ml-profile-menu, .ml-badge-wrap, #rail-more-btn, #ml-rail-profile-card, #ml-filter-btn, #ml-scope-more-btn")) {
      closeModernPopovers();
    }
  });

  // Bottom mini-profile quick menu
  document.getElementById("ml-rail-profile-card")?.addEventListener("click", () => togglePopover("ml-profile-menu", "ml-rail-profile-card"));
  document.getElementById("ml-qm-theme")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("theme-toggle-btn")?.click();
  });
  document.getElementById("ml-qm-width")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("width-toggle-btn")?.click();
  });
  document.getElementById("ml-qm-saved")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("scope-saved-btn")?.click();
  });
  document.getElementById("ml-qm-identity")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("open-identity-btn")?.click();
  });
  document.getElementById("ml-qm-settings")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("settings-open-btn")?.click();
  });

  // Sticky feed scope & filter popovers
  document.getElementById("ml-scope-more-btn")?.addEventListener("click", () => togglePopover("ml-scope-more-popover", "ml-scope-more-btn"));
  document.getElementById("ml-scope-saved-item")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("scope-saved-btn")?.click();
  });
  document.getElementById("ml-scope-myposts-item")?.addEventListener("click", () => {
    closeModernPopovers();
    document.getElementById("scope-myposts-btn")?.click();
  });
  document.getElementById("ml-filter-btn")?.addEventListener("click", () => {
    syncFilters();
    togglePopover("ml-filter-popover", "ml-filter-btn");
  });
  document.getElementById("ml-filter-sorts")?.addEventListener("click", (e) => {
    const sort = (e.target as HTMLElement).closest<HTMLElement>("[data-ml-sort]")?.dataset.mlSort;
    if (!sort) return;
    document.querySelector<HTMLButtonElement>(`.sort-btn[data-sort="${sort}"]`)?.click();
    syncFilters();
    closeModernPopovers();
  });
  document.getElementById("ml-filter-cats")?.addEventListener("click", (e) => {
    const cat = (e.target as HTMLElement).closest<HTMLElement>("[data-ml-cat]")?.dataset.mlCat;
    if (!cat) return;
    document.querySelector<HTMLButtonElement>(`.cat-btn[data-cat="${cat}"]`)?.click();
    syncFilters();
    closeModernPopovers();
  });

  // Unified composer toolbar
  document.getElementById("ml-comp-media-btn")?.addEventListener("click", () => {
    document.querySelector<HTMLButtonElement>('.composer-tab[data-type="moment"]')?.click();
    syncComposerToolbarState();
    document.getElementById("post-file-picker")?.click();
  });
  document.getElementById("ml-comp-gif-btn")?.addEventListener("click", () => document.getElementById("composer-gif-btn")?.click());
  // the tab also changes by itself, when a GIF is chosen; on the parent, so it runs after the tab's own handler
  document.querySelector(".composer-tabs")?.addEventListener("click", syncComposerToolbarState);
  document.getElementById("ml-comp-poll-btn")?.addEventListener("click", () => {
    document.getElementById("poll-toggle-btn")?.click();
    syncComposerToolbarState();
  });
  document.getElementById("ml-comp-event-btn")?.addEventListener("click", () => {
    const isEvent = document.querySelector<HTMLElement>(".composer-tab.active")?.dataset.type === "event";
    document.querySelector<HTMLButtonElement>(`.composer-tab[data-type="${isEvent ? "thought" : "event"}"]`)?.click();
    syncComposerToolbarState();
  });
  document.getElementById("ml-comp-living-btn")?.addEventListener("click", () => {
    document.getElementById("living-toggle-btn")?.click();
    syncComposerToolbarState();
  });
  document.getElementById("ml-composer-dest-select")?.addEventListener("change", (e) => {
    const src = document.getElementById("composer-community-select") as HTMLSelectElement | null;
    if (src) {
      src.value = (e.target as HTMLSelectElement).value;
      src.dispatchEvent(new Event("change", { bubbles: true }));
    }
  });
  const caption = document.getElementById("post-caption") as HTMLTextAreaElement | null;
  caption?.addEventListener("input", () => {
    if (!isModern()) return;
    caption.style.height = "auto";
    caption.style.height = `${Math.min(caption.scrollHeight, 260)}px`;
  });

  // Right sidebar unified search, node status, trending, radio
  const mlSearch = document.getElementById("ml-sidebar-search") as HTMLInputElement | null;
  const feedSearch = document.getElementById("feed-search-input") as HTMLInputElement | null;
  mlSearch?.addEventListener("input", () => {
    if (!feedSearch) return;
    feedSearch.value = mlSearch.value;
    feedSearch.dispatchEvent(new Event("input", { bubbles: true }));
    syncSearchMirror();
  });
  mlSearch?.addEventListener("keydown", (e) => {
    if (imeComposing(e)) return;
    if (e.key === "Enter") {
      e.preventDefault();
      document.getElementById("global-search-btn")?.click();
    }
  });
  document.getElementById("ml-sidebar-gsearch-btn")?.addEventListener("click", () => document.getElementById("global-search-btn")?.click());
  document.getElementById("ml-node-status-btn")?.addEventListener("click", () => document.getElementById("open-tree-btn")?.click());
  document.getElementById("ml-sidebar-radio")?.addEventListener("click", () => document.getElementById("open-radio-btn")?.click());
  document.getElementById("ml-sidebar-trending")?.addEventListener("click", (e) => {
    const tag = (e.target as HTMLElement).closest<HTMLElement>("[data-ml-trend]")?.dataset.mlTrend;
    if (!tag) return;
    document.querySelector<HTMLButtonElement>(`#trending-tags .trend-chip[data-tag="${CSS.escape(tag)}"]`)?.click();
  });

  // Floating Chat Dock
  const toggleDock = () => {
    if (!deps.requireIdentity(t("use chat"))) return;
    dockOpen = !dockOpen;
    const panel = document.getElementById("ml-dock-panel");
    if (panel) panel.hidden = !dockOpen;
    document.getElementById("ml-dock-toggle-btn")?.setAttribute("aria-expanded", String(dockOpen));
    if (dockOpen) setDockMode(dockPeer);
  };
  document.getElementById("ml-dock-toggle-btn")?.addEventListener("click", toggleDock);
  document.getElementById("ml-dock-close-btn")?.addEventListener("click", () => {
    dockOpen = false;
    const panel = document.getElementById("ml-dock-panel");
    if (panel) panel.hidden = true;
    document.getElementById("ml-dock-toggle-btn")?.setAttribute("aria-expanded", "false");
  });
  document.getElementById("ml-dock-back-btn")?.addEventListener("click", () => setDockMode(null));
  document.getElementById("ml-dock-open-full-btn")?.addEventListener("click", () => {
    const p = dockPeer;
    dockOpen = false;
    const panel = document.getElementById("ml-dock-panel");
    if (panel) panel.hidden = true;
    if (p) deps.openChatWithPeer(p);
    else document.getElementById("open-chat-btn")?.click();
  });
  document.getElementById("ml-dock-list")?.addEventListener("click", (e) => {
    const peer = (e.target as HTMLElement).closest<HTMLElement>("[data-dock-peer]")?.dataset.dockPeer;
    if (peer) setDockMode(peer);
  });
  document.getElementById("ml-dock-hide-btn")?.addEventListener("click", () => {
    if (!dockPeer) return;
    const peer = dockPeer;
    setDockMode(null);
    deps.hideAuthorWithToast(peer);
  });
  document.getElementById("ml-dock-report-btn")?.addEventListener("click", async () => {
    if (!dockPeer || !deps.getIdentity()) return;
    const targetId = dockLastIncomingId ?? "chat";
    try {
      await freenet.reportPost(dockPeer, targetId, "Reported from quick chat dock");
      showToast(t("Report submitted"), "info");
    } catch (err) {
      showToast(t("Could not submit report: {error}", { error: err instanceof Error ? err.message : String(err) }), "error");
    }
    const menuEl = document.getElementById("ml-dock-thread-menu") as HTMLDetailsElement | null;
    if (menuEl) menuEl.open = false;
  });

  const dockInput = document.getElementById("ml-dock-input") as HTMLInputElement | null;
  const dockForm = document.getElementById("ml-dock-form") as HTMLFormElement | null;
  dockInput?.addEventListener("keydown", (e) => {
    if (imeComposing(e)) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      dockForm?.requestSubmit();
    }
  });
  dockForm?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const id = deps.getIdentity();
    if (!id || !dockPeer || !dockInput) return;
    const text = dockInput.value.trim();
    if (!text) return;
    if (!(await deps.okToPublish(text))) return;
    dockInput.value = "";
    const peer = dockPeer;
    try {
      await freenet.sendChatMessage(id, peer, text);
      if (dockPeer === peer) void renderDockThread(peer);
    } catch (err) {
      dockInput.value = text;
      showToast(t("Could not send message: {error}", { error: err instanceof Error ? err.message : String(err) }), "error");
    }
  });

  // Escape closes popovers or Quick Compose modal cleanly
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const modal = document.getElementById("ml-compose-modal");
    if (composeModalOpen || (!!modal && modal.style.display !== "none")) {
      e.stopPropagation();
      closeModernComposeModal();
      return;
    }
    closeModernPopovers();
  });

  // Live mirrors for existing controls
  onChatBadgeChange(() => {
    if (isModern()) syncModernLayoutUi();
  });

  const observeTargets = ["composer-community-select", "blocklists-badge", "open-debug-btn", "sidebar-avatar", "sidebar-name", "sidebar-handle", "feed-search-freenet"];
  const mo = new MutationObserver(() => {
    if (!isModern()) return;
    syncComposerDest();
    syncProfileMirror();
    syncSearchMirror();
    renderMorePopover();
  });
  for (const tid of observeTargets) {
    const el = document.getElementById(tid);
    if (el) mo.observe(el, { childList: true, characterData: true, attributes: true, subtree: true });
  }

  syncModernLayoutUi();
}
