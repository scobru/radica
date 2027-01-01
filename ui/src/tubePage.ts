// Tube page (TASK-122): the post videos that are not vertical as a grid, All / Following, and one author's videos (channel).
// Watching opens the single post view in watch mode (main.ts), so player, caption and comments are the feed's own.
import { escapeHtml as esc } from "./html.ts";
import { filterVideoReels, videoTitle } from "./reels.ts";
import { videoRef } from "./video.ts";
import { maskText } from "./caption.ts";
import type { Post } from "./types.ts";
import { onUiLang, t, tn } from "./i18n.ts";

export interface TubePageDeps {
  getPosts: () => Post[];
  getMyPubkey: () => string;
  getHiddenAuthors: () => Set<string>;
  getReportedTargets: () => Set<string>;
  getReportedMedia: () => Set<string>;
  getFollowing: () => Set<string>;
  getVerticalVideos: () => ReadonlySet<string>;
  getCaption: (post: Post) => string;
  getAuthorName: (pubkey: string) => string;
  getAuthorAvatar: (pubkey: string) => string;
  formatTimeAgo: (ts: number) => string;
  showMedia: (root: ParentNode) => void;
  openWatch: (post: Post) => void;
  reportPost: (author: string, postId: string) => Promise<void>;
  hideAuthor: (pubkey: string) => void;
  openComposer: () => void;
  requireIdentity: (action: string) => boolean;
}

export function createTubePage(deps: TubePageDeps) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const grid = $("tube-grid");
  const empty = $("tube-empty");
  const countPill = $("tube-count-pill");
  const tabs = $("tube-filter-tabs");
  const channelBar = $("tube-channel-bar");
  const channelName = $("tube-channel-name");
  const channelAvatar = $<HTMLImageElement>("tube-channel-avatar");
  let tab: "all" | "following" = "all";
  let channel: string | null = null;
  let shown: Post[] = [];
  let lastSig = "";

  function render(): void {
    const me = deps.getMyPubkey();
    const list = filterVideoReels(deps.getPosts(), {
      hiddenAuthors: deps.getHiddenAuthors(),
      reported: deps.getReportedTargets(), // includes AI helper holds
      reportedMedia: deps.getReportedMedia(),
      myPubkey: me,
      following: deps.getFollowing(),
      onlyFollowing: !channel && tab === "following",
      author: channel ?? undefined,
      skip: deps.getVerticalVideos(),
    });
    const rows = list.map((p) => {
      const name = deps.getAuthorName(p.author);
      return { p, name, avatar: deps.getAuthorAvatar(p.author), title: maskText(videoTitle(deps.getCaption(p), name, deps.getAuthorName)) };
    });
    // feed polls call render() often: rewriting unchanged cards would flash every poster
    const sig = JSON.stringify([tab, channel, me, rows.map((r) => [r.p.author, r.p.id, r.title, r.name, r.avatar, Boolean(r.p.is_nsfw), r.p.timestamp])]);
    if (sig === lastSig) return;
    lastSig = sig;
    shown = list;

    tabs.hidden = Boolean(channel);
    channelBar.hidden = !channel;
    if (channel) {
      const name = deps.getAuthorName(channel);
      channelName.textContent = name;
      channelAvatar.src = deps.getAuthorAvatar(channel);
      channelAvatar.alt = t("{name}'s picture", { name });
    }
    countPill.textContent = tn(list.length, "{n} video", "{n} videos");
    empty.hidden = list.length > 0;
    empty.textContent = channel
      ? t("No videos from this author.")
      : tab === "following"
        ? t("No videos from people you follow yet.")
        : t("No videos yet. Post one from the composer or Moments.");

    grid.innerHTML = rows
      .map(({ p, name, avatar, title }, i) => {
        const safe = esc(title);
        const n = esc(name);
        const mine = p.author === me;
        return `<article class="tube-card">
  <div class="gram-media tube-thumb${p.is_nsfw ? " nsfw-shielded" : ""}">
    <button type="button" class="tube-thumb-btn" data-tube-watch="${i}" aria-label="${t("Watch {title}", { title: safe })}">
      ${videoRef(p.media_uri)?.posterHash ? `<img class="video-poster" loading="lazy" decoding="async" data-vposter="${esc(p.media_uri)}" alt="" />` : ""}
      <span class="tube-thumb-play" aria-hidden="true">▶${p.is_nsfw ? ` ${t("Sensitive")}` : ""}</span>
    </button>
  </div>
  <h4 class="tube-title" title="${safe}">${safe}</h4>
  <div class="tube-meta">
    <button type="button" class="tube-author" data-tube-channel="${esc(p.author)}" aria-label="${t("Videos by {name}", { name: n })}"><img src="${esc(avatar)}" alt="" /><span>${n}</span></button>
    <span aria-hidden="true">·</span><span>${esc(deps.formatTimeAgo(p.timestamp))}</span>
  </div>
  ${
    mine
      ? ""
      : `<div class="tube-actions">
    <button type="button" class="btn-secondary btn-sm" data-tube-report="${i}" aria-label="${t("Report video {title}", { title: safe })}">${t("Report")}</button>
    <button type="button" class="btn-secondary btn-sm" data-tube-hide="${esc(p.author)}" aria-label="${t("Hide author {name}", { name: n })}">${t("Hide author")}</button>
  </div>`
  }
</article>`;
      })
      .join("");
    deps.showMedia(grid);
  }

  function setChannel(pk: string | null): void {
    channel = pk;
    render();
    grid.closest(".modal-card")?.scrollTo({ top: 0 });
  }

  grid.addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const at = (attr: string) => t.closest<HTMLElement>(`[${attr}]`)?.getAttribute(attr) ?? null;
    let v: string | null;
    if ((v = at("data-tube-watch")) !== null) {
      const p = shown[Number(v)];
      if (p) deps.openWatch(p);
    } else if ((v = at("data-tube-channel"))) setChannel(v);
    else if ((v = at("data-tube-report")) !== null) {
      const p = shown[Number(v)];
      if (p) void deps.reportPost(p.author, p.id);
    } else if ((v = at("data-tube-hide"))) deps.hideAuthor(v);
  });
  tabs.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-tube-tab]");
    if (!btn) return;
    tab = btn.dataset.tubeTab === "following" ? "following" : "all";
    tabs.querySelectorAll<HTMLButtonElement>("[data-tube-tab]").forEach((b) => {
      b.classList.toggle("active", b === btn);
      b.setAttribute("aria-pressed", String(b === btn));
    });
    render();
  });
  $("tube-channel-back").addEventListener("click", () => setChannel(null));
  $("tube-post-btn").addEventListener("click", () => {
    if (deps.requireIdentity(t("post a video"))) deps.openComposer();
  });

  onUiLang(() => {
    if (!lastSig) return; // never drawn
    lastSig = "";
    render();
  });

  return {
    /** From the rail: back to the whole grid. */
    open(): void {
      channel = null;
      lastSig = "";
      render();
    },
    render,
  };
}
