// The fixed copy of the old-format public records that feed v5 / log v4 refuse (TASK-154): read only, merged into what
// readers get and never into storage or a push. Made by `scripts/legacy-snapshot.mjs`, which imports the rules below.
// It is in a web container of its own (radica-legacy), not in the repository or the app: whoever asks can be taken out of it.

import type { LogEntry } from "./logfold.ts";
import { logOwner } from "../../shared/legacyFilter.js";
import type { Comment, FeedState, Like } from "./types.ts";
import { appPath, RADICA_APP_PATH } from "./whoiam.ts";

/** The part of the copy that belongs to one feed: post id -> what others left on it. */
export type SnapshotPosts = Record<string, { comments?: Record<string, Comment>; likes?: Record<string, Like> }>;
export interface SnapshotFile {
  v: number;
  made: number;
  logs: Record<string, LogEntry[]>;
  feeds: Record<string, SnapshotPosts>;
}

/** The only logs the copy may hold, besides `reactions/<pubkey>`: all public. */
export const SNAPSHOT_LOGS = ["communities", "post-edits", "directory", "supporters", "supporter-receipts", "poh", "ghostkeys", "delegations", "greenhouse", "reports"];
export const isSnapshotLog = (name: string): boolean => SNAPSHOT_LOGS.includes(name) || /^reactions\/[0-9a-f]{64}$/.test(name);

const OWN_OLD_PREFIX = "radica_own_old_records_";

/** An entry's body, or null when it is not an object. */
export function snapshotBody(e: LogEntry): Record<string, unknown> | null {
  try {
    const b = JSON.parse(e.body);
    return b && typeof b === "object" ? b : null;
  } catch {
    return null;
  }
}

/** Authors who asked for their old public records to go (`legacy_remove` in `post-edits`). */
export function foldLegacyRemoved(entries: LogEntry[]): Set<string> {
  return new Set(entries.filter((e) => snapshotBody(e)?.type === "legacy_remove").map((e) => e.author));
}

/** Whether `e` is a record of `pk`: signed by them, or a supporter receipt made out to them (the attester signs those). */
export function belongsTo(name: string, e: LogEntry, pk: string): boolean {
  return e.author === pk || (name === "supporter-receipts" && String(snapshotBody(e)?.donor).toLowerCase() === pk);
}

/** Whether `pk`'s own removal takes `e` away. Post edits stay (the first text would come back), and so do reports and the
 *  running of a community (anyone could take it over). */
export function removedWith(name: string, e: LogEntry, pk: string): boolean {
  if (name === "post-edits" || name === "reports" || !belongsTo(name, e, pk)) return false;
  return name !== "communities" || /^community_(join|leave)$/.test(String(snapshotBody(e)?.type));
}

/** Keep `me`'s own old-format records found in local storage under one key, before the stores drop them (TASK-154): what a
 *  later re-signing starts from when neither the network nor the copy has them. Never shown or pushed. */
export function keepOwnOldRecords(store: { keys(): string[]; getItem(k: string): string | null; setItem(k: string, v: string): void }, me: string): void {
  const key = `${OWN_OLD_PREFIX}${me}`;
  const before = store.getItem(key);
  let kept: Pick<SnapshotFile, "logs" | "feeds"> = { logs: {}, feeds: {} };
  try {
    if (before) kept = JSON.parse(before);
  } catch {}
  for (const k of store.keys()) {
    try {
      if (k.startsWith("freenet_log_")) {
        const name = k.slice("freenet_log_".length);
        if (logOwner(name) === me) continue; // an owner's old entries move with their log
        const log = JSON.parse(store.getItem(k) ?? "{}") as Record<string, LogEntry>;
        const have = kept.logs[name] ?? [];
        const more = Object.values(log).filter((e) => e?.author === me && e.v !== 2 && !have.some((h) => h.id === e.id && h.sig === e.sig));
        if (more.length) kept.logs[name] = [...have, ...more];
      } else if (k.startsWith("freenet_feed_")) {
        const owner = k.slice("freenet_feed_".length);
        const feed = JSON.parse(store.getItem(k) ?? "{}") as FeedState;
        for (const [id, p] of Object.entries(feed.posts ?? {})) {
          const comments = Object.entries(p.comments ?? {}).filter(([, c]) => c?.author === me && c.v !== 3);
          const like = p.likes?.[me];
          const old = like && like.v !== 3 ? like : undefined;
          if (!comments.length && !old) continue;
          const at = ((kept.feeds[owner] ??= {})[id] ??= {});
          if (comments.length) at.comments = { ...at.comments, ...Object.fromEntries(comments) };
          if (old) at.likes = { [me]: old };
        }
      }
    } catch {} // one unreadable cache must not stop the rest
  }
  const after = JSON.stringify(kept);
  if (after !== before && (Object.keys(kept.logs).length || Object.keys(kept.feeds).length)) store.setItem(key, after);
}

const NONE: LogEntry[] = [];
declare const __RADICA_LEGACY_KEY__: string;
/** Key of the radica-legacy container (ui/freenet-assets.json); "" before it is published: then there is no copy. */
const KEY = typeof __RADICA_LEGACY_KEY__ === "string" ? __RADICA_LEGACY_KEY__ : "";
const RETRY_MS = 60_000;

/** As a contract over the node's WebSocket, which works wherever the client runs. No fingerprint is pinned, or a removal
 *  would need a new Radica: the node takes the container only with the maintainer's signature. */
async function loadFile(): Promise<SnapshotFile> {
  const { fetchContainerState, unpackWebContainer } = await import("./webContainer.ts");
  const bytes = (await unpackWebContainer(await fetchContainerState(KEY))).get("legacy.json");
  if (!bytes) throw new Error("legacy.json is not in the container");
  return JSON.parse(new TextDecoder().decode(bytes));
}

export interface LegacySnapshotDeps {
  load?: () => Promise<SnapshotFile>;
  /** `foldLegacyRemoved` of the `post-edits` log. */
  removed: () => Set<string>;
  onReady: () => void;
}

export class LegacySnapshot {
  private readonly deps: LegacySnapshotDeps;
  private file: SnapshotFile | undefined;
  private loading: Promise<boolean> | undefined;
  private askAt = 0; // when a read may start a load (again)
  private removedKey = "";
  private logCache = new Map<string, LogEntry[]>();
  private feedCache = new Map<string, SnapshotPosts>();

  constructor(deps: LegacySnapshotDeps) {
    this.deps = deps;
  }

  /** The copy is of the published app's contracts: a testnet or dev build has other ones. */
  private on(): boolean {
    return appPath() === RADICA_APP_PATH && !!(this.deps.load || KEY);
  }

  /** Whether the copy is known (also when it does not apply here). Never rejects; after a failure the next call tries again. */
  public ready(): Promise<boolean> {
    if (this.file || !this.on()) return Promise.resolve(true);
    return (this.loading ??= this.load().finally(() => (this.loading = undefined)));
  }

  private async load(): Promise<boolean> {
    this.askAt = Infinity;
    try {
      const file = await (this.deps.load ?? loadFile)();
      if (file?.v !== 1) throw new Error("unknown format");
      this.file = file;
    } catch (e) {
      console.warn("[Radica] Could not load the copy of the old records", e);
      this.askAt = Date.now() + RETRY_MS;
      return false;
    }
    this.deps.onReady();
    return true;
  }

  /** The loaded copy; the first read starts the load, and a later one tries again a minute after a failure. */
  private current(): SnapshotFile | undefined {
    if (!this.on()) return undefined;
    if (!this.file && Date.now() >= this.askAt) void this.ready(); // a reader asks on every draw
    return this.file;
  }

  /** The removed authors; what was filtered for another set of them is forgotten (`post-edits` changes at every edit). */
  private removedNow(): string[] {
    const removed = [...this.deps.removed()].sort();
    const key = removed.join();
    if (key !== this.removedKey) {
      this.removedKey = key;
      this.logCache.clear();
      this.feedCache.clear();
    }
    return removed;
  }

  /** The copy's entries of a log, nobody's removal applied. */
  public raw(name: string): LogEntry[] {
    return (isSnapshotLog(name) && this.current()?.logs[name]) || NONE;
  }

  /** The copy's entries of a log, as readers get them; the same array until the removed authors change. */
  public log(name: string): LogEntry[] {
    const all = this.raw(name);
    if (!all.length || name === "post-edits") return all; // never filtered, and `removed` reads it
    const removed = this.removedNow();
    let hit = this.logCache.get(name);
    if (!hit) this.logCache.set(name, (hit = removed.length ? all.filter((e) => !removed.some((pk) => removedWith(name, e, pk))) : all));
    return hit;
  }

  /** The copy's comments and likes of a feed, as readers get them; the same object until the removed authors change. */
  public feed(owner: string): SnapshotPosts | undefined {
    const all = this.current()?.feeds[owner];
    if (!all) return undefined;
    const removed = new Set(this.removedNow());
    if (!removed.size) return all;
    let hit = this.feedCache.get(owner);
    if (!hit) {
      hit = Object.fromEntries(Object.entries(all).map(([id, p]) => [id, {
        comments: Object.fromEntries(Object.entries(p.comments ?? {}).filter(([, c]) => !removed.has(c.author))),
        likes: Object.fromEntries(Object.entries(p.likes ?? {}).filter(([liker]) => !removed.has(liker))),
      }]));
      this.feedCache.set(owner, hit);
    }
    return hit;
  }

  /** How many records `legacy_remove` by `pk` would still hide. */
  public countOf(pk: string): number {
    const file = this.current();
    if (!file || !pk || this.deps.removed().has(pk)) return 0;
    let n = 0;
    for (const [name, entries] of Object.entries(file.logs)) n += entries.filter((e) => removedWith(name, e, pk)).length;
    for (const posts of Object.values(file.feeds))
      for (const p of Object.values(posts)) n += Object.values(p.comments ?? {}).filter((c) => c.author === pk).length + (p.likes?.[pk] ? 1 : 0);
    return n;
  }
}
