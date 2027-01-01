// Living posts (TASK-178): a post that withers 7 days after it was published unless people water it. What keeps it alive
// is folded here from the signed waterings in `reactions/<author>` logs, weighed by the reader's web of trust, so two
// readers can see the same post more or less alive. No DOM and no texts.
import { linfaOf, STAGES, type Trust } from "./linfa.ts";
import { utcDay, type Watering } from "./logfold.ts";
import { REFRESH_EVERY_MS } from "./refresh.ts";
import { repostRef } from "./repost.ts";
import { isFuture } from "./topPosts.ts";
import { likers, type Post } from "./types.ts";

const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;
/** A living post's first life, and the most it can ever have ahead. */
export const LIFE_MS = 7 * DAY_MS;
/** What one watering adds, in days, by the reader's trust in who watered. */
export const WATER_WEIGHT = { 1: 1, 2: 0.5, 0: 0.1 } as const;
/** All the time strangers can give one post over its whole life. */
export const STRANGERS_MS = DAY_MS;
/** One friend's watering lifts a post as if it were published this long before it. */
const LIFT_MS = 3 * HOUR_MS;
/** The lives are folded again at least this often: for new posts, a changed hidden list, a future entry now due. */
const REBUILD_MS = 60_000;
export const LOGS_PER_PASS = 10;
export const LOADED_LOGS_MAX = 50;

export type LivingFields = Pick<Post, "id" | "author" | "category" | "timestamp" | "event_date">;

/** The `event_date` that marks a post published at `timestamp` as a living one. */
export const livingUntil = (timestamp: number): string => new Date(timestamp + LIFE_MS).toISOString();

/** No `toISOString` here: it throws on an absurd received timestamp. */
export const isLivingPost = (p: Pick<Post, "category" | "timestamp" | "event_date">): boolean =>
  p.category !== "event" && typeof p.event_date === "string" && p.event_date.length === 24 && p.event_date.endsWith("Z") &&
  Date.parse(p.event_date) === p.timestamp + LIFE_MS;

/** The waterings that may count, by `<post author>:<post id>`: none from the future, and of several by one person on one
 *  UTC day, over all the `[log owner, waterings]` given, only the earliest. */
export function countWaterings(logs: Iterable<readonly [string, readonly Watering[]]>, now: number): Map<string, Watering[]> {
  const first = new Map<string, { owner: string; w: Watering }>();
  for (const [owner, list] of logs) {
    for (const w of list) {
      if (isFuture({ timestamp: w.ts }, now)) continue;
      const k = `${w.by}|${utcDay(w.ts)}`;
      const cur = first.get(k);
      if (!cur || w.ts < cur.w.ts || (w.ts === cur.w.ts && (owner < cur.owner || (owner === cur.owner && w.postId < cur.w.postId)))) first.set(k, { owner, w });
    }
  }
  const out = new Map<string, Watering[]>();
  for (const { owner, w } of first.values()) {
    const k = `${owner}:${w.postId}`;
    const list = out.get(k);
    if (list) list.push(w);
    else out.set(k, [w]);
  }
  return out;
}

export type CountedWatering = { by: string; ts: number; tier: 0 | 1 | 2 };
export type LifeSpan = { end: number; counted: CountedWatering[] };

/** When `post` withers, and the waterings that counted, oldest first. `grown`: whether a stranger has enough Linfa to
 *  count, asked only while the strangers' time for this post is not spent. */
export function lifeOf(post: Pick<Post, "author" | "timestamp">, waterings: readonly Watering[], trust: Trust, grown: (pubkey: string) => boolean): LifeSpan {
  let end = post.timestamp + LIFE_MS;
  let strangers = STRANGERS_MS;
  const counted: CountedWatering[] = [];
  for (const { by, ts } of [...waterings].sort((a, b) => a.ts - b.ts || (a.by < b.by ? -1 : 1))) {
    if (ts > end) break; // withered: it does not come back, and the rest is later still
    if (ts < post.timestamp || by === post.author) continue;
    const tier = trust(by);
    if (tier === 0 && (strangers <= 0 || !grown(by))) continue;
    const water = Math.round(WATER_WEIGHT[tier] * DAY_MS);
    if (tier === 0) strangers -= water; // spent even when the reserve is full, or a flood on a new post would never stop
    end = Math.max(end, Math.min(end + water, ts + LIFE_MS));
    counted.push({ by, ts, tier });
  }
  return { end, counted };
}

/** The time a post is ordered by in "Recent": its own, lifted by the waterings of the last 24 hours (not strangers') and
 *  falling back by itself. A new watering never lowers it. */
export function orderKey(post: Pick<Post, "timestamp">, life: Pick<LifeSpan, "counted">, now: number): number {
  const known = life.counted.filter((w) => w.tier !== 0 && now - w.ts < 2 * DAY_MS);
  let lift = 0;
  for (const { ts } of known) {
    const x = Math.max(0, now - ts) / DAY_MS;
    if (x >= 1) continue;
    const people = new Map<string, number>();
    for (const w of known) if (w.ts <= ts && w.ts > ts - DAY_MS) people.set(w.by, WATER_WEIGHT[w.tier]);
    const weight = [...people.values()].reduce((a, b) => a + b, 0);
    lift = Math.max(lift, Math.max(0, ts - LIFT_MS / weight - post.timestamp) * (1 - x * x));
  }
  return post.timestamp + lift;
}

/** Person -> the posts they appear in (author, commenter, liker, reposted): `linfaOf` over that short list gives the same
 *  total as over all of `posts`. */
export function linfaIndex(posts: Iterable<Post>): Map<string, Post[]> {
  const unique = new Map<string, Post>();
  for (const p of posts) unique.set(`${p.author}:${p.id}`, p);
  const out = new Map<string, Post[]>();
  for (const p of unique.values()) {
    const people = new Set([p.author, ...likers(p)]);
    for (const c of Object.values(p.comments ?? {})) if (c.text !== "") people.add(c.author);
    const shared = repostRef(p.caption)?.author;
    if (shared) people.add(shared);
    for (const k of people) {
      const list = out.get(k);
      if (list) list.push(p);
      else out.set(k, [p]);
    }
  }
  return out;
}

/** `checking`: past its end by what is stored, but the author's log was not read this session: hidden in lists like a
 *  withered post, never called withered. */
export type LifeState = "alive" | "withered" | "checking";

export interface Life {
  state: LifeState;
  end: number;
  /** Milliseconds left, 0 once past the end. */
  left: number;
  /** Different people whose watering counted, the latest first. */
  waterers: string[];
  /** The last watering that counted, or null. */
  wateredAt: number | null;
  /** I watered this post today (UTC). */
  mine: boolean;
}

export interface LivingPostsDeps {
  /** Every held `reactions/` log as `[owner, waterings]` (`freenet.reactionWaterings`). */
  logs: () => Iterable<readonly [string, readonly Watering[]]>;
  /** Changes whenever one of them does (`freenet.reactionsVersion`). */
  version: () => number;
  /** Whether `reactions/<author>` was read from the network this session. */
  hasLoaded: (author: string) => boolean;
  /** The reader's web of trust; another object means it changed. */
  wot: () => { trustTier: Trust };
  /** Whether an author is hidden or blocked; asked once per rebuild. */
  hidden: () => (pubkey: string) => boolean;
  /** Every held post, unfiltered: a list already filtered by `isGone` would call back here. */
  posts: () => Iterable<Post>;
  me: () => string;
  now?: () => number;
}

export interface LivingPosts {
  /** Null for a normal post. */
  life(post: LivingFields): Life | null;
  /** A living post that must not show: withered, or not known to be alive yet. */
  isGone(post: LivingFields): boolean;
  /** `<author>:<post id>` of the post I watered today (UTC), or null. */
  wateredToday(): string | null;
  /** `orderKey` of a living post, any other post's timestamp. Ask once per post and sort on the result. */
  orderKey(post: LivingFields): number;
  /** The `reactions/` logs to refresh on this pass. Call it only when connected: what it returns counts as asked. */
  logsToRefresh(): string[];
}

export function createLivingPosts(deps: LivingPostsDeps): LivingPosts {
  const clock = deps.now ?? Date.now;
  const asked = new Map<string, number>();
  type Built = {
    version: number; wot: { trustTier: Trust }; me: string; at: number;
    waterings: Map<string, Watering[]>;
    mine: Map<number, string>; // UTC day -> the post I watered
    spans: Map<string, LifeSpan>;
    hidden: (pubkey: string) => boolean;
    grown: (pubkey: string) => boolean;
  };
  let built: Built | undefined;

  function current(now: number): Built {
    const version = deps.version(), wot = deps.wot(), me = deps.me();
    if (built && built.version === version && built.wot === wot && built.me === me && now >= built.at && now - built.at < REBUILD_MS) return built;
    const waterings = countWaterings(deps.logs(), now);
    const mine = new Map<number, string>();
    if (me) for (const [key, list] of waterings) for (const w of list) if (w.by === me) mine.set(utcDay(w.ts), key);
    let index: Map<string, Post[]> | undefined;
    const known = new Map<string, boolean>();
    const grown = (pubkey: string): boolean => {
      let ok = known.get(pubkey);
      if (ok === undefined) {
        const acts = (index ??= linfaIndex(deps.posts())).get(pubkey);
        ok = !!acts && linfaOf(acts, pubkey, (k) => wot.trustTier(k), now).total >= STAGES[1].at;
        known.set(pubkey, ok);
      }
      return ok;
    };
    return (built = { version, wot, me, at: now, waterings, mine, spans: new Map(), hidden: deps.hidden(), grown });
  }

  function spanOf(post: LivingFields, b: Built): LifeSpan {
    const key = `${post.author}:${post.id}`;
    let span = b.spans.get(key);
    if (!span) {
      const list = (b.waterings.get(key) ?? []).filter((w) => !b.hidden(w.by));
      b.spans.set(key, (span = lifeOf(post, list, (k) => b.wot.trustTier(k), b.grown)));
    }
    return span;
  }

  function wateredToday(): string | null {
    const now = clock();
    return current(now).mine.get(utcDay(now)) ?? null;
  }

  function life(post: LivingFields): Life | null {
    if (!isLivingPost(post)) return null;
    const now = clock();
    const b = current(now);
    const { end, counted } = spanOf(post, b);
    return {
      state: now <= end ? "alive" : deps.hasLoaded(post.author) ? "withered" : "checking",
      end,
      left: Math.max(0, end - now),
      waterers: [...new Set(counted.map((w) => w.by).reverse())],
      wateredAt: counted.at(-1)?.ts ?? null,
      mine: b.mine.get(utcDay(now)) === `${post.author}:${post.id}`,
    };
  }

  function isGone(post: LivingFields): boolean {
    const l = life(post);
    return l !== null && l.state !== "alive";
  }

  function logsToRefresh(): string[] {
    const now = clock();
    const { wot, hidden } = current(now);
    const newest = new Map<string, number>();
    for (const p of deps.posts()) if (isLivingPost(p) && !hidden(p.author)) newest.set(p.author, Math.max(newest.get(p.author) ?? -Infinity, p.timestamp));
    const rank = (k: string) => wot.trustTier(k) || 3;
    const authors = [...newest].sort(([a, x], [b, y]) => rank(a) - rank(b) || y - x).map(([k]) => k);
    // a log nobody wrote can time out on every read: asked again no sooner than any other, and after the ones never asked
    const missing = authors
      .filter((k) => !deps.hasLoaded(k) && now - (asked.get(k) ?? -Infinity) >= REFRESH_EVERY_MS)
      .sort((a, b) => (asked.get(a) ?? 0) - (asked.get(b) ?? 0))
      .slice(0, LOGS_PER_PASS);
    for (const k of missing) asked.set(k, now);
    return [...missing, ...authors.filter((k) => deps.hasLoaded(k)).slice(0, LOADED_LOGS_MAX)].map((k) => `reactions/${k}`);
  }

  return {
    life,
    isGone,
    wateredToday,
    orderKey: (post) => {
      if (!isLivingPost(post)) return post.timestamp;
      const now = clock();
      return orderKey(post, spanOf(post, current(now)), now);
    },
    logsToRefresh,
  };
}
