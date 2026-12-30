// Rooms page (TASK-156): the groups and channels whose creator shared the invite publicly, checked against each room's own log.
// A share holds the room key: cards carry an index into `shown`, never the link or the key.
import { withBusy } from "./busy.ts";
import { maskText } from "./caption.ts";
import { escapeHtml as esc } from "./html.ts";
import { onUiLang, t, tn } from "./i18n.ts";
import { renderIcon } from "./icons.ts";
import type { LogEntry } from "./logfold.ts";
import { collectRoomShares, foldPublicRoom, listPublicRooms, roomsToRead, type PublicRoom, type RoomShare, type RoomShareSources } from "./publicRooms.ts";
import type { Community } from "./types.ts";

const READS_AT_ONCE = 3;
const VERDICT_MS = 10 * 60_000;

export interface RoomsPageDeps {
  isOpen: () => boolean;
  /** "connecting" until the first connection attempt ends. */
  nodeState: () => "connecting" | "online" | "offline";
  getSources: () => Omit<RoomShareSources, "communities">;
  /** Hidden ones included: `collectRoomShares` drops them and keeps mine. */
  getCommunities: () => Promise<Community[]>;
  /** One bounded read (10 s); throws when it fails. */
  peekRoomLog: (roomId: string) => Promise<LogEntry[]>;
  isMember: (roomId: string) => boolean;
  getAuthorName: (pubkey: string) => string;
  getAuthorAvatar: (pubkey: string) => string;
  requireIdentity: (action: string) => boolean;
  join: (link: string) => Promise<unknown>;
  openRoom: (roomId: string) => void;
  openAuthor: (pubkey: string) => void;
  openPost: (postId: string, author: string) => void;
  openCommunity: (id: string) => void;
  report: (author: string, targetId: string, label: string) => Promise<void>;
  hideAuthor: (pubkey: string) => void;
}

interface Row {
  share: RoomShare;
  name: string;
  is_channel: boolean;
  where: string;
}

export function createRoomsPage(deps: RoomsPageDeps) {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const grid = $("rooms-grid");
  const status = $("rooms-status");
  const empty = $("rooms-empty");
  const search = $<HTMLInputElement>("rooms-search-input");
  const tabs = $("rooms-filter-tabs");
  let tab: "all" | "groups" | "channels" = "all";
  let rows: Row[] = [];
  let shown: Row[] = [];
  let ready = false; // first pass of this opening done
  let unread = 0;
  let lastSig = "";
  let lastDraw = 0;

  const verdicts = new Map<string, PublicRoom | null>();
  const readAt = new Map<string, number>();
  const reading = new Set<string>();
  const failed = new Set<string>();
  let asked = new Set<string>();

  async function read(roomId: string): Promise<void> {
    asked.add(roomId);
    reading.add(roomId);
    try {
      verdicts.set(roomId, foldPublicRoom(await deps.peekRoomLog(roomId), roomId));
      readAt.set(roomId, Date.now());
    } catch {
      if (deps.nodeState() === "online") failed.add(roomId);
      else asked.delete(roomId); // connection lost: read again when it is back
    }
    reading.delete(roomId);
    render();
  }

  /** Collects the shares again, starts the reads still allowed and lists what is verified. Does nothing while closed. */
  async function draw(): Promise<void> {
    if (!deps.isOpen()) return;
    const turn = ++lastDraw;
    const communities = await deps.getCommunities();
    const sources = deps.getSources();
    const shares = collectRoomShares({ ...sources, communities });
    const rooms = await listPublicRooms(shares, verdicts);
    if (turn !== lastDraw || !deps.isOpen()) return;
    if (deps.nodeState() === "online") {
      for (const id of roomsToRead(shares, asked, (r) => verdicts.has(r))) {
        if (reading.size >= READS_AT_ONCE) break;
        void read(id);
      }
    }
    unread = new Set(shares.filter((s) => failed.has(s.roomId)).map((s) => s.roomId)).size;
    rows = rooms.map(({ share, name, is_channel }) => ({
      share,
      name: maskText(name),
      is_channel,
      where:
        share.source === "post"
          ? t("Shared in a post")
          : share.source === "profile"
            ? t("Shared on a profile")
            : t("Shared in {community}", { community: `r/${communities.find((c) => c.id === share.sourceId)?.slug ?? ""}` }),
    }));
    ready = true;
    paint(sources.policy.me);
  }
  const render = (): void => void draw().catch((e) => console.warn("[Rooms] Could not list the rooms:", e));

  const openMenus = () => grid.querySelectorAll<HTMLDetailsElement>("details[open]");

  let me = "";
  function paint(myKey = me): void {
    me = myKey;
    const q = search.value.trim().toLowerCase();
    const list = rows.filter((r) => (tab === "all" || r.is_channel === (tab === "channels")) && r.name.toLowerCase().includes(q));
    const node = deps.nodeState();
    const state = node === "offline" ? "offline" : !ready || node === "connecting" || reading.size ? "checking" : unread ? "unread" : "done";
    status.dataset.state = state;
    const text =
      state === "offline"
        ? t("Your Freenet node is offline: shared rooms cannot be checked now.")
        : state === "checking"
          ? t("Checking shared rooms…")
          : state === "unread"
            ? tn(unread, "{n} room could not be checked. Open this page again to retry.", "{n} rooms could not be checked. Open this page again to retry.")
            : "";
    if (status.textContent !== text) status.textContent = text; // role="status": say it once
    empty.hidden = list.length > 0 || (rows.length ? state === "checking" : state !== "done");
    empty.textContent = rows.length
      ? t("No rooms match your search.")
      : t("No shared rooms yet. To list a room you created, put its invite link in a post, in your bio or in the description of a community you created.");
    $("rooms-count-pill").textContent = tn(list.length, "{n} room", "{n} rooms");

    const cards = list.map((r) => ({ r, by: deps.getAuthorName(r.share.sharer), avatar: deps.getAuthorAvatar(r.share.sharer), member: deps.isMember(r.share.roomId) }));
    // feed polls call render() often: unchanged cards keep their focus
    const sig = JSON.stringify([me, cards.map(({ r, by, avatar, member }) => [r.share.roomId, r.share.source, r.share.sourceId, r.name, r.is_channel, r.where, by, avatar, member])]);
    if (openMenus().length) return; // a repaint would drop the menu under the pointer: its toggle repaints
    shown = list;
    if (sig === lastSig) return;
    lastSig = sig;
    grid.innerHTML = cards
      .map(({ r, by, avatar, member }, i) => {
        const name = esc(r.name);
        const n = esc(by);
        return `<article class="tube-card rooms-card">
  <span class="rooms-kind">${r.is_channel ? t("Channel") : t("Group")}</span>
  <h4 class="tube-title">${name}</h4>
  <div class="tube-meta">
    <button type="button" class="tube-author" data-room-author="${i}" aria-label="${t("Open the profile of {name}", { name: n })}"><img src="${esc(avatar)}" alt="" /><span>${n}</span></button>
    <button type="button" class="tube-author" data-room-source="${i}"><span>${esc(r.where)}</span></button>
  </div>
  <div class="tube-actions">
    ${
      member
        ? `<button type="button" class="btn-secondary btn-sm" data-room-open="${i}" aria-label="${t("Open {name}", { name })}">${t("Open")}</button>`
        : `<button type="button" class="btn-primary btn-sm" data-room-join="${i}" aria-label="${t("Join {name}", { name })}">${t("Join")}</button>`
    }${
      r.share.sharer === me
        ? ""
        : `
    <details class="post-more">
      <summary class="action-btn" aria-label="${t("More actions")}">${renderIcon("moreHorizontal", { className: "icon-sm" })}</summary>
      <div class="post-more-menu">
        <button type="button" class="action-btn" data-room-report="${i}" aria-label="${t("Report room {name}", { name })}">${renderIcon("alertTriangle", { className: "icon-sm" })} ${t("Report")}</button>
        <button type="button" class="action-btn" data-room-hide="${i}" aria-label="${t("Hide author {name}", { name: n })}">${renderIcon("ban", { className: "icon-sm" })} ${t("Hide author")}</button>
      </div>
    </details>`
    }
  </div>
</article>`;
      })
      .join("");
  }

  grid.addEventListener("click", (e) => {
    const target = e.target as HTMLElement;
    const at = (act: string): Row | undefined => {
      const v = target.closest<HTMLElement>(`[data-room-${act}]`)?.getAttribute(`data-room-${act}`);
      return v == null ? undefined : shown[Number(v)];
    };
    const menu = target.closest<HTMLDetailsElement>("details.post-more");
    if (menu && target.closest(".post-more-menu button")) menu.open = false;
    let r: Row | undefined;
    if ((r = at("join"))) {
      const { link } = r.share;
      if (deps.requireIdentity(t("join rooms"))) void withBusy(target.closest<HTMLElement>("[data-room-join]"), t("Joining…"), () => deps.join(link));
    } else if ((r = at("open"))) deps.openRoom(r.share.roomId);
    else if ((r = at("author"))) deps.openAuthor(r.share.sharer);
    else if ((r = at("source"))) {
      const { source, sourceId, sharer } = r.share;
      if (source === "post") deps.openPost(sourceId, sharer);
      else if (source === "community") deps.openCommunity(sourceId);
      else deps.openAuthor(sharer);
    } else if ((r = at("report"))) void deps.report(r.share.sharer, r.share.roomId, r.name);
    else if ((r = at("hide"))) deps.hideAuthor(r.share.sharer);
  });
  grid.addEventListener("toggle", () => paint(), true); // toggle does not bubble
  const selectTab = (next: typeof tab) => {
    tab = next;
    tabs.querySelectorAll<HTMLButtonElement>("[data-rooms-tab]").forEach((b) => {
      b.classList.toggle("active", b.dataset.roomsTab === next);
      b.setAttribute("aria-pressed", String(b.dataset.roomsTab === next));
    });
  };
  tabs.addEventListener("click", (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>("[data-rooms-tab]");
    if (!btn) return;
    selectTab(btn.dataset.roomsTab as typeof tab);
    paint();
  });
  const closeMenus = () => openMenus().forEach((d) => (d.open = false)); // left open by the keyboard, one would hold the results back
  search.addEventListener("input", () => {
    closeMenus();
    paint();
  });

  onUiLang(() => {
    lastSig = "";
    render();
  });

  return {
    /** A new opening, with its own read allowance. `query` (global search) lists the rooms of that name, in every tab. */
    open(query?: string): void {
      if (query !== undefined) {
        search.value = query;
        selectTab("all");
        closeMenus();
      }
      for (const [id, at] of readAt) {
        if (Date.now() - at < VERDICT_MS) continue;
        readAt.delete(id);
        verdicts.delete(id);
      }
      asked = new Set(reading);
      failed.clear();
      rows = [];
      ready = false;
      paint();
      render();
    },
    /** The rooms already verified this session, under the moderation of now, for the global search. Reads nothing; never the link or the key. */
    async listed(communities: Community[]): Promise<{ id: string; name: string; is_channel: boolean }[]> {
      if (!verdicts.size) return [];
      const rooms = await listPublicRooms(collectRoomShares({ ...deps.getSources(), communities }), verdicts);
      return rooms.map(({ share, name, is_channel }) => ({ id: share.roomId, name: maskText(name), is_channel }));
    },
    render,
  };
}
