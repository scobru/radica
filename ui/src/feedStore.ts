// Stateful Feed Store managing Freenet feed contracts (`freenet_feed_<owner>`):
// throttled fetches, cryptographic verification, delta/state ingestion, worker-based light parsing, pending push/retry, and v3 feed migration.

import {
  deleteMsg3,
  followingMsg3,
  postMsg3,
  profileMsg4,
  verifyAuthorSignature,
} from "./crypto.ts";
import { lightFeedAsync, type LightFeed } from "./feedlight.ts";
import { newer, overlayFeed } from "./feedmerge.ts";
import {
  sanitizeFeedDelta,
  sanitizeFeedState,
  verifyFeedComment,
  verifyFeedDeletion,
  verifyFeedFollowing,
  verifyFeedPost,
  verifyFeedProfile,
  type FeedVerifyFn,
} from "./feedVerify.ts";
import { shouldFetch, type Change } from "./refresh.ts";
import type { SnapshotPosts } from "./legacySnapshot.ts";
import type { Comment, FeedState, Post, ProfileInfo, UserIdentity } from "./types.ts";
import type { Revocations } from "./visoRevocations.ts";
import type { Cert } from "./whoiam.ts";

export { FEED_BUDGET, FEED_SHOW, FEED_TARGET, feedBytes, oldestToFree } from "./feedsize.ts";
export { GONE_MESSAGE, whyGone, type WhyGone } from "./postGone.ts";

export interface FeedStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface FeedNetworkAdapter {
  getText(id: `feed:${string}`, urgent?: boolean): Promise<string | null>;
  push(id: `feed:${string}`, value: unknown): Promise<void>;
  liveAge(id: `feed:${string}`): number | null;
  liveIds(): string[];
}

export interface FeedStoreDeps {
  storage: FeedStorageLike;
  net: FeedNetworkAdapter;
  isConnected: () => boolean;
  me: () => string;
  onPeerProfile: (owner: string, profile: ProfileInfo) => void;
  onChanged: () => void;
  /** Whether the kept follow list may be written: only once the durable keys are back, or the page's copy would erase the node's. Absent: never. */
  mayKeepFollowing?: () => boolean;
  /** Read-only old comments and likes of a feed for readers only (TASK-154): never stored or pushed. The same object while unchanged. */
  frozen?: (owner: string) => SnapshotPosts | undefined;
  /** Viso app key revocations: what is signed under a void certificate is kept and synced, but no reader gets it. */
  revocations?: Pick<Revocations, "isVoid" | "version">;
  verify?: FeedVerifyFn;
  yieldToMain?: () => Promise<void>;
  lightFeed?: (raw: string, delta?: string) => Promise<LightFeed>;
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => void;
}

const FEED_KEY_PREFIX = "freenet_feed_";
const V4_MIGRATION_PREFIX = "radica_feed_v4_";
const PROFILE_FALLBACK_PREFIX = "radica_profile_";
const KEPT_FOLLOWING_PREFIX = "radica_following_"; // durable: my newest signed following list
const MAX_FOLLOWING_PUSHES = 3; // per signature and session

const defaultYieldToMain = () => new Promise<void>((r) => setTimeout(r, 0));

function normalizeFeedShape(rawObj: unknown, owner: string): FeedState {
  const obj = rawObj && typeof rawObj === "object" && !Array.isArray(rawObj) ? (rawObj as Record<string, unknown>) : {};
  const out: FeedState = {
    ...(obj as Partial<FeedState>),
    owner,
    posts: obj.posts && typeof obj.posts === "object" && !Array.isArray(obj.posts) ? (obj.posts as FeedState["posts"]) : {},
    following: Array.isArray(obj.following) ? (obj.following as string[]) : [],
  };
  if (out.profile === null) delete out.profile;
  if (out.deleted === null) delete out.deleted;
  return out;
}

function isNonEmptyDelta(d: FeedState): boolean {
  return Boolean(
    d.profile ||
    d.following_sig ||
    Object.keys(d.deleted ?? {}).length ||
    Object.keys(d.posts ?? {}).length,
  );
}

type FollowList = Pick<FeedState, "following" | "following_updated_at" | "following_sig" | "following_cert" | "following_v">;

const followListOf = (f: FollowList): FollowList => ({
  following: [...f.following],
  following_updated_at: f.following_updated_at,
  following_sig: f.following_sig,
  following_cert: f.following_cert,
  following_v: f.following_v,
});

const newerList = (a: FollowList, b: FollowList) => newer(a.following_updated_at, a.following_sig, b.following_updated_at, b.following_sig);

/** `p` with the old comments and likes it lacks (its own win), or `p` itself when it lacks none. */
function withOld(p: Post, old: SnapshotPosts[string] | undefined): Post {
  const lacks = (have: object | undefined, more: object | undefined) => Object.keys(more ?? {}).some((k) => !have || !Object.hasOwn(have, k));
  if (!lacks(p.comments, old?.comments) && !lacks(p.likes, old?.likes)) return p;
  return { ...p, comments: { ...old?.comments, ...p.comments }, likes: { ...old?.likes, ...p.likes } };
}

export class FeedStore {
  public feedsPaused = false;

  private readonly deps: FeedStoreDeps;
  private readonly verify: FeedVerifyFn;
  private readonly yieldToMain: () => Promise<void>;
  private readonly lightFeed: (raw: string, delta?: string) => Promise<LightFeed>;
  private readonly now: () => number;
  private readonly schedule: (fn: () => void, ms: number) => void;

  private lastRefresh = new Map<string, number>();
  private pending = new Map<string, FeedState[]>();
  private feedCache = new Map<string, { raw: string; feed: FeedState }>();
  private verifiedRaw = new Map<string, { raw: string; canonical: boolean }>();
  private peerPostsCache = new Map<string, { raw: string; posts: Post[] }>();
  private peerFollowing = new Map<string, { list: string[]; cert?: Cert }>();
  private answered = new Map<string, boolean>(); // owner -> whether the network had a feed, when last read this session
  private postTotals = new Map<string, number>();
  private shownCache = new WeakMap<object, { frozen?: SnapshotPosts; version: number; out: unknown }>(); // by the stored posts object
  private keptList?: { key: string; raw: string; list?: FollowList; ok?: Promise<boolean> }; // the kept follow list as last parsed and verified
  private followingPushes = new Map<string, number>(); // list signature -> times pushed by `pushFollowing`

  constructor(deps: FeedStoreDeps) {
    this.deps = deps;
    this.verify = deps.verify ?? verifyAuthorSignature;
    this.yieldToMain = deps.yieldToMain ?? defaultYieldToMain;
    this.lightFeed = deps.lightFeed ?? lightFeedAsync;
    this.now = deps.now ?? (() => Date.now());
    this.schedule = deps.schedule ?? ((fn, ms) => void setTimeout(fn, ms));
  }

  public lastRefreshOf(owner: string): number {
    return this.lastRefresh.get(owner) ?? 0;
  }

  public hostedFeeds(): number {
    return this.deps.net.liveIds().filter((id) => id.startsWith("feed:")).length;
  }

  public knownPostCount(): number {
    let n = 0;
    for (const v of this.postTotals.values()) n += v;
    return n;
  }

  public followingOf(pubkey: string): string[] {
    const f = this.peerFollowing.get(pubkey);
    return f && !this.isVoid(pubkey, f.cert) ? f.list : [];
  }

  /** The network answered for `owner`'s feed this session (also "no such feed") and the answer is stored. */
  public hasRead(owner: string): boolean {
    return this.answered.has(owner);
  }

  /** Who `owner` follows, or undefined while their feed was not read this session (`followingOf` cannot tell the two apart). */
  public followingKnown(owner: string): string[] | undefined {
    const found = this.answered.get(owner);
    if (found === undefined) return undefined;
    if (owner !== this.deps.me()) return found ? this.followingOf(owner) : [];
    const key = `${FEED_KEY_PREFIX}${owner}`; // my own: as stored, so with what I changed since
    const raw = this.deps.storage.getItem(key);
    if (!raw) return [];
    let hit = this.feedCache.get(key);
    if (hit?.raw !== raw) {
      try {
        hit = { raw, feed: normalizeFeedShape(JSON.parse(raw), owner) };
      } catch {
        return undefined;
      }
      this.feedCache.set(key, hit);
    }
    return hit.feed.following;
  }

  public followersOf(pubkey: string): string[] {
    return [...this.peerFollowing.keys()].filter((k) => k !== pubkey && this.followingOf(k).includes(pubkey));
  }

  private async ensureVerifiedStored(
    owner: string,
    raw: string,
    checkCanonical: boolean,
  ): Promise<{ feed: FeedState; raw: string }> {
    const key = `${FEED_KEY_PREFIX}${owner}`;
    const fHit = this.feedCache.get(key);
    const vHit = this.verifiedRaw.get(owner);
    if (vHit?.raw === raw && vHit.canonical === checkCanonical) {
      const feed = fHit?.raw === raw ? fHit.feed : normalizeFeedShape(JSON.parse(raw), owner);
      return { feed, raw };
    }
    const { feed, dropped } = await sanitizeFeedState(JSON.parse(raw), owner, this.verify, { checkCanonical });
    const cleanRaw = dropped ? JSON.stringify(feed) : raw;
    if (dropped) this.deps.storage.setItem(key, cleanRaw);
    this.verifiedRaw.set(owner, { raw: cleanRaw, canonical: checkCanonical });
    return { feed, raw: cleanRaw };
  }

  /** Fetch a feed from the network into local storage, throttled unless `force` or unsent local deltas exist. True when the network answered (also "no such feed") and the answer was stored. */
  public async refresh(owner: string, force = false, urgent = false): Promise<boolean> {
    if (!this.deps.isConnected()) return false;
    if (this.feedsPaused && !force && !urgent) return false;
    const me = this.deps.me();
    const now = this.now();
    const last = this.lastRefresh.get(owner) ?? 0;
    const unsent = (this.pending.get(owner)?.length ?? 0) > 0;
    if (!shouldFetch({ force, sinceLast: now - last, liveAge: this.deps.net.liveAge(`feed:${owner}`), unsent })) return false;
    this.lastRefresh.set(owner, now);
    let text: string | null;
    try {
      await this.pushPending(owner);
      text = await this.deps.net.getText(`feed:${owner}`, urgent || owner === me);
    } catch (e) {
      // not fetched: the next sync pass asks again (no subscription brings it otherwise), unless a newer fetch or push came in
      if (this.lastRefresh.get(owner) === now) {
        if (last) this.lastRefresh.set(owner, last);
        else this.lastRefresh.delete(owner);
      }
      console.warn("[Freenet] Could not fetch feed", owner, e);
      return false;
    }
    try {
      if (text !== null) await this.takeFeed(owner, text);
      else if (owner === me) await this.republishFollowing(me);
      this.answered.set(owner, text !== null);
      return true;
    } catch (e) {
      console.warn("[Freenet] Could not fetch feed", owner, e);
      return false;
    }
  }

  /** Apply a pushed state or delta notification from the node, falling back to full refresh on error. */
  public async applyChange(owner: string, c: Change): Promise<void> {
    if (owner !== this.deps.me() && !this.pending.get(owner)?.length) {
      try {
        if (c.state !== undefined) {
          this.lastRefresh.set(owner, this.now());
          return await this.takeFeed(owner, c.state);
        }
        const stored = this.deps.storage.getItem(`${FEED_KEY_PREFIX}${owner}`);
        if (c.delta && stored) {
          const base = await this.ensureVerifiedStored(owner, stored, true);
          const rawDelta = JSON.parse(c.delta);
          const { delta: cleanDelta } = await sanitizeFeedDelta(base.feed, rawDelta, owner, this.verify, { checkCanonical: true });
          const light = await this.lightFeed(base.raw, JSON.stringify(cleanDelta));
          if (light.text !== undefined) {
            this.verifiedRaw.set(owner, { raw: light.text, canonical: true });
            this.lastRefresh.set(owner, this.now());
            return await this.takeFeed(owner, light.text, light);
          }
        }
      } catch (e) {
        console.warn("[Freenet] Could not apply the change of feed", owner, e);
      }
    }
    await this.refresh(owner, true);
  }

  /** Store a feed's text, overlay unsent deltas/deletions, update caches/names, and notify listeners on change. */
  public async takeFeed(owner: string, text: string, light?: LightFeed): Promise<void> {
    await this.yieldToMain();
    const me = this.deps.me();
    const pend = this.pending.get(owner) ?? [];
    const checkCanonical = owner !== me;
    const vHit = this.verifiedRaw.get(owner);
    const verified = vHit?.raw === text && vHit.canonical === checkCanonical;

    let json = text;
    let profile: ProfileInfo | undefined;
    let mine: FeedState | undefined;
    let staleFollowing = false;
    if (pend.length || owner === me) {
      const rawObj = JSON.parse(text);
      const feed = verified
        ? normalizeFeedShape(rawObj, owner)
        : (await sanitizeFeedState(rawObj, owner, this.verify, { checkCanonical })).feed;
      for (const d of pend) overlayFeed(feed, d);
      if (owner === me) {
        mine = feed;
        await this.requeueLostDeletions(feed);
        staleFollowing = await this.overlayNewestFollowing(feed);
      }
      this.postTotals.set(owner, Object.keys(feed.posts ?? {}).length);
      json = JSON.stringify(feed);
      this.feedCache.set(`${FEED_KEY_PREFIX}${owner}`, { raw: json, feed });
      this.verifiedRaw.set(owner, { raw: json, canonical: checkCanonical });
      profile = feed.profile;
    } else {
      if (!verified) {
        const { feed, dropped } = await sanitizeFeedState(JSON.parse(text), owner, this.verify, { checkCanonical });
        json = dropped ? JSON.stringify(feed) : text;
        this.verifiedRaw.set(owner, { raw: json, canonical: checkCanonical });
      }
      const l = json !== text || !light ? await this.lightFeed(json) : light;
      this.peerPostsCache.set(owner, { raw: json, posts: l.posts });
      this.peerFollowing.set(owner, { list: l.following ?? [], cert: l.followingCert });
      this.postTotals.set(owner, l.total ?? l.posts.length);
      profile = l.profile;
    }
    const key = `${FEED_KEY_PREFIX}${owner}`;
    const same = this.deps.storage.getItem(key) === json;
    if (!same) this.deps.storage.setItem(key, json);
    if (profile) this.tellProfile(owner, profile);
    if (!same) this.deps.onChanged();
    if (mine) {
      if (staleFollowing) this.pushFollowing(mine);
      await this.keepFollowing(mine);
    }
  }

  /** The stored feed of `owner` as it is, unverified; undefined when there is none or it is unreadable. */
  private localFeed(owner: string): FeedState | undefined {
    const key = `${FEED_KEY_PREFIX}${owner}`;
    const raw = this.deps.storage.getItem(key);
    if (!raw) return undefined;
    const hit = this.feedCache.get(key);
    if (hit?.raw === raw) return hit.feed;
    try {
      const local = JSON.parse(raw);
      return local && typeof local === "object" ? local : undefined;
    } catch {
      return undefined;
    }
  }

  /** My kept follow list, when it is newer than `than`'s and validly signed. */
  private async keptFollowing(than: FeedState): Promise<FollowList | undefined> {
    if (than.owner !== this.deps.me()) return undefined;
    const key = `${KEPT_FOLLOWING_PREFIX}${than.owner}`;
    const raw = this.deps.storage.getItem(key);
    if (!raw) return undefined;
    let hit = this.keptList;
    if (hit?.key !== key || hit.raw !== raw) {
      hit = { key, raw };
      try {
        hit.list = JSON.parse(raw) ?? undefined;
      } catch {}
      this.keptList = hit;
    }
    if (!hit.list || !newerList(hit.list, than)) return undefined;
    hit.ok ??= verifyFeedFollowing(than.owner, hit.list, this.verify);
    return (await hit.ok) ? hit.list : undefined;
  }

  /** Write `feed`'s following list to the durable key, when it is newer than the one kept there. */
  private async keepFollowing(feed: FeedState): Promise<void> {
    if (!feed.following_sig) return;
    const key = `${KEPT_FOLLOWING_PREFIX}${feed.owner}`;
    const before = this.deps.storage.getItem(key);
    if (await this.keptFollowing(feed)) return;
    if (feed.owner !== this.deps.me() || !this.deps.mayKeepFollowing?.()) return; // read after the wait: the persona may have changed
    if (this.deps.storage.getItem(key) !== before) return this.keepFollowing(feed);
    const raw = JSON.stringify(followListOf(feed));
    if (raw !== before) this.deps.storage.setItem(key, raw);
  }

  /** Put the newest of `feed`'s, the stored and the kept following list into my `feed`; true when its own was older. */
  private async overlayNewestFollowing(feed: FeedState): Promise<boolean> {
    const before = feed.following_sig;
    const local = this.localFeed(feed.owner);
    if (local && newerList(local, feed) && (await verifyFeedFollowing(feed.owner, local, this.verify))) Object.assign(feed, followListOf(local));
    const kept = await this.keptFollowing(feed);
    if (kept) Object.assign(feed, followListOf(kept));
    return feed.following_sig !== before;
  }

  /** Send only `feed`'s following list. Not through `pending`, and a few times at most: a list the contract refuses, or a node that keeps answering with an old state, must not loop. */
  private pushFollowing(feed: FeedState): void {
    const sig = feed.following_sig ?? "";
    const sent = this.followingPushes.get(sig) ?? 0;
    if (sent >= MAX_FOLLOWING_PUSHES) return;
    this.followingPushes.set(sig, sent + 1);
    void this.deps.net
      .push(`feed:${feed.owner}`, { owner: feed.owner, posts: {}, ...followListOf(feed) })
      .catch((e) => console.warn("[Freenet] The network did not accept my following list", e));
  }

  /** The network has no feed of mine: store my newest following list and send it again. */
  private async republishFollowing(me: string): Promise<void> {
    const mine = normalizeFeedShape({}, me);
    if (!(await this.overlayNewestFollowing(mine))) return;
    const local = this.localFeed(me);
    if (!local || newerList(mine, local)) {
      this.deps.storage.setItem(`${FEED_KEY_PREFIX}${me}`, JSON.stringify({ ...normalizeFeedShape(local, me), ...followListOf(mine) }));
      this.deps.onChanged();
    }
    this.pushFollowing(mine);
    await this.keepFollowing(mine);
  }

  /** The durable keys are back: bring the stored and the kept following list level, whichever is newer. */
  public async followingRestored(): Promise<void> {
    const me = this.deps.me();
    const feed = await this.storedFeed(me);
    await this.keepFollowing(feed);
    if (me !== this.deps.me() || feed.following_sig === this.localFeed(me)?.following_sig) return;
    this.deps.onChanged();
    if (this.hasRead(me)) await this.refresh(me, true);
  }

  /** Lost own records: keep and re-queue verified local deletions (so deleted posts do not resurrect) and verified local posts (so a stale read does not drop a new post) the network read lacks. */
  public async requeueLostDeletions(feed: FeedState): Promise<void> {
    const local = this.localFeed(feed.owner);
    if (!local) return;
    const rawDeleted = local.deleted && typeof local.deleted === "object" && !Array.isArray(local.deleted) ? local.deleted : {};
    const lost: Array<[string, NonNullable<FeedState["deleted"]>[string]]> = [];
    for (const [id, del] of Object.entries(rawDeleted)) {
      if (feed.deleted?.[id]) continue;
      if (await verifyFeedDeletion(feed.owner, id, del, this.verify)) {
        lost.push([id, del]);
      }
    }
    const rawPosts = local.posts && typeof local.posts === "object" && !Array.isArray(local.posts) ? local.posts : {};
    const posts: FeedState["posts"] = {};
    for (const [id, p] of Object.entries(rawPosts)) {
      if (feed.posts[id] || feed.deleted?.[id] || rawDeleted[id]) continue;
      // bare header: unverified local comments must not make the contract reject the whole delta
      if (await verifyFeedPost(feed.owner, id, p, this.verify)) posts[id] = { ...p, comments: {}, likes: {} };
    }
    if (!lost.length && !Object.keys(posts).length) return;
    const d: FeedState = { owner: feed.owner, posts, following: [], deleted: Object.fromEntries(lost) };
    overlayFeed(feed, d);
    this.pending.set(feed.owner, [...(this.pending.get(feed.owner) ?? []), d]);
    this.lastRefresh.delete(feed.owner);
    this.schedule(() => void this.refresh(feed.owner, true), 0);
  }

  private isVoid(author: string, cert?: Cert): boolean {
    return !!this.deps.revocations?.isVoid(author, cert);
  }

  private tellProfile(owner: string, profile: ProfileInfo): void {
    if (owner === this.deps.me() || !this.isVoid(owner, profile.cert)) this.deps.onPeerProfile(owner, profile);
  }

  /** `p` without the comments and likes signed under a void certificate, or `p` itself when it has none. */
  private withoutVoid(p: Post): Post {
    const comments = Object.entries(p.comments ?? {});
    const likes = Object.entries(Array.isArray(p.likes) ? {} : (p.likes ?? {}));
    const validComments = comments.filter(([, c]) => !this.isVoid(c.author, c.cert));
    const validLikes = likes.filter(([liker, l]) => !this.isVoid(liker, l.cert));
    if (validComments.length === comments.length && validLikes.length === likes.length) return p;
    return { ...p, comments: Object.fromEntries(validComments), likes: Object.fromEntries(validLikes) };
  }

  /** `posts` of `owner`'s feed as readers get them: with the frozen records merged in and without what a revoked Viso
   *  certificate signed, on copies; `posts` itself when nothing changes. */
  private shown<T extends Post[] | FeedState["posts"]>(owner: string, posts: T): T {
    const frozen = this.deps.frozen?.(owner);
    const version = this.deps.revocations?.version ?? 0;
    if (!frozen && !this.deps.revocations) return posts;
    const hit = this.shownCache.get(posts);
    if (hit && hit.frozen === frozen && hit.version === version) return hit.out as T;
    const all = Object.entries<Post>(posts as Record<string, Post>);
    const shown = all.filter(([, p]) => !this.isVoid(p.author, p.cert)).map(([id, p]) => [id, this.withoutVoid(withOld(p, frozen?.[p.id]))] as const);
    const same = shown.length === all.length && shown.every(([, p], i) => p === all[i][1]);
    const out = same ? posts : Array.isArray(posts) ? shown.map(([, p]) => p) : Object.fromEntries(shown);
    this.shownCache.set(posts, { frozen, version, out });
    return out as T;
  }

  /** What readers get of a feed: the stored one, with the frozen old comments and likes, without what a revoked Viso
   *  certificate signed. My own profile and follow list stay even then: `resignVoided` signs them again, and saving them
   *  from an empty start would erase them. */
  public async getFeed(ownerPubkey: string): Promise<FeedState> {
    const feed = await this.storedFeed(ownerPubkey);
    feed.posts = this.shown(ownerPubkey, feed.posts);
    if (ownerPubkey !== this.deps.me()) {
      if (this.isVoid(ownerPubkey, feed.profile?.cert)) delete feed.profile;
      if (this.isVoid(ownerPubkey, feed.following_cert)) feed.following = [];
    }
    return feed;
  }

  /** Whether `owner`'s stored profile is there but signed under a void certificate. */
  public async profileVoided(owner: string): Promise<boolean> {
    return this.isVoid(owner, (await this.storedFeed(owner)).profile?.cert);
  }

  /** Load parsed feed for `ownerPubkey`, keeping `posts` reference stable for `sizedPosts` checks while isolating `following`. */
  private async storedFeed(ownerPubkey: string): Promise<FeedState> {
    const key = `${FEED_KEY_PREFIX}${ownerPubkey}`;
    const raw = this.deps.storage.getItem(key);
    if (raw) {
      try {
        const checkCanonical = ownerPubkey !== this.deps.me();
        const hit = this.feedCache.get(key);
        const vHit = this.verifiedRaw.get(ownerPubkey);
        let parsed: FeedState;
        if (hit?.raw === raw && vHit?.raw === raw && vHit.canonical === checkCanonical) {
          parsed = hit.feed;
        } else {
          const verified = await this.ensureVerifiedStored(ownerPubkey, raw, checkCanonical);
          parsed = verified.feed;
          this.feedCache.set(key, { raw: verified.raw, feed: parsed });
          this.postTotals.set(ownerPubkey, Object.keys(parsed.posts ?? {}).length);
        }
        const out: FeedState = { ...parsed, following: [...(parsed.following ?? [])] };
        const kept = await this.keptFollowing(out);
        if (kept) Object.assign(out, followListOf(kept));
        const profile = await this.newestProfile(ownerPubkey, out.profile);
        if (profile) out.profile = profile;
        if (out.profile) this.tellProfile(ownerPubkey, out.profile);
        void this.refresh(ownerPubkey);
        return out;
      } catch {}
    }
    const profile = await this.newestProfile(ownerPubkey);
    if (profile) this.tellProfile(ownerPubkey, profile);
    const out: FeedState = { owner: ownerPubkey, posts: {}, following: [], ...(profile && { profile }) };
    const kept = await this.keptFollowing(out);
    if (kept) Object.assign(out, followListOf(kept));
    void this.refresh(ownerPubkey);
    return out;
  }

  /** `profile`, or the one the last save kept apart when that is newer: a stale read may have put the older one back in the stored feed. */
  private async newestProfile(owner: string, profile?: ProfileInfo): Promise<ProfileInfo | undefined> {
    try {
      const saved = JSON.parse(this.deps.storage.getItem(`${PROFILE_FALLBACK_PREFIX}${owner}`) ?? "null");
      if (saved && (!profile || (saved.updated_at ?? 0) > (profile.updated_at ?? 0)) && (await verifyFeedProfile(owner, saved, this.verify))) return saved;
    } catch {}
    return profile;
  }

  /** Newest posts of another person's stored feed, verified and parsed off the main thread when available. */
  public async peerPosts(pubkey: string): Promise<Post[]> {
    const raw = this.deps.storage.getItem(`${FEED_KEY_PREFIX}${pubkey}`);
    void this.refresh(pubkey);
    if (!raw) return [];
    // My own feed is never checked canonically, or a reader-only filter would rewrite my stored feed (TASK-126).
    const canonical = pubkey !== this.deps.me();
    const hit = this.peerPostsCache.get(pubkey);
    const vHit = this.verifiedRaw.get(pubkey);
    if (hit?.raw === raw && vHit?.raw === raw && vHit.canonical === canonical) return this.shown(pubkey, hit.posts);
    let rawToUse: string;
    try {
      rawToUse = (await this.ensureVerifiedStored(pubkey, raw, canonical)).raw;
    } catch {
      return [];
    }
    const { posts, profile, total, following, followingCert } = await this.lightFeed(rawToUse);
    this.peerPostsCache.set(pubkey, { raw: rawToUse, posts });
    this.peerFollowing.set(pubkey, { list: following ?? [], cert: followingCert });
    this.postTotals.set(pubkey, total ?? posts.length);
    if (profile) this.tellProfile(pubkey, profile);
    return this.shown(pubkey, posts);
  }

  /** Save `feed` locally and enqueue verified `delta` to push in background. */
  public async saveFeed(feed: FeedState, delta: FeedState = feed): Promise<void> {
    const owner = feed.owner;
    const checkCanonical = owner !== this.deps.me();
    const key = `${FEED_KEY_PREFIX}${owner}`;
    const { feed: clean } = await sanitizeFeedState(feed, owner, this.verify, { checkCanonical });
    const cleanDelta =
      delta === feed
        ? clean
        : (await sanitizeFeedState(delta, owner, this.verify, { checkCanonical })).feed;
    clean.posts = { ...clean.posts }; // new ref triggers UI `sizedPosts` check without re-parsing JSON in getFeed
    const raw = JSON.stringify(clean);
    this.deps.storage.setItem(key, raw);
    this.feedCache.set(key, { raw, feed: clean });
    this.verifiedRaw.set(owner, { raw, canonical: checkCanonical });
    this.postTotals.set(owner, Object.keys(clean.posts).length);
    if (this.deps.isConnected() && isNonEmptyDelta(cleanDelta)) {
      this.pending.set(owner, [...(this.pending.get(owner) ?? []), cleanDelta]);
      void this.refresh(owner, true);
    }
    if (owner === this.deps.me()) await this.keepFollowing(clean);
  }

  private async pushPending(owner: string): Promise<void> {
    for (const d of this.pending.get(owner) ?? []) {
      try {
        await this.deps.net.push(`feed:${owner}`, d);
        this.pending.set(owner, (this.pending.get(owner) ?? []).filter((x) => x !== d));
      } catch (e) {
        console.warn("[Freenet] The network did not accept a change to feed", owner, e);
      }
    }
  }

  /** Sync own feed: on a fresh browser fetch from network first before migrating or updating `enc_pub`. */
  public async syncOwnFeed(identity: UserIdentity, opts?: { onAfterInitialFetch?: () => void }): Promise<void> {
    const feedKey = `${FEED_KEY_PREFIX}${identity.pubkey}`;
    if (!this.deps.storage.getItem(feedKey)) {
      await this.refresh(identity.pubkey, true, true);
    }
    opts?.onAfterInitialFetch?.();
    if (!this.deps.storage.getItem(feedKey)) return;
    await this.migrateOwnFeed(identity);
    const feed = await this.storedFeed(identity.pubkey);
    let encPubChanged = false;
    if (feed.profile && feed.profile.enc_pub !== identity.encPub) {
      const pr = { ...feed.profile, enc_pub: identity.encPub, cert: identity.cert, updated_at: this.now(), v: 3 };
      pr.sig = await identity.sign(profileMsg4(identity.pubkey, pr));
      feed.profile = pr;
      encPubChanged = true;
    }
    const hasContent = Boolean(feed.profile) || Object.keys(feed.posts ?? {}).length > 0 || (feed.following?.length ?? 0) > 0;
    if (encPubChanged || hasContent) {
      await this.saveFeed(feed);
    }
    await this.resignVoided(identity);
  }

  /** After I revoked Radica's key in Viso and signed in again: my profile and follow list, one record each, are signed
   *  again with the new certificate. Hidden, people would lose my name and the key to write to me, and I my follows.
   *  Posts stay void: whoever had the key may have written them. */
  public async resignVoided(identity: UserIdentity): Promise<void> {
    const me = identity.pubkey;
    if (this.isVoid(me, identity.cert)) return; // this session is the revoked one
    const voided = (f: FeedState) => ({
      profile: !!f.profile && this.isVoid(me, f.profile.cert),
      following: !!f.following_sig && this.isVoid(me, f.following_cert),
    });
    const before = voided(await this.storedFeed(me));
    if (!before.profile && !before.following) return;
    if (!(await this.refresh(me, true, true))) return; // an old copy signed now would beat a newer one on the network
    const feed = await this.storedFeed(me);
    const { profile, following } = voided(feed);
    const delta: FeedState = { owner: me, posts: {}, following: [] };
    const after = (ts = 0) => Math.max(this.now(), ts + 1); // the newest date wins, even when this device's clock is behind
    if (profile) {
      const pr: ProfileInfo = { ...feed.profile!, enc_pub: identity.encPub, cert: identity.cert, updated_at: after(feed.profile!.updated_at), v: 3 };
      pr.sig = await identity.sign(profileMsg4(me, pr));
      feed.profile = delta.profile = pr;
    }
    if (following) {
      const at = after(feed.following_updated_at);
      const signed = { following: feed.following, following_updated_at: at, following_cert: identity.cert, following_v: 3, following_sig: await identity.sign(followingMsg3(me, at, feed.following)) };
      Object.assign(feed, signed);
      Object.assign(delta, signed);
    }
    if (profile || following) await this.saveFeed(feed, delta);
  }

  /** One-time re-sign of own feed into length-prefixed v3 format. */
  public async migrateOwnFeed(identity: UserIdentity): Promise<void> {
    const marker = `${V4_MIGRATION_PREFIX}${identity.pubkey}`;
    if (this.deps.storage.getItem(marker)) return;
    const me = identity.pubkey;
    const feed = await this.storedFeed(me);
    const posts: Record<string, Post> = {};
    for (const p of Object.values(feed.posts)) {
      if (p.author !== me) continue;
      if (this.isVoid(me, p.cert)) {
        posts[p.id] = p; // signing it again would make a revoked record valid
        continue;
      }
      const comments: Record<string, Comment> = {};
      for (const [k, c] of Object.entries(p.comments || {})) {
        if (await verifyFeedComment(me, p.id, k, c, this.verify)) comments[k] = c;
      }
      const post: Post = { ...p, is_nsfw: !!p.is_nsfw, comments, likes: Array.isArray(p.likes) ? {} : p.likes || {} };
      post.cert = identity.cert;
      post.v = 3;
      post.sig = await identity.sign(postMsg3(post));
      posts[p.id] = post;
    }
    feed.posts = posts;
    const now = this.now();
    // signing a v3 profile again would date it now, and an old copy would beat a newer one
    if (feed.profile && feed.profile.v !== 3) {
      const pr = { ...feed.profile };
      pr.enc_pub = identity.encPub;
      pr.cert = identity.cert;
      pr.updated_at = now;
      pr.v = 3;
      pr.sig = await identity.sign(profileMsg4(me, pr));
      feed.profile = pr;
    }
    // the same for a v3 following list
    if (feed.following.length && feed.following_v !== 3) {
      feed.following_updated_at = now;
      feed.following_cert = identity.cert;
      feed.following_v = 3;
      feed.following_sig = await identity.sign(followingMsg3(me, feed.following_updated_at, feed.following));
    }
    const deleted: FeedState["deleted"] = {};
    for (const id of Object.keys(feed.deleted || {})) {
      deleted[id] = { sig: await identity.sign(deleteMsg3(me, id)), cert: identity.cert, v: 3 };
    }
    feed.deleted = deleted;
    this.deps.storage.setItem(`${FEED_KEY_PREFIX}${me}`, JSON.stringify(feed));
    this.deps.storage.setItem(marker, "1");
  }
}
