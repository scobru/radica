// Global search (TASK-167): what Ctrl+K finds, only among what is already loaded. Pure: no DOM, storage or network.
// Direct messages, room messages and mail have no input here on purpose.
import { parseArticleCaption } from "./articles.ts";
import { hashtagsIn, maskText, plainCaption } from "./caption.ts";
import { shouldHideUnjoinedCommunityPost } from "./guestMode.ts";
import { shortenKey } from "./html.ts";
import { msg, t } from "./i18n.ts";
import { isPostDeletedInCommunity } from "./logfold.ts";
import type { ModerationPolicy } from "./moderationPolicy.ts";
import { isFuture } from "./topPosts.ts";
import type { Community, Post } from "./types.ts";
import { personaName } from "./whoiam.ts";

export type SearchKind = "page" | "person" | "tag" | "community" | "room" | "post";

export interface SearchItem {
  kind: SearchKind;
  /** Rail button id, public key, tag (without #), community id, room id or post id. */
  id: string;
  /** A post's author. */
  author?: string;
  /** Plain text, already masked: escape it. */
  label: string;
  detail?: string;
  /** What the query is matched on: folded, not masked. Never show it. */
  fields: string[];
  /** Public key, matched by prefix only. */
  key?: string;
}

/** Pages by rail button id, named by the page's aria-label. */
export const SEARCH_PAGES: readonly { id: string; label: string }[] = [
  { id: "rail-home-btn", label: msg("Back to the feed") },
  { id: "open-chat-btn", label: msg("Chat") },
  { id: "open-mail-btn", label: msg("Mail") },
  { id: "open-notifs-btn", label: msg("Activity") },
  { id: "open-media-btn", label: msg("Moments") },
  { id: "open-tube-btn", label: msg("Tube") },
  { id: "open-tree-btn", label: msg("Tree") },
  { id: "open-communities-btn", label: msg("Communities") },
  { id: "open-rooms-btn", label: msg("Rooms") },
  { id: "open-articles-btn", label: msg("Articles") },
  { id: "open-music-btn", label: msg("Music") },
  { id: "open-radio-btn", label: msg("Radio") },
  { id: "greenhouse-open-btn", label: msg("Greenhouse") },
  { id: "open-apps-btn", label: msg("Apps") },
  { id: "settings-open-btn", label: msg("Settings") },
  { id: "open-identity-btn", label: msg("Identity") },
  { id: "blocklists-open-btn", label: msg("Blocklists") },
  { id: "updates-open-btn", label: msg("Updates") },
  { id: "open-debug-btn", label: msg("Debug") },
  { id: "open-support-btn", label: msg("Support") },
  { id: "guide-open-btn", label: msg("Guide") },
];

export interface VisiblePostsContext {
  /** `policy.me` is "" for a guest. */
  policy: Pick<ModerationPolicy, "me" | "isPostHidden">;
  communities: Community[];
  /** The Web of Trust cover hides the post's text in the feed. */
  isCovered: (post: Post) => boolean;
  /** Only with My Circle Only on. */
  inCircle?: (author: string) => boolean;
  now?: number;
}

/** The posts the Explore feed would show me with their text, in the order given. */
export function visibleSearchPosts(posts: Iterable<Post>, { policy, communities, isCovered, inCircle, now = Date.now() }: VisiblePostsContext): Post[] {
  const { me } = policy;
  const commByRef = new Map(communities.flatMap((c): [string, Community][] => [[c.id, c], [c.slug, c]]));
  return [...posts].filter((p) => {
    const mine = p.author === me;
    if (policy.isPostHidden(p, { checkCommunity: true }) !== null) return false;
    if (!mine && isFuture(p, now)) return false;
    const c = p.community_id ? commByRef.get(p.community_id) : undefined;
    if (isPostDeletedInCommunity(c, p)) return false;
    if (shouldHideUnjoinedCommunityPost(Boolean(me), false, Boolean(c), Boolean(c?.members.includes(me)), mine)) return false;
    return mine || (!isCovered(p) && (!inCircle || inCircle(p.author)));
  });
}

export interface SearchRoom {
  id: string;
  name: string;
  is_channel?: boolean;
}

export interface SearchSources extends VisiblePostsContext {
  policy: Pick<ModerationPolicy, "me" | "isPostHidden" | "isAuthorHidden" | "hiddenCommunities">;
  posts: Iterable<Post>;
  /** The current caption: the newest edit, else the original. */
  captionOf: (post: Post) => string;
  /** Keys that are not 64-hex are dropped. */
  people: Iterable<string>;
  following: ReadonlySet<string>;
  nameOf: (pubkey: string) => string;
  /** Without the @. */
  handleOf: (pubkey: string) => string | null;
  /** Rooms I am in, with their decrypted names. */
  myRooms: (SearchRoom & { bridges?: Record<string, string> })[];
  /** `roomsPage.listed()`. */
  listedRooms: SearchRoom[];
  /** False for a page whose rail button is hidden (Debug). */
  isPageShown: (buttonId: string) => boolean;
}

const HEX64_RE = /^[0-9a-f]{64}$/;
const LABEL_MAX = 140;
const MIN_KEY_QUERY = 6;

/** Case, accents and runs of spaces do not count. */
const fold = (s: string): string => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
const folded = (...texts: (string | null | undefined)[]): string[] => texts.flatMap((s) => (s && fold(s)) || []);

export function collectSearchItems(s: SearchSources): SearchItem[] {
  const { policy, nameOf, handleOf } = s;
  const items: SearchItem[] = SEARCH_PAGES.filter((p) => s.isPageShown(p.id)).map(({ id, label }) => ({ kind: "page", id, label: t(label), fields: folded(t(label), label) }));

  const namesOf = (pk: string) => {
    const name = nameOf(pk);
    const handle = handleOf(pk);
    // the stand-in for a missing name is a piece of the key: a short query would match everyone
    return [name === `@${shortenKey(personaName(pk))}` ? null : name, handle, handle && `@${handle}`];
  };

  const bridges = new Set(s.myRooms.flatMap((r) => Object.keys(r.bridges ?? {})));
  const people = [...new Set(s.people)].filter((pk) => HEX64_RE.test(pk) && !bridges.has(pk) && !policy.isAuthorHidden(pk));
  for (const pk of people.sort((a, b) => Number(s.following.has(b)) - Number(s.following.has(a)))) {
    const handle = handleOf(pk);
    items.push({ kind: "person", id: pk, label: maskText(nameOf(pk)), detail: handle ? `@${maskText(handle)}` : shortenKey(pk), fields: folded(...namesOf(pk)), key: pk });
  }

  const tags = new Map<string, SearchItem>();
  const posts: SearchItem[] = [];
  for (const p of visibleSearchPosts(s.posts, s).sort((a, b) => b.timestamp - a.timestamp)) {
    const caption = s.captionOf(p);
    for (const tag of hashtagsIn(caption)) {
      const key = tag.toLowerCase();
      if (!tags.has(key)) tags.set(key, { kind: "tag", id: tag, label: `#${maskText(tag)}`, fields: folded(tag, `#${tag}`) });
    }
    const text = plainCaption(caption, nameOf);
    const title = text && plainCaption(parseArticleCaption(caption)?.title ?? "", nameOf);
    const shown = [...maskText(title || text || t("Radica post"))];
    posts.push({
      kind: "post",
      id: p.id,
      author: p.author,
      label: shown.length > LABEL_MAX ? `${shown.slice(0, LABEL_MAX).join("")}…` : shown.join(""),
      detail: maskText(nameOf(p.author)),
      fields: folded(title, text, p.location, ...namesOf(p.author)),
    });
  }
  items.push(...tags.values());

  for (const c of s.communities) {
    if (policy.hiddenCommunities.has(c.id)) continue;
    items.push({ kind: "community", id: c.id, label: maskText(c.name), detail: `r/${maskText(c.slug)}`, fields: folded(c.name, c.slug, `r/${c.slug}`) });
  }

  // mine first: the same room listed publicly is dropped
  const rooms = new Map<string, SearchRoom>();
  for (const r of [...s.myRooms, ...s.listedRooms]) if (!rooms.has(r.id)) rooms.set(r.id, r);
  for (const r of rooms.values()) {
    items.push({ kind: "room", id: r.id, label: maskText(r.name), detail: r.is_channel ? t("Channel") : t("Group"), fields: folded(r.name) });
  }
  return [...items, ...posts];
}

/** 0 exact, 1 prefix, 2 start of a word, 3 contains, Infinity no match. */
function rankField(field: string, q: string): number {
  if (field === q) return 0;
  let at = field.indexOf(q);
  if (at === 0) return 1;
  if (at < 0) return Infinity;
  for (; at > 0; at = field.indexOf(q, at + 1)) if (!/[\p{L}\p{N}]/u.test(field[at - 1])) return 2;
  return 3;
}

function rankItem({ fields, key }: SearchItem, q: string): number {
  const byKey = key && q.length >= MIN_KEY_QUERY && key.startsWith(q) ? (key === q ? 0 : 1) : Infinity;
  return Math.min(byKey, ...fields.map((f) => rankField(f, q)));
}

const KIND_ORDER: SearchKind[] = ["page", "person", "tag", "community", "room", "post"];

/** The groups with results, in a fixed order, best match first. An empty query lists every page. */
export function searchItems(items: SearchItem[], query: string, limit = 5): { kind: SearchKind; items: SearchItem[] }[] {
  const q = fold(query);
  const groups = KIND_ORDER.map((kind) => {
    const ofKind = items.filter((i) => i.kind === kind);
    if (!q) return { kind, items: kind === "page" ? ofKind : [] };
    const ranked = ofKind.map((item) => ({ item, rank: rankItem(item, q) })).filter((r) => r.rank < Infinity);
    return { kind, items: ranked.sort((a, b) => a.rank - b.rank).slice(0, limit).map((r) => r.item) };
  });
  return groups.filter((g) => g.items.length > 0);
}
