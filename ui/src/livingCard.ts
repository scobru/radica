// What a living post (livingPosts.ts) shows on its card, in the single post view and on the Living Tree: HTML and texts.
import { escapeHtml } from "./html.ts";
import { t, tn, uiLocale } from "./i18n.ts";
import { DAY_MS, type Life } from "./livingPosts.ts";

const HOUR_MS = 3_600_000;

/** One small leaf; `dry` yellow and drooping, `off` a day it no longer has. */
export const leafSvg = (kind: "" | "dry" | "off" = ""): string =>
  `<svg class="lv-leaf${kind && ` ${kind}`}" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 20C4 10 10 4 20 4C20 14 14 20 5 20Z"/><path class="vein" d="M3.5 21.5L14 10"/></svg>`;
const dropSvg = (full: boolean): string =>
  `<svg viewBox="0 0 24 24" class="svg-icon icon-sm${full ? " lv-drop-full" : ""}" aria-hidden="true"><path d="M12 2.7l5.7 5.7a8 8 0 1 1-11.3 0z"/></svg>`;

/** In its last day. */
export const isDry = (life: Life): boolean => life.state === "alive" && life.left < DAY_MS;
/** Watered in the last 24 hours, by anyone who counts. */
export const isInBloom = (life: Life, now = Date.now()): boolean => life.wateredAt !== null && now - life.wateredAt < DAY_MS;

export function lifeText({ state, left }: Pick<Life, "state" | "left">): string {
  if (state === "withered") return t("Withered");
  if (state === "checking") return t("Past its time, no watering found yet");
  if (left >= 2 * DAY_MS) return tn(Math.round(left / DAY_MS), "Lives {n} more day", "Lives {n} more days");
  const hours = Math.floor((left % DAY_MS) / HOUR_MS);
  if (left >= DAY_MS) return hours ? tn(hours, "Lives 1 more day and {n} hour", "Lives 1 more day and {n} hours") : tn(1, "Lives {n} more day", "Lives {n} more days");
  return hours ? tn(hours, "Withers in {n} hour", "Withers in {n} hours") : t("Withers in less than an hour");
}

/** Why a post that is gone is not shown. */
export const goneText = (life: Life): string =>
  life.state === "withered"
    ? t("This post has withered: nobody watered it in time.")
    : t("This post is past its time, and no watering has been found yet. Radica cannot tell for now if it is still alive.");

const daysHtml = (life: Life): string => {
  const days = Math.ceil(life.left / DAY_MS);
  return `<span class="lv-days" aria-hidden="true">${Array.from({ length: 7 }, (_, i) => leafSvg(i < days ? (isDry(life) ? "dry" : "") : "off")).join("")}</span>`;
};

/** "Watered by you, Anna and 2 more"; the names open their profile. */
export function wateredByHtml(life: Life, me: string, nameOf: (pubkey: string) => string): string {
  const keys = [...life.waterers].sort((a, b) => Number(b === me) - Number(a === me));
  if (!keys.length) return "";
  const names = keys
    .slice(0, 3)
    .map((k) => (k === me ? t("you##watered by") : `<span class="author-clickable" data-author="${escapeHtml(k)}">${escapeHtml(nameOf(k))}</span>`))
    .join(", ");
  const more = keys.length - 3;
  return more > 0 ? tn(more, "Watered by {names} and {n} more", "Watered by {names} and {n} more", { names }) : t("Watered by {names}", { names });
}

/** Seven leaves and the time left, then `note` (HTML). */
export const stripHtml = (life: Life, note = ""): string =>
  `<div class="lv-strip${life.state !== "alive" || isDry(life) ? " dry" : ""}">${daysHtml(life)}<b>${lifeText(life)}</b>${note ? `<span>${note}</span>` : ""}</div>`;

/** When a new UTC day starts, in local time. */
const nextWateringTime = (now = Date.now()): string =>
  new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS).toLocaleString(uiLocale(), { weekday: "long", hour: "2-digit", minute: "2-digit" });

/** Water, Watered (this post, today) or Tomorrow (`spent`: another post today). `cls`: the button's look where it is drawn. */
export function waterButtonHtml(post: { id: string; author: string }, life: Life, spent: boolean, cls = "action-btn"): string {
  if (life.state !== "alive") return "";
  const used = life.mine || spent;
  const title = life.mine
    ? t("You watered this post today. You can water again from {when}.", { when: nextWateringTime() })
    : spent
      ? t("You already watered a post today. You can water again from {when}.", { when: nextWateringTime() })
      : t("Water this post: it lives longer. You can water one post a day.");
  // not `disabled`: pressing it still says when the next watering is, on phones and for screen readers too
  return `<button type="button" class="${cls} btn-icon-text lv-water${life.mine ? " done" : ""}" data-post-id="${escapeHtml(post.id)}" data-author="${escapeHtml(post.author)}" title="${escapeHtml(title)}"${used ? ` aria-disabled="true"` : ""}>${dropSvg(life.mine)}<span>${life.mine ? t("Watered") : spent ? t("Tomorrow") : t("Water")}</span></button>`;
}
