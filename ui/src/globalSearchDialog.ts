// Global search dialog (TASK-167), markup in index.html. What is found, and in what order, is globalSearch.ts.
import { searchItems, type SearchItem } from "./globalSearch.ts";
import { escapeHtml as esc } from "./html.ts";
import { msg, t } from "./i18n.ts";
import { imeComposing } from "./messengerLogic.ts";
import { openModals } from "./modals.ts";

export interface GlobalSearchDeps {
  /** Everything that can be found now, already moderated and masked. */
  items: () => Promise<SearchItem[]>;
  /** The search is closed by the time this runs. */
  open: (item: SearchItem) => void;
  cloverUrl: (query: string) => string;
}

const GROUP_TITLES: Record<SearchItem["kind"], string> = {
  page: msg("Pages"),
  person: msg("People"),
  tag: msg("Hashtags"),
  community: msg("Communities"),
  room: msg("Rooms"),
  post: msg("Posts"),
};

export function initGlobalSearch(deps: GlobalSearchDeps): void {
  const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
  const modal = $("global-search-modal");
  const input = $<HTMLInputElement>("global-search-input");
  const list = $("global-search-list");
  const status = $("global-search-status");
  const openBtn = $("global-search-btn");
  const closeBtn = $("global-search-close-btn");
  // shortcut: collected once per opening, so a moderation change shows at the next one; refresh on redraw if that is not enough
  let all: SearchItem[] | null = null;
  let shown: SearchItem[] = [];
  let active = 0;
  let turn = 0;

  const rows = () => Array.from(list.querySelectorAll<HTMLElement>(".gsearch-row"));

  function setActive(i: number): void {
    const options = rows();
    active = options.length ? (i + options.length) % options.length : 0;
    options.forEach((r, n) => r.setAttribute("aria-selected", String(n === active)));
    const row = options[active];
    if (row) input.setAttribute("aria-activedescendant", row.id);
    else input.removeAttribute("aria-activedescendant");
    row?.scrollIntoView({ block: "nearest" });
  }

  function render(): void {
    const query = input.value.trim();
    const groups = all ? searchItems(all, query) : [];
    shown = groups.flatMap((g) => g.items);
    let n = 0;
    const row = (item: SearchItem) =>
      `<div class="gsearch-row" role="option" id="gsearch-opt-${n++}"><span class="gsearch-label">${esc(item.label)}</span>${item.detail ? `<span class="gsearch-detail">${esc(item.detail)}</span>` : ""}</div>`;
    list.innerHTML =
      groups
        .map((g) => `<div role="group" aria-labelledby="gsearch-group-${g.kind}"><div class="gsearch-group-title" role="presentation" id="gsearch-group-${g.kind}">${t(GROUP_TITLES[g.kind])}</div>${g.items.map(row).join("")}</div>`)
        .join("") +
      (query && all // not before the results: a quick Enter must not send the query out
        ? `<a class="gsearch-row is-out" role="option" id="gsearch-opt-${n}" tabindex="-1" href="${esc(deps.cloverUrl(query))}" target="_blank" rel="noopener noreferrer"><span class="gsearch-label">${t("Search all of Freenet")}</span><span class="gsearch-detail">Clover Search</span></a>`
        : "");
    input.setAttribute("aria-expanded", String(list.childElementCount > 0));
    status.textContent = all && query && !shown.length ? t("No results") : "";
    list.scrollTop = 0;
    setActive(0);
  }

  openBtn.addEventListener("click", () => {
    if (modal.style.display !== "none" || document.querySelector(".app-dialog-backdrop, .lightbox, .gif-picker-overlay")) return;
    const typed = openBtn.getClientRects().length ? $<HTMLInputElement>("feed-search-input").value : "";
    modal.style.display = "flex";
    if (openModals().at(-1) !== modal) return void (modal.style.display = "none"); // something above it is waiting for an answer
    all = null;
    input.value = typed;
    render();
    input.focus();
    input.select();
    const mine = ++turn;
    void deps.items().then(
      (items) => {
        if (mine !== turn) return;
        all = items;
        render();
      },
      (e) => {
        console.warn("[Search] Could not collect what to search:", e);
        if (mine !== turn) return;
        all = [];
        render();
        status.textContent = t("Could not search. Close and try again.");
      },
    );
  });

  closeBtn.addEventListener("click", () => {
    modal.style.display = "none";
    turn++;
    all = null;
    shown = [];
    list.innerHTML = "";
  });

  input.addEventListener("input", render);

  list.addEventListener("click", (e) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>(".gsearch-row");
    if (!row) return;
    const item = shown[rows().indexOf(row)]; // none for the last row, a link
    if (!item) return void setTimeout(() => closeBtn.click()); // after the browser has followed it
    closeBtn.click();
    deps.open(item);
  });

  // stopped here: Reels takes the arrows on `document`, and Escape would also close what is behind
  modal.addEventListener("keydown", (e) => {
    if (imeComposing(e)) return;
    if (e.key === "Escape") closeBtn.click();
    else if (e.key === "ArrowDown") setActive(active + 1);
    else if (e.key === "ArrowUp") setActive(active - 1);
    else if (e.key === "Enter" && e.target === input) rows()[active]?.click();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
}
