// Dedicated Communities (Reddit-style r/slug) rail page: pills, hero, composer, toolbar, threads, sidebar.
// Moved out of main.ts; initCommunitiesRail runs where the block was.
import { keepCommentBoxes } from "./domPatch.ts";
import { freenet } from "./freenet";
import { findCommunities, slugOf } from "./communityFinder";
import {
  computeNetScore,
  sortRedditThreads,
  splitThreadTitleAndBody,
  flairInfoForPost,
  formatThreadComposeCaption,
  type RedditSort,
  type RedditFlairFilter,
  type RedditViewMode,
} from "./communitiesPage.ts";
import { linkify, maskText, renderCaption, renderPost, renderComment, nodeOrigin } from "./caption.ts";
import { deltaCard, fillDelta } from "./delta.ts";
import { ortoCard, fillOrto } from "./orto.ts";
import { asocialCard, fillAsocial } from "./asocial.ts";
import { fhCard, fillFh } from "./fh.ts";
import { wormholeCard, fillWormhole } from "./wormhole.ts";
import { freetreeCard } from "./freetree.ts";
import { sporeRadioCard } from "./sporeRadio.ts";
import { fillFreetunes, freetunesCard } from "./freetunes.ts";
import { freenamesCard, fillFreenames } from "./freenames.ts";
import { promptDialog, showRetryToast, showToast } from "./dialogs.ts";
import { imeComposing } from "./messengerLogic.ts";
import { t, tn, uiLocale } from "./i18n.ts";
import { escapeHtml, safeUrl } from "./html.ts";
import { repostCard, repostRef, repostText, type RepostRef } from "./repost.ts";
import { canEditCommunity, isPostDeletedInCommunity } from "./logfold";
import { checkUploadImage } from "./moderation";
import type { ModerationPolicy } from "./moderationPolicy.ts";
import { buildCommentTree, flattenCommentTree } from "./commentThread.ts";
import { renderIcon } from "./icons";
import { generateDefaultAvatar, compressPostImageFile } from "./avatar";
import type { Community, Post, PostCategory, UserIdentity } from "./types.ts";
import { isSaved, toggleSaved } from "./savedPosts.ts";
import { likers } from "./types.ts";
import { fillFreepolls, freepollsCard, freepollsLink, type PollNet } from "./freepolls.ts";
import { dataUrlBytes, keepMedia, MEDIA_PREFIX } from "./media.ts";
import { solvePoW, POST_POW_BITS, type PoWProof } from "./pow.ts";
import { videoRef } from "./video.ts";
import { toggleCommentLikeFromButton, deleteCommentFromCard, modDeleteFromCard, deletePostFromCard, toggleLikeFromCard, toggleDislikeFromCard, submitCommentFromCard, openSharePostModal, collapsedKeysForPost, commentReplyBannerHtml, commentEditBtnHtml, commentEditorHtml } from "./postActions.ts";
import { selectCommunity, renderCommunities, openCreateCommunityDialog, openModerationPanel } from "./communities.ts";

/** main.ts state the block reads and writes: live getters/setters, the variables stay in main.ts. */
export interface CommunitiesRailState {
  activeCommunity: Community | null;
  allCommunities: Community[];
  selectedRedditCommunity: Community | null;
  recentPostTimestamps: number[];
  readonly currentIdentity: UserIdentity | null;
  readonly timelinePosts: Post[];
  readonly recentPostContents: string[];
  lastPostTime: number;
  readonly vouchedForAll: boolean;
}

/** What the block needs from main.ts. */
export interface CommunitiesRailDeps {
  state: CommunitiesRailState;
  amGlobalMod(): boolean;
  amVouched(): boolean;
  closeRailPages(except?: HTMLElement): void;
  eventDetailsHtml(post: Post, caption: string, cls: string): string;
  fillReposts(root: ParentNode): void;
  formatTimeAgo(ts: number): string;
  getAuthorAvatarUrl(pubkey: string): string;
  getAuthorDisplayName(pubkey: string): string;
  getModerationPolicy(knownPosts?: Iterable<Post>): ModerationPolicy;
  hideCommunityForAll(id: string, reason?: string): Promise<void>;
  isJoined(c: Community): boolean;
  isOpen(el: HTMLElement): boolean;
  loadCommunities(): Promise<Community[]>;
  okToPublish(text: string): Promise<boolean>;
  openPostLink(this: HTMLAnchorElement, e: Event): void;
  openSinglePostModal(postId: string, author: string): Promise<void>;
  openUserProfile(pubkey: string): unknown;
  playVideoFullscreen(uri: string): void;
  postImagesHtml(uri: string, alts?: readonly string[]): string;
  renderTimeline(): void;
  requireIdentity(action?: string): boolean;
  setHtmlIfChanged(el: Element, html: string): boolean;
  showMedia(root: ParentNode): void;
  stageRepost(ref: RepostRef | null): void;
  reportContentTarget(author: string, postId: string): Promise<void>;
  hideAuthorWithToast(pubkey: string): void;
  HEX64: RegExp;
  SAFE_ID: RegExp;
  NSFW_BLOCK: number;
  NSFW_SENSITIVE: number;
  POST_COOLDOWN_MS: number;
  MAX_POSTS_PER_MINUTE: number;
  hiddenCommunityIds(): Map<string, string>;
  pollNet: PollNet;
  communitiesModal: HTMLElement;
  openCommunitiesBtn: HTMLButtonElement | null;
}

let S: CommunitiesRailState;
let amGlobalMod: CommunitiesRailDeps["amGlobalMod"];
let amVouched: CommunitiesRailDeps["amVouched"];
let closeRailPages: CommunitiesRailDeps["closeRailPages"];
let eventDetailsHtml: CommunitiesRailDeps["eventDetailsHtml"];
let fillReposts: CommunitiesRailDeps["fillReposts"];
let formatTimeAgo: CommunitiesRailDeps["formatTimeAgo"];
let getAuthorAvatarUrl: CommunitiesRailDeps["getAuthorAvatarUrl"];
let getAuthorDisplayName: CommunitiesRailDeps["getAuthorDisplayName"];
let getModerationPolicy: CommunitiesRailDeps["getModerationPolicy"];
let hideCommunityForAll: CommunitiesRailDeps["hideCommunityForAll"];
let isJoined: CommunitiesRailDeps["isJoined"];
let isOpen: CommunitiesRailDeps["isOpen"];
let loadCommunities: CommunitiesRailDeps["loadCommunities"];
let okToPublish: CommunitiesRailDeps["okToPublish"];
let openPostLink: CommunitiesRailDeps["openPostLink"];
let openSinglePostModal: CommunitiesRailDeps["openSinglePostModal"];
let openUserProfile: CommunitiesRailDeps["openUserProfile"];
let playVideoFullscreen: CommunitiesRailDeps["playVideoFullscreen"];
let postImagesHtml: CommunitiesRailDeps["postImagesHtml"];
let renderTimeline: CommunitiesRailDeps["renderTimeline"];
let requireIdentity: CommunitiesRailDeps["requireIdentity"];
let setHtmlIfChanged: CommunitiesRailDeps["setHtmlIfChanged"];
let showMedia: CommunitiesRailDeps["showMedia"];
let stageRepost: CommunitiesRailDeps["stageRepost"];
let reportContentTarget: CommunitiesRailDeps["reportContentTarget"];
let hideAuthorWithToast: CommunitiesRailDeps["hideAuthorWithToast"];
let HEX64: RegExp;
let SAFE_ID: RegExp;
let NSFW_BLOCK: number;
let NSFW_SENSITIVE: number;
let POST_COOLDOWN_MS: number;
let MAX_POSTS_PER_MINUTE: number;
let hiddenCommunityIds: CommunitiesRailDeps["hiddenCommunityIds"];
let pollNet: PollNet;
let communitiesModal: HTMLElement;
let openCommunitiesBtn: HTMLButtonElement | null;

// Elements only this block uses (looked up in initCommunitiesRail)
let communitiesCountPill: HTMLElement;
let commPageNewBtn: HTMLButtonElement;
let communitiesCloseBtn: HTMLButtonElement;
let commPageSearch: HTMLInputElement;
let commPagePills: HTMLElement;
let redditSubHero: HTMLElement;
let redditPostCommSelect: HTMLSelectElement;
let redditFlairTabs: HTMLElement;
let redditPostTitle: HTMLInputElement;
let redditPostBody: HTMLTextAreaElement;
let redditEventFields: HTMLElement;
let redditEventLocation: HTMLInputElement;
let redditEventDate: HTMLInputElement;
let redditPostPreview: HTMLElement;
let redditPostPreviewImg: HTMLImageElement;
let redditPostRemoveImg: HTMLButtonElement;
let redditPostFile: HTMLInputElement;
let redditPostImgBtn: HTMLButtonElement;
let redditPublishBtn: HTMLButtonElement;
let redditToolbar: HTMLElement;
let redditThreadsContainer: HTMLElement;
let redditSidebarContent: HTMLElement;
let commRedditViewBtn: HTMLButtonElement | null;

// --- Dedicated Communities (Reddit-style r/slug) Rail Page ---

let redditSort: RedditSort = "hot";
let redditFlairFilter: RedditFlairFilter = "all";
let redditViewMode: RedditViewMode = "card";
let redditComposeFlair: PostCategory = "thought";
let redditSearchQuery = "";
let redditStagedFile: File | null = null;
let redditPick: File | null = null; // the file being checked; null once the image is removed or published
let redditStagedBlobUrl: string | null = null;
let redditStagedNsfwScore = 0;
const expandedRedditComments = new Set<string>();

function clearRedditStagedImage() {
  if (redditStagedBlobUrl) {
    URL.revokeObjectURL(redditStagedBlobUrl);
    redditStagedBlobUrl = null;
  }
  redditStagedFile = null;
  redditPick = null;
  redditStagedNsfwScore = 0;
  redditPostFile.value = "";
  redditPostPreview.style.display = "none";
  redditPostPreviewImg.src = "";
}

function setRedditComposeFlair(flair: PostCategory) {
  redditComposeFlair = flair;
  redditFlairTabs.querySelectorAll<HTMLButtonElement>(".reddit-flair-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rflair === flair);
  });
  redditEventFields.style.display = flair === "event" ? "grid" : "none";
}

async function createCommunityFromPage(prefillName = "") {
  if (!requireIdentity(t("create a community"))) return;
  const candidate = prefillName.trim() || commPageSearch.value.trim();
  const candidateSlug = slugOf(candidate);
  const exactFromSearch = candidateSlug ? S.allCommunities.find((c) => c.slug === candidateSlug) : undefined;
  const raw =
    prefillName.trim() ||
    (candidate && candidateSlug && !exactFromSearch ? candidate.replace(/^r\//i, "") : "") ||
    ((await promptDialog(t("Enter new community name (e.g. Freenet builders):"))) ?? "").trim();
  if (!raw) return;
  const slug = slugOf(raw);
  if (!slug) {
    showToast(t("Use letters or numbers for the community slug."), "warning");
    return;
  }
  const existing = S.allCommunities.find((c) => c.slug === slug);
  if (existing) {
    S.selectedRedditCommunity = existing;
    renderCommunitiesPage();
    return;
  }
  openCreateCommunityDialog(raw.replace(/^r\//i, ""), slug);
}

function openCommunitiesPage(comm?: Community | null) {
  closeRailPages(communitiesModal);
  if (comm !== undefined) {
    S.selectedRedditCommunity = comm;
  } else if (S.activeCommunity) {
    S.selectedRedditCommunity = S.activeCommunity;
  }
  communitiesModal.style.display = "flex";
  renderCommunitiesPage();
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function renderCommunitiesPage() {
  if (!communitiesModal || !isOpen(communitiesModal)) return;

  const me = S.currentIdentity?.pubkey ?? "";
  const hiddenComms = hiddenCommunityIds();
  const visibleComms = S.allCommunities.filter((c) => !hiddenComms.has(c.id));
  const commById = new Map(visibleComms.map((c) => [c.id, c]));

  if (S.selectedRedditCommunity) {
    const fresh = visibleComms.find((c) => c.id === S.selectedRedditCommunity!.id) ?? null;
    S.selectedRedditCommunity = fresh;
  }

  communitiesCountPill.textContent = tn(visibleComms.length, "{n} community", "{n} communities");

  // Moderation & blocklists filters aligned with main feed
  const policy = getModerationPolicy();

  const validPost = (p: Post): boolean => {
    if (!SAFE_ID.test(p.id) || !HEX64.test(p.author)) return false;
    if (!p.community_id) return false;
    const comm = commById.get(p.community_id);
    if (!comm) return false;
    if (isPostDeletedInCommunity(comm, p)) return false;
    if (policy.isPostHidden(p) !== null) return false;
    return true;
  };

  const allCommPosts = S.timelinePosts.filter(validPost);
  const postCounts = new Map<string, number>();
  for (const p of allCommPosts) {
    if (p.community_id) postCounts.set(p.community_id, (postCounts.get(p.community_id) ?? 0) + 1);
  }

  // Topbar community pills
  const finder = findCommunities({
    communities: visibleComms,
    query: redditSearchQuery,
    sort: "members",
    pinned: (c) => isJoined(c) || c.id === S.selectedRedditCommunity?.id,
    postsIn: postCounts,
    limit: 30,
  });
  const typedSlug = slugOf(redditSearchQuery);
  const slugTaken = typedSlug ? S.allCommunities.some((c) => c.slug === typedSlug) : false;

  const pillsHtml = [
    `<button type="button" class="comm-pill ${!S.selectedRedditCommunity ? "active" : ""}" aria-pressed="${!S.selectedRedditCommunity}" data-comm-id="">${renderIcon("globe", { className: "icon-xs" })} r/all <span class="comm-pill-count">${allCommPosts.length}</span></button>`,
    ...finder.shown.map((c) => {
      const active = S.selectedRedditCommunity?.id === c.id;
      const joinedDot = isJoined(c) ? `<span class="comm-pill-joined" title="${t("Joined")}">●</span>` : "";
      return `<button type="button" class="comm-pill ${active ? "active" : ""}" aria-pressed="${active}" data-comm-id="${escapeHtml(c.id)}" title="${escapeHtml(c.name)}">${joinedDot}r/${escapeHtml(c.slug)} <span class="comm-pill-count">${postCounts.get(c.id) ?? 0}</span></button>`;
    }),
    typedSlug && !slugTaken
      ? `<button type="button" class="comm-pill comm-pill-create" data-create-slug="${escapeHtml(typedSlug)}">+ ${t("Create r/{slug}", { slug: escapeHtml(typedSlug) })}</button>`
      : "",
  ]
    .filter(Boolean)
    .join("");
  setHtmlIfChanged(commPagePills, pillsHtml);

  // Composer community selector (preserve current pick unless empty or stale)
  const prevSelectVal = redditPostCommSelect.value;
  const sortedForSelect = [...visibleComms].sort((a, b) => Number(isJoined(b)) - Number(isJoined(a)) || b.members.length - a.members.length);
  const preferredCommId =
    S.selectedRedditCommunity?.id ||
    (prevSelectVal && commById.has(prevSelectVal) ? prevSelectVal : sortedForSelect[0]?.id ?? "");

  if (sortedForSelect.length === 0) {
    setHtmlIfChanged(redditPostCommSelect, `<option value="">${t("No communities yet — create one first")}</option>`);
  } else {
    setHtmlIfChanged(
      redditPostCommSelect,
      sortedForSelect
        .map(
          (c) =>
            `<option value="${escapeHtml(c.id)}" ${c.id === preferredCommId ? "selected" : ""}>r/${escapeHtml(c.slug)} — ${escapeHtml(c.name)}</option>`,
        )
        .join(""),
    );
  }

  // Subreddit-style hero header
  redditSubHero.style.display = "flex";
  if (S.selectedRedditCommunity) {
    const c = S.selectedRedditCommunity;
    const joined = isJoined(c);
    const canEdit = !!me && canEditCommunity(c, me);
    const isMod = !!me && c.moderators.includes(me);
    const commThreads = postCounts.get(c.id) ?? 0;
    setHtmlIfChanged(
      redditSubHero,
      `
      <div class="reddit-hero-main">
        <div class="reddit-hero-badge">r/${escapeHtml(c.slug)}</div>
        <div class="reddit-hero-titles">
          <h4 class="reddit-hero-name">${escapeHtml(c.name)}</h4>
          <p class="reddit-hero-desc">${c.description ? linkify(c.description) : t("Decentralized Freenet community forum.")}</p>
          <div class="reddit-hero-meta">
            <span>${renderIcon("users", { className: "icon-xs" })} ${tn(c.members.length, "<b>{n}</b> member", "<b>{n}</b> members")}</span>
            <span>·</span>
            <span>${renderIcon("messageSquare", { className: "icon-xs" })} ${tn(commThreads, "<b>{n}</b> thread", "<b>{n}</b> threads")}</span>
            <span>·</span>
            <span>${renderIcon("shield", { className: "icon-xs" })} ${tn(c.moderators.length, "<b>{n}</b> mod", "<b>{n}</b> mods")}</span>
          </div>
        </div>
      </div>
      <div class="reddit-hero-actions">
        <button type="button" class="${joined ? "btn-secondary" : "btn-primary"} btn-sm" data-rhero-action="join">${joined ? `✓ ${t("Joined")}` : `+ ${t("Join")}`}</button>
        <button type="button" class="btn-secondary btn-sm" data-rhero-action="feed" title="${t("View in main feed")}">${t("Feed View")}</button>
        ${canEdit ? `<button type="button" class="btn-secondary btn-sm" data-rhero-action="edit" title="${t("Edit community title, description & linked private group")}">${renderIcon("edit", { className: "icon-xs" })} ${t("Edit")}</button>` : ""}
        ${isMod ? `<button type="button" class="btn-secondary btn-sm" data-rhero-action="mod" title="${t("Open community moderation tools")}">${renderIcon("shield", { className: "icon-xs" })} ${t("Mod")}</button>` : ""}
        ${amGlobalMod() ? `<button type="button" class="btn-secondary btn-sm danger" data-rhero-action="hide" title="${t("Radica moderator: hide community")}">${renderIcon("ban", { className: "icon-xs" })} ${t("Hide")}</button>` : ""}
      </div>
      `,
    );
  } else {
    setHtmlIfChanged(
      redditSubHero,
      `
      <div class="reddit-hero-main">
        <div class="reddit-hero-badge">r/all</div>
        <div class="reddit-hero-titles">
          <h4 class="reddit-hero-name">${t("All Decentralized Communities")}</h4>
          <p class="reddit-hero-desc">${t("Browse popular threads across every community on your Freenet node, or select an r/community pill above.")}</p>
          <div class="reddit-hero-meta">
            <span>${renderIcon("globe", { className: "icon-xs" })} ${tn(visibleComms.length, "<b>{n}</b> community", "<b>{n}</b> communities")}</span>
            <span>·</span>
            <span>${renderIcon("messageSquare", { className: "icon-xs" })} ${tn(allCommPosts.length, "<b>{n}</b> thread", "<b>{n}</b> threads")}</span>
          </div>
        </div>
      </div>
      `,
    );
  }

  // Toolbar active button states
  redditToolbar.querySelectorAll<HTMLButtonElement>(".reddit-sort-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.rsort === redditSort);
  });
  redditToolbar.querySelectorAll<HTMLButtonElement>(".reddit-filter-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.rfilter === redditFlairFilter);
  });
  redditToolbar.querySelectorAll<HTMLButtonElement>(".reddit-view-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.rview === redditViewMode);
  });

  // Filter & sort threads
  const qLower = redditSearchQuery.trim().toLowerCase();
  const threadPool = allCommPosts.filter((p) => {
    if (S.selectedRedditCommunity && p.community_id !== S.selectedRedditCommunity.id) return false;
    const isPoll = Boolean(freepollsLink(p.caption));
    if (redditFlairFilter !== "all") {
      if (redditFlairFilter === "poll" && !isPoll) return false;
      if (redditFlairFilter !== "poll" && (p.category !== redditFlairFilter || isPoll)) return false;
    }
    if (qLower) {
      const comm = commById.get(p.community_id!);
      const authorName = getAuthorDisplayName(p.author).toLowerCase();
      const matchesPost =
        p.caption.toLowerCase().includes(qLower) ||
        authorName.includes(qLower) ||
        (p.location?.toLowerCase().includes(qLower) ?? false) ||
        (comm ? comm.slug.toLowerCase().includes(qLower) || comm.name.toLowerCase().includes(qLower) : false);
      if (!matchesPost) return false;
    }
    return true;
  });

  const dislikersOf = (p: Post) => freenet.postDislikers(p.author, p.id);
  const likesCountOf = (p: Post) => likers(p).length;
  const sortedThreads = sortRedditThreads(
    threadPool,
    redditSort,
    likesCountOf,
    (p) => dislikersOf(p).length,
  );

  // Thread cards
  if (sortedThreads.length === 0) {
    setHtmlIfChanged(
      redditThreadsContainer,
      `
      <div class="reddit-empty-state">
        <div class="reddit-empty-icon">${renderIcon("messageSquare", { className: "icon-lg" })}</div>
        <h4>${S.selectedRedditCommunity ? t("No threads in r/{slug} yet", { slug: escapeHtml(S.selectedRedditCommunity.slug) }) : t("No community threads match this filter")}</h4>
        <p>${S.selectedRedditCommunity ? t("Start the conversation using the thread box above!") : t("Try clearing your search or flair filter, or create a new thread.")}</p>
      </div>
      `,
    );
  } else {
    const cardsHtml = sortedThreads
      .map((post) => {
        const comm = commById.get(post.community_id!);
        const edit = freenet.postEdit(post.author, post.id);
        const rawCaption = edit ? edit.caption : post.caption;
        const ownText = repostRef(rawCaption) ? repostText(rawCaption) : rawCaption;
        const { title, body } = splitThreadTitleAndBody(ownText);
        const postLikers = likers(post);
        const postDislikers = dislikersOf(post);
        const netScore = computeNetScore(postLikers.length, postDislikers.length);
        const isLiked = !!me && postLikers.includes(me);
        const isDisliked = !!me && postDislikers.includes(me);
        const isPoll = Boolean(freepollsLink(rawCaption));
        const flair = flairInfoForPost(post, isPoll);
        const isMyPost = !!me && post.author === me;
        const isCommMod = Boolean(comm && me && comm.moderators.includes(me));
        const saved = !!me && isSaved(me, post);
        const isExpanded = expandedRedditComments.has(post.id);

        const visibleComments = Object.values(post.comments ?? {})
          .filter((c) => c && c.text !== "" && !policy.isCommentHidden(c))
          .sort((a, b) => a.timestamp - b.timestamp);

        const embedRender = body ? renderPost(body, getAuthorDisplayName) : { html: "", card: renderPost(ownText, getAuthorDisplayName).card };
        const embedsHtml =
          embedRender.card +
          freetunesCard(rawCaption) +
          freepollsCard(rawCaption) +
          freenamesCard(rawCaption) +
          deltaCard(rawCaption) +
          ortoCard(rawCaption) +
          asocialCard(rawCaption) +
          fhCard(rawCaption, nodeOrigin()) +
          wormholeCard(rawCaption, nodeOrigin()) +
          freetreeCard(rawCaption, nodeOrigin()) +
          sporeRadioCard(rawCaption) +
          repostCard(rawCaption);

        const mediaHtml = post.media_uri
          ? `<div class="reddit-post-media gram-media ${post.is_nsfw ? "nsfw-shielded" : ""}" id="reddit-media-${escapeHtml(post.id)}">
              ${
                videoRef(post.media_uri)
                  ? `${videoRef(post.media_uri)!.posterHash ? `<img class="video-poster" loading="lazy" decoding="async" data-vposter="${escapeHtml(post.media_uri)}" alt="${t("Video preview")}" />` : ""}<button type="button" class="video-load btn-icon-text" data-video="${escapeHtml(post.media_uri)}">▶ <span>${t("Play video")}</span></button>`
                  : postImagesHtml(post.media_uri, freenet.postAlts(post.author, post.id))
              }
              ${
                post.is_nsfw
                  ? `<div class="nsfw-overlay" data-media-id="reddit-media-${escapeHtml(post.id)}">
                      <div class="nsfw-overlay-card">
                        <div style="font-size: 1.2rem; margin-bottom: 6px; color: #ef4444; display: flex; align-items: center; justify-content: center;">${renderIcon("ban", { className: "icon-lg" })}</div>
                        <div style="font-weight: 700; font-size: 0.9rem;">${t("Sensitive / Adult Media")}</div>
                        <div style="font-size: 0.72rem; color: var(--text-muted); margin-bottom: 10px;">${t("Scanned on-device by Desert Ant")}</div>
                        <button type="button" class="btn-reveal-nsfw btn-icon-text" data-media-id="reddit-media-${escapeHtml(post.id)}">${renderIcon("eye", { className: "icon-xs" })} <span>${t("Click to View")}</span></button>
                      </div>
                    </div>`
                  : ""
              }
            </div>`
          : "";

        const eventMetaHtml = eventDetailsHtml(post, rawCaption, "reddit-event-bar");

        const showExpandedBody = redditViewMode === "card" || isExpanded;

        return `
        <article class="reddit-post-card ${redditViewMode === "compact" ? "compact" : ""}" id="reddit-card-${escapeHtml(post.id)}" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}">
          <div class="reddit-vote-col" aria-label="${t("Thread votes")}">
            <button type="button" class="reddit-vote-btn up ${isLiked ? "active" : ""}" data-raction="upvote" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${isLiked ? t("Remove upvote") : t("Upvote")}" aria-label="${t("Upvote")}">▲</button>
            <span class="reddit-score ${isLiked ? "up" : isDisliked ? "down" : ""}" title="${t("{up} upvotes, {down} downvotes", { up: postLikers.length, down: postDislikers.length })}">${netScore}</span>
            <button type="button" class="reddit-vote-btn down ${isDisliked ? "active" : ""}" data-raction="downvote" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${isDisliked ? t("Remove downvote") : t("Downvote")}" aria-label="${t("Downvote")}">▼</button>
          </div>

          <div class="reddit-post-main">
            <div class="reddit-post-meta">
              ${comm ? `<button type="button" class="reddit-comm-chip" data-select-comm="${escapeHtml(comm.id)}" title="${t("Open r/{slug}", { slug: escapeHtml(comm.slug) })}">r/${escapeHtml(comm.slug)}</button>` : ""}
              <span class="reddit-meta-sep">•</span>
              <span>${t("Posted by {author}", { author: `<span class="author-clickable reddit-author-link" data-author="${escapeHtml(post.author)}">${escapeHtml(getAuthorDisplayName(post.author))}</span>` })}</span>
              <span class="reddit-meta-sep">•</span>
              <span title="${escapeHtml(new Date(post.timestamp).toLocaleString(uiLocale()))}">${formatTimeAgo(post.timestamp)}</span>
              ${edit ? `<span class="reddit-edited-tag">${t("(edited)")}</span>` : ""}
              <span class="reddit-flair ${flair.cssClass}">${renderIcon(flair.icon, { className: "icon-xs" })} ${escapeHtml(flair.label)}</span>
            </div>

            <h4 class="reddit-post-title" data-raction="open-single" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${t("Open post")}">${title ? renderCaption(title, getAuthorDisplayName) : `<span class="reddit-untitled">${renderIcon(flair.icon, { className: "icon-xs" })} ${escapeHtml(t("{flair} thread", { flair: flair.label }))}</span>`}</h4>

            ${showExpandedBody && body && embedRender.html ? `<div class="reddit-post-text">${embedRender.html}</div>` : ""}
            ${showExpandedBody ? eventMetaHtml + embedsHtml + mediaHtml : ""}

            <div class="reddit-post-footer">
              <button type="button" class="reddit-footer-btn ${isExpanded ? "active" : ""}" data-raction="toggle-comments" data-post-id="${escapeHtml(post.id)}">${renderIcon("messageSquare", { className: "icon-xs" })} ${tn(visibleComments.length, "{n} Comment", "{n} Comments")}</button>
              <button type="button" class="reddit-footer-btn" data-raction="open-single" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${t("Open post in standalone view")}">${renderIcon("maximize2", { className: "icon-xs" })} ${t("Open")}</button>
              <button type="button" class="reddit-footer-btn" data-raction="repost" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}">${renderIcon("repeat", { className: "icon-xs" })} ${t("Repost")}</button>
              <button type="button" class="reddit-footer-btn ${saved ? "saved" : ""}" data-raction="save" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}">${renderIcon(saved ? "bookmarkFilled" : "bookmark", { className: "icon-xs" })} ${saved ? t("Saved") : t("Save")}</button>
              <button type="button" class="reddit-footer-btn" data-raction="share" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}">${renderIcon("share2", { className: "icon-xs" })} ${t("Share")}</button>
              ${!isMyPost ? `<button type="button" class="reddit-footer-btn" data-raction="hide-author" data-author="${escapeHtml(post.author)}" title="${t("Hide this author on this device")}">${renderIcon("ban", { className: "icon-xs" })} ${t("Hide")}</button>
              <button type="button" class="reddit-footer-btn danger" data-raction="report" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${t("Report this thread")}">${renderIcon("alertTriangle", { className: "icon-xs" })} ${t("Report")}</button>` : ""}
              ${isMyPost ? `<button type="button" class="reddit-footer-btn danger" data-raction="delete" data-post-id="${escapeHtml(post.id)}">${renderIcon("trash2", { className: "icon-xs" })} ${t("Delete")}</button>` : ""}
              ${isCommMod && !isMyPost && comm ? `<button type="button" class="reddit-footer-btn danger" data-raction="mod-delete" data-post-id="${escapeHtml(post.id)}" data-comm-id="${escapeHtml(comm.id)}">${renderIcon("shield", { className: "icon-xs" })} ${t("Mod Remove")}</button>` : ""}
            </div>

            ${
              isExpanded
                ? `
              <div class="reddit-comments-section">
                <form class="comment-form reddit-comment-form" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}">
                  ${commentReplyBannerHtml(post.id)}
                  <div class="reddit-comment-form-row">
                    <textarea class="comment-input" rows="1" placeholder="${t("Add a comment to this thread…")}"></textarea>
                    <button type="submit" class="btn-primary btn-sm">${t("Reply")}</button>
                  </div>
                </form>
                <div class="reddit-comments-list">
                  ${
                    visibleComments.length === 0
                      ? `<div class="reddit-no-comments">${t("No comments yet. Be the first to reply!")}</div>`
                      : flattenCommentTree(buildCommentTree(visibleComments), collapsedKeysForPost(post.id))
                          .map((item) => {
                            const c = item.node.comment;
                            const commKey = item.node.key;
                            const cLikers = freenet.commentLikers(post.author, post.id, commKey);
                            const isCLiked = !!me && cLikers.includes(me);
                            const replyCls = item.node.depth > 0 ? " is-reply" : "";
                            const replyStyle = item.node.depth > 0 ? ` style="--reply-depth:${item.node.depth};"` : "";
                            const toggleBtn = item.node.descendantCount > 0
                              ? `<button type="button" class="comment-thread-toggle" data-post-id="${escapeHtml(post.id)}" data-key="${escapeHtml(commKey)}" title="${item.collapsed ? t("Expand replies") : t("Collapse replies")}">${item.collapsed ? `+ ${tn(item.hiddenReplies, "{n} reply", "{n} replies")}` : "−"}</button>`
                              : "";
                            return `
                            <div class="reddit-comment-item${replyCls}"${replyStyle}>
                              <div class="reddit-comment-head">
                                <img src="${safeUrl(getAuthorAvatarUrl(c.author))}" alt="" loading="lazy" decoding="async" class="reddit-comment-avatar" onerror="this.onerror=null; this.src='${generateDefaultAvatar(c.author)}'" />
                                <span class="author-clickable reddit-comment-author" data-author="${escapeHtml(c.author)}">${escapeHtml(getAuthorDisplayName(c.author))}</span>
                                <span class="reddit-comment-time">${formatTimeAgo(c.timestamp)}</span>
                                <button type="button" class="comment-like-btn${isCLiked ? " liked" : ""}" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" data-comment-key="${escapeHtml(commKey)}" data-comment-author="${escapeHtml(c.author)}" title="${t("Like comment")}">
                                  <span class="comment-heart">${renderIcon(isCLiked ? "heartFilled" : "heart", { className: "icon-xs", ariaLabel: isCLiked ? t("Liked") : t("Like") })}</span>${cLikers.length > 0 ? `<span class="comment-like-count">${cLikers.length}</span>` : ""}
                                </button>
                                <button type="button" class="comment-reply-btn" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" data-reply-to="${escapeHtml(commKey)}" data-reply-author="${escapeHtml(c.author)}" title="${t("Reply to this comment")}">${t("Reply")}</button>
                                ${toggleBtn}
                                ${c.author === me && c.sig ? `${commentEditBtnHtml(post, commKey)}<button type="button" class="comment-del-btn" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" data-key="${escapeHtml(commKey)}" title="${t("Delete comment")}">✕</button>` : ""}
                              </div>
                              ${commentEditorHtml(post, commKey) ?? `<div class="reddit-comment-body">${renderComment(c.text, getAuthorDisplayName)}</div>`}
                            </div>
                            `;
                          })
                          .join("")
                  }
                </div>
              </div>
              `
                : ""
            }
          </div>
        </article>
        `;
      })
      .join("");
    const restoreCommentBoxes = keepCommentBoxes(redditThreadsContainer);
    setHtmlIfChanged(redditThreadsContainer, cardsHtml);
    restoreCommentBoxes();
  }

  showMedia(redditThreadsContainer);
  fillFreetunes(redditThreadsContainer, (id) => freenet.appContract(id), nodeOrigin(), (pk) => freenet.freetunesArtist(pk));
  fillFreepolls(redditThreadsContainer, pollNet);
  fillFreenames(redditThreadsContainer, freenet);
  fillDelta(redditThreadsContainer, freenet);
  fillOrto(redditThreadsContainer, freenet, { mask: maskText, hidden: getModerationPolicy([]).isAuthorHidden });
  fillAsocial(redditThreadsContainer);
  fillFh(redditThreadsContainer, freenet, nodeOrigin());
  fillWormhole(redditThreadsContainer);
  fillReposts(redditThreadsContainer);

  // Right Sidebar: About Community, Rules, Moderators, Directory
  const aboutCard = S.selectedRedditCommunity
    ? (() => {
        const c = S.selectedRedditCommunity!;
        const joined = isJoined(c);
        const canEdit = !!me && canEditCommunity(c, me);
        return `
        <div class="reddit-sidebar-card">
          <h5>${t("About Community")}</h5>
          <div class="reddit-about-slug">r/${escapeHtml(c.slug)}</div>
          <p class="reddit-about-desc">${c.description ? linkify(c.description) : t("A peer-to-peer Freenet community with signed moderation logs and local-first threads.")}</p>
          <div class="reddit-about-stats">
            <div><b>${c.members.length}</b><span>${t("Members")}</span></div>
            <div><b>${postCounts.get(c.id) ?? 0}</b><span>${t("Threads")}</span></div>
            <div><b>${c.moderators.length}</b><span>${t("Mods")}</span></div>
          </div>
          <div class="reddit-about-btns">
            <button type="button" class="${joined ? "btn-secondary" : "btn-primary"} btn-sm" data-rside-join="${escapeHtml(c.id)}">${joined ? `✓ ${t("Joined")}` : t("Join Community")}</button>
            ${canEdit ? `<button type="button" class="btn-secondary btn-sm" data-rside-edit="${escapeHtml(c.id)}">${renderIcon("edit", { className: "icon-xs" })} ${t("Edit description")}</button>` : ""}
          </div>
        </div>`;
      })()
    : `
      <div class="reddit-sidebar-card">
        <h5>${t("About Radica Communities")}</h5>
        <p class="reddit-about-desc">${t("Explore topic-based decentralized forums hosted directly on Freenet. Upvote top threads, filter by flair, or launch your own r/community.")}</p>
        <div class="reddit-about-stats">
          <div><b>${visibleComms.length}</b><span>${t("Communities")}</span></div>
          <div><b>${allCommPosts.length}</b><span>${t("Threads")}</span></div>
        </div>
      </div>`;

  const rulesCard = `
    <div class="reddit-sidebar-card">
      <h5>${t("Community Etiquette")}</h5>
      <ol class="reddit-rules-list">
        <li>${t("Keep discussions constructive and on-topic.")}</li>
        <li>${t("Tag media and events with the right flair.")}</li>
        <li>${t("Moderators sign removals on the community's Freenet log.")}</li>
        <li>${t("No automated spam or unverified bots.")}</li>
      </ol>
    </div>`;

  const modsCard = S.selectedRedditCommunity
    ? `
      <div class="reddit-sidebar-card">
        <h5>${t("Moderators ({n})", { n: S.selectedRedditCommunity.moderators.length })}</h5>
        <div class="reddit-mods-list">
          ${S.selectedRedditCommunity.moderators
            .map((modPk) => {
              const isSystem = modPk === "system";
              const name = isSystem ? "Radica Genesis" : getAuthorDisplayName(modPk);
              const isFounder = modPk === S.selectedRedditCommunity!.creator;
              return `
              <div class="reddit-mod-row">
                <span class="${isSystem ? "" : "author-clickable"} reddit-mod-name" ${isSystem ? "" : `data-author="${escapeHtml(modPk)}"`}>${escapeHtml(name)}</span>
                <span class="reddit-mod-role">${isFounder ? t("Founder") : t("Mod")}</span>
              </div>`;
            })
            .join("")}
        </div>
        ${me && S.selectedRedditCommunity.moderators.includes(me) ? `<button type="button" class="btn-secondary btn-sm" style="width: 100%; margin-top: 8px;" data-rside-mod="${escapeHtml(S.selectedRedditCommunity.id)}">${renderIcon("shield", { className: "icon-xs" })} ${t("Open Mod Panel")}</button>` : ""}
      </div>`
    : "";

  const directoryItems = [...visibleComms]
    .sort((a, b) => b.members.length - a.members.length)
    .slice(0, 12)
    .map((c) => {
      const joined = isJoined(c);
      const isSelected = S.selectedRedditCommunity?.id === c.id;
      return `
      <div class="reddit-dir-item ${isSelected ? "active" : ""}">
        <button type="button" class="reddit-dir-link" data-rside-select="${escapeHtml(c.id)}">
          <span class="reddit-dir-slug">r/${escapeHtml(c.slug)}</span>
          <span class="reddit-dir-meta">${tn(c.members.length, "{n} members · {threads} threads", "{n} members · {threads} threads", { threads: postCounts.get(c.id) ?? 0 })}</span>
        </button>
        <button type="button" class="reddit-dir-join ${joined ? "joined" : ""}" data-rside-join="${escapeHtml(c.id)}">${joined ? t("Joined") : t("Join")}</button>
      </div>`;
    })
    .join("");

  const directoryCard = `
    <div class="reddit-sidebar-card">
      <h5>${t("Communities Directory")}</h5>
      <div class="reddit-dir-list">
        ${directoryItems || `<div class="reddit-no-comments">${t("No communities yet.")}</div>`}
      </div>
    </div>`;

  setHtmlIfChanged(redditSidebarContent, aboutCard + rulesCard + modsCard + directoryCard);
}

export function initCommunitiesRail(deps: CommunitiesRailDeps) {
  S = deps.state;
  ({
    amGlobalMod, amVouched, closeRailPages, eventDetailsHtml, fillReposts, formatTimeAgo, getAuthorAvatarUrl, getAuthorDisplayName,
    getModerationPolicy, hideCommunityForAll, isJoined, isOpen, loadCommunities, okToPublish, openPostLink, openSinglePostModal,
    openUserProfile, playVideoFullscreen, postImagesHtml, renderTimeline, requireIdentity, setHtmlIfChanged, showMedia, stageRepost,
    reportContentTarget, hideAuthorWithToast, HEX64, SAFE_ID, NSFW_BLOCK, NSFW_SENSITIVE, POST_COOLDOWN_MS, MAX_POSTS_PER_MINUTE, hiddenCommunityIds, pollNet, communitiesModal, openCommunitiesBtn,
  } = deps);

  communitiesCountPill = document.getElementById("communities-count-pill") as HTMLElement;
  commPageNewBtn = document.getElementById("comm-page-new-btn") as HTMLButtonElement;
  communitiesCloseBtn = document.getElementById("communities-close-btn") as HTMLButtonElement;
  commPageSearch = document.getElementById("comm-page-search") as HTMLInputElement;
  commPagePills = document.getElementById("comm-page-pills") as HTMLElement;
  redditSubHero = document.getElementById("reddit-sub-hero") as HTMLElement;
  redditPostCommSelect = document.getElementById("reddit-post-comm-select") as HTMLSelectElement;
  redditFlairTabs = document.getElementById("reddit-flair-tabs") as HTMLElement;
  redditPostTitle = document.getElementById("reddit-post-title") as HTMLInputElement;
  redditPostBody = document.getElementById("reddit-post-body") as HTMLTextAreaElement;
  redditEventFields = document.getElementById("reddit-event-fields") as HTMLElement;
  redditEventLocation = document.getElementById("reddit-event-location") as HTMLInputElement;
  redditEventDate = document.getElementById("reddit-event-date") as HTMLInputElement;
  redditPostPreview = document.getElementById("reddit-post-preview") as HTMLElement;
  redditPostPreviewImg = document.getElementById("reddit-post-preview-img") as HTMLImageElement;
  redditPostRemoveImg = document.getElementById("reddit-post-remove-img") as HTMLButtonElement;
  redditPostFile = document.getElementById("reddit-post-file") as HTMLInputElement;
  redditPostImgBtn = document.getElementById("reddit-post-img-btn") as HTMLButtonElement;
  redditPublishBtn = document.getElementById("reddit-publish-btn") as HTMLButtonElement;
  redditToolbar = document.getElementById("reddit-toolbar") as HTMLElement;
  redditThreadsContainer = document.getElementById("reddit-threads-container") as HTMLElement;
  redditSidebarContent = document.getElementById("reddit-sidebar-content") as HTMLElement;
  commRedditViewBtn = document.getElementById("comm-reddit-view-btn") as HTMLButtonElement | null;

  openCommunitiesBtn?.addEventListener("click", () => {
    openCommunitiesPage(S.activeCommunity ?? S.selectedRedditCommunity);
  });

  commRedditViewBtn?.addEventListener("click", () => {
    if (S.activeCommunity) openCommunitiesPage(S.activeCommunity);
    else openCommunitiesPage();
  });

  communitiesCloseBtn.addEventListener("click", () => {
    communitiesModal.style.display = "none";
  });

  commPageNewBtn.addEventListener("click", () => {
    createCommunityFromPage();
  });

  commPageSearch.addEventListener("input", () => {
    redditSearchQuery = commPageSearch.value;
    renderCommunitiesPage();
  });

  commPagePills.addEventListener("click", (e) => {
    const createBtn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-create-slug]");
    if (createBtn) {
      createCommunityFromPage(commPageSearch.value.trim() || createBtn.dataset.createSlug);
      return;
    }
    const pill = (e.target as HTMLElement).closest<HTMLButtonElement>(".comm-pill[data-comm-id]");
    if (!pill) return;
    const id = pill.dataset.commId || "";
    S.selectedRedditCommunity = id ? S.allCommunities.find((c) => c.id === id) ?? null : null;
    renderCommunitiesPage();
  });

  // a mouse without a horizontal wheel: the vertical one moves the row, then the page once the row is at its end
  commPagePills.addEventListener(
    "wheel",
    (e) => {
      if (e.ctrlKey || e.shiftKey || Math.abs(e.deltaX) >= Math.abs(e.deltaY)) return;
      const before = commPagePills.scrollLeft;
      commPagePills.scrollLeft += e.deltaY * (e.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 16);
      if (commPagePills.scrollLeft !== before) e.preventDefault();
    },
    { passive: false },
  );

  redditSubHero.addEventListener("click", async (e) => {
    const link = (e.target as HTMLElement).closest<HTMLAnchorElement>("a.post-link");
    if (link) {
      openPostLink.call(link, e);
      return;
    }
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-rhero-action]");
    if (!btn) return;
    const action = btn.dataset.rheroAction;
    const comm = S.selectedRedditCommunity;
    if (!comm) return;

    if (action === "join") {
      if (!requireIdentity(t("join communities")) || !S.currentIdentity) return;
      await freenet.toggleJoinCommunity(S.currentIdentity, comm.id);
      S.allCommunities = await loadCommunities();
      S.selectedRedditCommunity = S.allCommunities.find((c) => c.id === comm.id) ?? null;
      if (S.activeCommunity?.id === comm.id) {
        S.activeCommunity = S.selectedRedditCommunity;
        selectCommunity(S.activeCommunity, true);
      }
      renderCommunities();
    } else if (action === "feed") {
      communitiesModal.style.display = "none";
      selectCommunity(comm);
    } else if (action === "edit") {
      openCreateCommunityDialog("", "", comm);
    } else if (action === "mod") {
      openModerationPanel(comm);
    } else if (action === "hide") {
      const reason = (await promptDialog(t("Hide r/{slug} ({name}) for everyone who follows your moderation?\n\nReason (optional):", { slug: comm.slug, name: comm.name }))) ?? null;
      if (reason === null) return;
      await hideCommunityForAll(comm.id, reason);
      if (S.selectedRedditCommunity?.id === comm.id) S.selectedRedditCommunity = null;
      renderCommunities();
      renderTimeline();
    }
  });

  redditFlairTabs.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>(".reddit-flair-tab");
    if (!btn) return;
    const flair = btn.dataset.rflair as PostCategory | undefined;
    if (flair) setRedditComposeFlair(flair);
  });

  redditPostImgBtn.addEventListener("click", () => redditPostFile.click());
  redditPostRemoveImg.addEventListener("click", () => clearRedditStagedImage());

  redditPostFile.addEventListener("change", () => {
    const file = redditPostFile.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      showToast(t("Select an image file."), "warning");
      redditPostFile.value = "";
      return;
    }
    redditPick = file;
    const run = async () => {
      if (redditPick !== file) return;
      const { block, score, retry } = await checkUploadImage(file);
      if (redditPick !== file) return; // removed, or another pick superseded this scan
      if (block) {
        clearRedditStagedImage();
        redditPick = file; // still wanted, if Retry works
        showRetryToast(block, retry, () => void run());
        return;
      }
      redditStagedFile = file;
      if (redditStagedBlobUrl) URL.revokeObjectURL(redditStagedBlobUrl);
      redditStagedBlobUrl = URL.createObjectURL(file);
      redditPostPreviewImg.src = redditStagedBlobUrl;
      redditPostPreview.style.display = "inline-block";
      redditStagedNsfwScore = score;

      if (redditComposeFlair === "thought") setRedditComposeFlair("moment");
    };
    void run();
  });

  redditPublishBtn.addEventListener("click", async () => {
    if (!requireIdentity(t("publish a thread")) || !S.currentIdentity) return;
    const commId = redditPostCommSelect.value;
    if (!commId) {
      showToast(t("Create or choose a community first."), "warning");
      return;
    }

    const title = redditPostTitle.value.trim();
    const body = redditPostBody.value.trim();
    const rawCaption = formatThreadComposeCaption(title, body);
    if (!rawCaption && !redditStagedFile) {
      showToast(t("Write a thread title or attach an image."), "warning");
      return;
    }
    if (redditStagedNsfwScore >= NSFW_BLOCK) {
      showToast(t("Publishing prohibited: image flagged for adult content."), "error");
      return;
    }
    if (rawCaption && !(await okToPublish(rawCaption))) return;

    const isTrustedAuthor = amVouched();
    const requiredCooldownMs = isTrustedAuthor ? POST_COOLDOWN_MS : 15000;
    const now = Date.now();
    if (S.lastPostTime > 0 && now - S.lastPostTime < requiredCooldownMs) {
      const waitSec = Math.ceil((requiredCooldownMs - (now - S.lastPostTime)) / 1000);
      showToast(t("Please wait {n}s before posting again.", { n: waitSec }), "warning");
      return;
    }
    S.recentPostTimestamps = S.recentPostTimestamps.filter((t) => now - t < 60000);
    if (S.recentPostTimestamps.length >= MAX_POSTS_PER_MINUTE) {
      showToast(t("Rate limit: maximum 10 posts per minute."), "warning");
      return;
    }
    const normalizedCaption = rawCaption.toLowerCase().replace(/\s+/g, " ");
    if (normalizedCaption && S.recentPostContents.includes(normalizedCaption)) {
      showToast(t("Duplicate post detected."), "warning");
      return;
    }

    redditPublishBtn.disabled = true;
    redditPublishBtn.textContent = t("Posting…");

    try {
      let mediaUri: string | undefined;
      if (redditStagedFile) {
        redditPublishBtn.textContent = t("Uploading image…");
        const compressed = await compressPostImageFile(redditStagedFile);
        const bytes = dataUrlBytes(compressed) ?? new Uint8Array(await redditStagedFile.arrayBuffer());
        const hash = await freenet.putMedia(bytes);
        keepMedia(hash, bytes); // shown at once, not fetched back
        mediaUri = MEDIA_PREFIX + hash;
      }

      let powProof: PoWProof | undefined;
      if (!S.vouchedForAll) {
        redditPublishBtn.textContent = t("Anti-bot PoW…");
        powProof = await solvePoW(S.currentIdentity.pubkey, now, POST_POW_BITS, "post");
      }

      const loc = redditComposeFlair === "event" ? redditEventLocation.value.trim() || undefined : undefined;
      const evDate = redditComposeFlair === "event" ? redditEventDate.value.trim() || undefined : undefined;
      const post = await freenet.publishPost(
        S.currentIdentity, redditComposeFlair, rawCaption, mediaUri, loc, evDate, commId,
        redditStagedNsfwScore >= NSFW_SENSITIVE, redditStagedNsfwScore, powProof,
      );
      S.timelinePosts.unshift(post); // publishPost does not touch timelinePosts: show it at once
      S.lastPostTime = now;
      S.recentPostTimestamps.push(now);
      if (normalizedCaption) {
        S.recentPostContents.push(normalizedCaption);
        if (S.recentPostContents.length > 5) S.recentPostContents.shift();
      }

      redditPostTitle.value = "";
      redditPostBody.value = "";
      redditEventLocation.value = "";
      redditEventDate.value = "";
      clearRedditStagedImage();
      setRedditComposeFlair("thought");

      const targetComm = S.allCommunities.find((c) => c.id === commId);
      if (targetComm) S.selectedRedditCommunity = targetComm;
      renderCommunitiesPage();
      renderTimeline();
      showToast(t("Thread published!"), "info");
    } catch (err) {
      console.error("Failed to publish community thread:", err);
      showToast(t("Could not publish thread. Please retry."), "error");
    } finally {
      redditPublishBtn.disabled = false;
      redditPublishBtn.textContent = t("Post Thread");
    }
  });

  redditToolbar.addEventListener("click", (e) => {
    const sortBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(".reddit-sort-btn");
    if (sortBtn?.dataset.rsort) {
      redditSort = sortBtn.dataset.rsort as RedditSort;
      renderCommunitiesPage();
      return;
    }
    const filterBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(".reddit-filter-btn");
    if (filterBtn?.dataset.rfilter) {
      redditFlairFilter = filterBtn.dataset.rfilter as RedditFlairFilter;
      renderCommunitiesPage();
      return;
    }
    const viewBtn = (e.target as HTMLElement).closest<HTMLButtonElement>(".reddit-view-btn");
    if (viewBtn?.dataset.rview) {
      redditViewMode = viewBtn.dataset.rview as RedditViewMode;
      renderCommunitiesPage();
    }
  });

  redditThreadsContainer.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;

    const link = target.closest<HTMLAnchorElement>("a.post-link");
    if (link) {
      openPostLink.call(link, e);
      return;
    }

    const commChip = target.closest<HTMLButtonElement>("[data-select-comm]");
    if (commChip?.dataset.selectComm) {
      const comm = S.allCommunities.find((c) => c.id === commChip.dataset.selectComm) ?? null;
      if (comm) {
        S.selectedRedditCommunity = comm;
        renderCommunitiesPage();
      }
      return;
    }

    const authorEl = target.closest<HTMLElement>(".author-clickable");
    if (authorEl?.dataset.author) {
      openUserProfile(authorEl.dataset.author);
      return;
    }

    const nsfwBtn = target.closest<HTMLElement>(".btn-reveal-nsfw, .nsfw-overlay");
    if (nsfwBtn) {
      e.stopPropagation();
      nsfwBtn.closest(".gram-media")?.classList.toggle("revealed");
      return;
    }

    const videoBtn = target.closest<HTMLButtonElement>(".video-load");
    if (videoBtn?.dataset.video) {
      playVideoFullscreen(videoBtn.dataset.video);
      return;
    }

    const cLikeBtn = target.closest<HTMLButtonElement>(".comment-like-btn");
    if (cLikeBtn) {
      await toggleCommentLikeFromButton(cLikeBtn);
      if (isOpen(communitiesModal)) renderCommunitiesPage();
      return;
    }

    const cDelBtn = target.closest<HTMLButtonElement>(".comment-del-btn");
    if (cDelBtn) {
      await deleteCommentFromCard(cDelBtn);
      if (isOpen(communitiesModal)) renderCommunitiesPage();
      return;
    }

    const actionBtn = target.closest<HTMLElement>("[data-raction]");
    if (!actionBtn) return;
    const raction = actionBtn.dataset.raction;
    const postId = actionBtn.dataset.postId;
    const author = actionBtn.dataset.author;

    if (raction === "open-single" && postId && author) {
      void openSinglePostModal(postId, author);
    } else if (raction === "toggle-comments" && postId) {
      if (expandedRedditComments.has(postId)) expandedRedditComments.delete(postId);
      else expandedRedditComments.add(postId);
      renderCommunitiesPage();
    } else if (raction === "upvote" && postId && author) {
      await toggleLikeFromCard(actionBtn);
    } else if (raction === "downvote" && postId && author) {
      await toggleDislikeFromCard(actionBtn);
    } else if (raction === "share" && postId && author) {
      await openSharePostModal(postId, author);
    } else if (raction === "repost" && postId && author) {
      if (!requireIdentity(t("repost"))) return;
      stageRepost({ id: postId, author });
      communitiesModal.style.display = "none";
    } else if (raction === "save" && postId) {
      if (!requireIdentity(t("save posts")) || !S.currentIdentity) return;
      const post = S.timelinePosts.find((p) => p.id === postId);
      if (!post) return;
      showToast(toggleSaved(S.currentIdentity.pubkey, post) ? t("Saved: find it under Saved.") : t("Removed from Saved."), "info");
      renderCommunitiesPage();
    } else if (raction === "delete" && postId) {
      await deletePostFromCard(actionBtn);
    } else if (raction === "mod-delete" && postId) {
      await modDeleteFromCard(actionBtn);
    } else if (raction === "report" && postId && author) {
      await reportContentTarget(author, postId);
      renderCommunitiesPage();
    } else if (raction === "hide-author" && author) {
      hideAuthorWithToast(author);
      renderCommunitiesPage(); // hideAuthorWithToast only schedules a render, which defers while scrolling
    }
  });

  redditThreadsContainer.addEventListener("submit", async (e) => {
    const form = (e.target as HTMLElement).closest<HTMLFormElement>(".reddit-comment-form");
    if (!form) return;
    e.preventDefault();
    await submitCommentFromCard(form);
  });

  redditThreadsContainer.addEventListener("keydown", (e) => {
    if (imeComposing(e)) return;
    const input = e.target as HTMLTextAreaElement;
    if (!input.classList.contains("comment-input")) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      input.closest("form")?.requestSubmit();
    }
  });

  redditSidebarContent.addEventListener("click", async (e) => {
    const target = e.target as HTMLElement;

    const link = target.closest<HTMLAnchorElement>("a.post-link");
    if (link) {
      openPostLink.call(link, e);
      return;
    }

    const authorEl = target.closest<HTMLElement>(".author-clickable");
    if (authorEl?.dataset.author) {
      openUserProfile(authorEl.dataset.author);
      return;
    }

    const selectBtn = target.closest<HTMLElement>("[data-rside-select]");
    if (selectBtn?.dataset.rsideSelect) {
      const comm = S.allCommunities.find((c) => c.id === selectBtn.dataset.rsideSelect) ?? null;
      S.selectedRedditCommunity = comm;
      renderCommunitiesPage();
      return;
    }

    const joinBtn = target.closest<HTMLElement>("[data-rside-join]");
    if (joinBtn?.dataset.rsideJoin) {
      if (!requireIdentity(t("join communities")) || !S.currentIdentity) return;
      const commId = joinBtn.dataset.rsideJoin;
      await freenet.toggleJoinCommunity(S.currentIdentity, commId);
      S.allCommunities = await loadCommunities();
      if (S.selectedRedditCommunity?.id === commId) {
        S.selectedRedditCommunity = S.allCommunities.find((c) => c.id === commId) ?? null;
      }
      if (S.activeCommunity?.id === commId) {
        S.activeCommunity = S.allCommunities.find((c) => c.id === commId) ?? null;
        selectCommunity(S.activeCommunity, true);
      }
      renderCommunities();
      return;
    }

    const editBtn = target.closest<HTMLElement>("[data-rside-edit]");
    if (editBtn?.dataset.rsideEdit) {
      const comm = S.allCommunities.find((c) => c.id === editBtn.dataset.rsideEdit);
      if (comm) openCreateCommunityDialog("", "", comm);
      return;
    }

    const modBtn = target.closest<HTMLElement>("[data-rside-mod]");
    if (modBtn?.dataset.rsideMod) {
      const comm = S.allCommunities.find((c) => c.id === modBtn.dataset.rsideMod);
      if (comm) openModerationPanel(comm);
    }
  });
}

export { renderCommunitiesPage, openCommunitiesPage };
