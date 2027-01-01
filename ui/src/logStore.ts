// Stateful log engine and raw-keyed fold memoizer for Freenet log-contracts (`freenet_log_<name>`).
// Owns signature verification on ingress, PoW grinding on append, offline/failed push retries, and delta/state sync.

import { formatLogEntryMessage, grindNonce, logMsg2, logMsg2Of, verifyAuthorSignature } from "./crypto.ts";
import { stateSlotFor, type LogEntry } from "./logfold.ts";
import { REFRESH_EVERY_MS, shouldFetch, type Change } from "./refresh.ts";
import { dmParticipants, logOwner, survivesStrictVerify } from "../../shared/legacyFilter.js";
import type { UserIdentity } from "./types.ts";
import type { Cert } from "./whoiam.ts";
import type { Revocations } from "./visoRevocations.ts";

export interface LogStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface LogNetworkAdapter {
  get<T>(id: `log:${string}`, urgent?: boolean): Promise<T | null>;
  push(id: `log:${string}`, value: unknown): Promise<void>;
  liveAge(id: `log:${string}`): number | null;
}

export interface LogStoreDeps {
  storage: LogStorageLike;
  net: LogNetworkAdapter;
  isConnected: () => boolean;
  identity: () => Pick<UserIdentity, "pubkey" | "sign" | "cert"> | null;
  onApplied: (name: string) => void;
  onChanged: (name: string) => void;
  /** `name` was read from the network; `first`: for the first time this session. */
  onLoaded?: (name: string, first: boolean) => void;
  onPostTake?: (name: string) => void;
  /** Every local entry of `name` is on the network (a push went through, or a fetch found nothing missing). */
  onSynced?: (name: string) => void;
  /** Read-only old entries of `name` for readers only (TASK-154): never stored or pushed. The same array while unchanged. */
  frozen?: (name: string) => LogEntry[];
  /** Viso app key revocations: entries signed under a void certificate are kept and synced, but no reader gets them. */
  revocations?: Pick<Revocations, "isVoid" | "version">;
  grind?: (msgOf: (nonce: number) => string) => number;
  verify?: (msg: string, sig: string, author: string, cert?: Cert) => Promise<boolean>;
  now?: () => number;
  scheduleRetry?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  cancelRetry?: (handle: ReturnType<typeof setTimeout>) => void;
  retryDelayMs?: number;
}

const LOG_KEY_PREFIX = "freenet_log_";
const NO_ENTRIES: LogEntry[] = [];
const TRANSIENT_RETRY_OFFSET_MS = 5_000;

export class LogStore {
  private readonly deps: LogStoreDeps;
  private readonly grind: (msgOf: (nonce: number) => string) => number;
  private readonly verify: (msg: string, sig: string, author: string, cert?: Cert) => Promise<boolean>;
  private readonly now: () => number;
  private readonly scheduleRetry: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  private readonly cancelRetry: (handle: ReturnType<typeof setTimeout>) => void;
  private readonly retryDelayMs: number;

  private recordCache = new Map<string, { raw: string; obj: Record<string, LogEntry>; list: LogEntry[] }>();
  private mergedCache = new Map<string, { stored: LogEntry[]; frozen: LogEntry[]; list: LogEntry[] }>();
  private validCache = new Map<string, { all: LogEntry[]; version: number; list: LogEntry[] }>();
  private foldCache = new Map<string, { entries: LogEntry[]; value: unknown }>();
  private verifiedEntries = new WeakMap<LogEntry, string>();
  private lastRefresh = new Map<string, number>();
  private unsentLogs = new Set<string>();
  private loadedLogs = new Set<string>();
  private retryTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(deps: LogStoreDeps) {
    this.deps = deps;
    this.grind = deps.grind ?? grindNonce;
    this.verify = deps.verify ?? verifyAuthorSignature;
    this.now = deps.now ?? (() => Date.now());
    this.scheduleRetry = deps.scheduleRetry ?? ((fn, ms) => setTimeout(fn, ms));
    this.cancelRetry = deps.cancelRetry ?? ((h) => clearTimeout(h));
    this.retryDelayMs = deps.retryDelayMs ?? REFRESH_EVERY_MS;
  }

  public raw(name: string): string | null {
    return this.deps.storage.getItem(`${LOG_KEY_PREFIX}${name}`);
  }

  public record(name: string): Record<string, LogEntry> {
    try {
      const raw = this.raw(name) || "{}";
      const hit = this.recordCache.get(name);
      if (hit?.raw === raw) return hit.obj;
      const obj = JSON.parse(raw) as Record<string, LogEntry>;
      const list = Object.values(obj);
      this.recordCache.set(name, { raw, obj, list });
      return obj;
    } catch {
      return {};
    }
  }

  /** The entries in storage, the only ones that may be saved or pushed. */
  private stored(name: string): LogEntry[] {
    const raw = this.raw(name) || "{}";
    const hit = this.recordCache.get(name);
    if (hit?.raw === raw) return hit.list;
    this.record(name);
    return this.recordCache.get(name)?.list ?? NO_ENTRIES;
  }

  /** What readers get: `allEntries` without those whose Viso certificate is revoked. */
  public entries(name: string): LogEntry[] {
    const all = this.allEntries(name);
    const { revocations } = this.deps;
    if (!revocations) return all;
    const hit = this.validCache.get(name);
    if (hit?.all === all && hit.version === revocations.version) return hit.list;
    const valid = all.filter((e) => !revocations.isVoid(e.author, e.cert));
    const list = valid.length === all.length ? all : valid;
    this.validCache.set(name, { all, version: revocations.version, list });
    return list;
  }

  /** The stored entries, plus the frozen ones whose key has none; also those signed under a revoked certificate. */
  public allEntries(name: string): LogEntry[] {
    const stored = this.stored(name);
    const frozen = this.deps.frozen?.(name);
    if (!frozen?.length) return stored;
    const hit = this.mergedCache.get(name);
    if (hit?.stored === stored && hit.frozen === frozen) return hit.list;
    const have = this.record(name);
    const old = frozen.filter((e) => !have[`${e.author}:${e.id}`]);
    const list = old.length ? [...stored, ...old] : stored;
    this.mergedCache.set(name, { stored, frozen, list });
    return list;
  }

  public save(name: string, entries: LogEntry[]): void {
    this.deps.storage.setItem(
      `${LOG_KEY_PREFIX}${name}`,
      JSON.stringify(Object.fromEntries(entries.map((e) => [`${e.author}:${e.id}`, e]))),
    );
  }

  /** Memoize a derived fold over `logName`, automatically recomputing only when its entries change. */
  public memo<T>(logName: string, foldKey: string, compute: (entries: LogEntry[]) => T): T {
    const entries = this.entries(logName);
    const hit = this.foldCache.get(foldKey);
    if (hit !== undefined && hit.entries === entries) return hit.value as T;
    const value = compute(entries);
    this.foldCache.set(foldKey, { entries, value });
    return value;
  }

  public clearCache(): void {
    this.recordCache.clear();
    this.mergedCache.clear();
    this.validCache.clear();
    this.foldCache.clear();
  }

  public hasUnsent(name: string): boolean {
    return this.unsentLogs.has(name);
  }

  public hasLoaded(name: string): boolean {
    return this.loadedLogs.has(name);
  }

  public loadedNames(): string[] {
    return [...this.loadedLogs];
  }

  public markLoaded(name: string): void {
    this.loadedLogs.add(name);
  }

  private loaded(name: string): void {
    const first = !this.loadedLogs.has(name);
    this.loadedLogs.add(name);
    this.deps.onLoaded?.(name, first);
  }

  public dispose(): void {
    for (const timer of this.retryTimers.values()) this.cancelRetry(timer);
    this.retryTimers.clear();
  }

  /** Sign `body` as a new entry of log `name`, store and apply locally, and send or queue for retry. */
  public append(name: string, body: object, opts?: { flush?: boolean; onPushed?: () => void }): Promise<void> {
    return this.appendMany(name, [body], opts);
  }

  /** `append` for several bodies at once: signed one by one, but stored, applied and sent once. */
  public async appendMany(name: string, bodies: object[], opts?: { flush?: boolean; onPushed?: () => void }): Promise<void> {
    const me = this.deps.identity();
    if (!me) throw new Error("No identity to sign with");
    if (bodies.length === 0) return;
    const added: LogEntry[] = [];
    // The log contract requires PoW from everyone except an owner-scoped log's owner (`<name>/<my key>`).
    const needsPow = name.split("/").pop() !== me.pubkey || !name.includes("/");
    // Let the browser paint before the synchronous grind. Once per call: hidden tabs throttle timers to 1 s.
    if (needsPow) await new Promise((r) => setTimeout(r, 30));
    for (const body of bodies) {
      // State entries (read marks, hidden rooms...) go under one id per subject: the log keeps only the newest.
      const id =
        stateSlotFor(body as Record<string, unknown>) ??
        this.now().toString(36) + Math.random().toString(36).slice(2, 8);
      const e: LogEntry = { author: me.pubkey, id, ts: this.now(), body: JSON.stringify(body), sig: "", v: 2, nonce: 0 };
      const msgOf = logMsg2Of(name, e.author, e.id, e.ts, e.body);
      if (needsPow) e.nonce = this.grind(msgOf);
      e.sig = await me.sign(msgOf(e.nonce!));
      if (me.cert) e.cert = me.cert;
      added.push(e);
    }
    this.save(name, [...this.stored(name), ...added]);
    this.deps.onApplied(name);
    if (this.deps.isConnected()) {
      const p = this.push(name, added);
      if (opts?.onPushed) void p.then((ok) => { if (ok) opts.onPushed!(); });
      if (opts?.flush) await p;
    } else {
      this.unsentLogs.add(name);
      this.retryUnsent(name);
    }
  }

  private async push(name: string, entries: LogEntry[]): Promise<boolean> {
    try {
      await this.deps.net.push(`log:${name}`, {
        entries: Object.fromEntries(entries.map((e) => [`${e.author}:${e.id}`, e])),
      });
      this.unsentLogs.delete(name);
      this.deps.onSynced?.(name);
      return true;
    } catch (e) {
      this.unsentLogs.add(name);
      console.warn("[Freenet] Could not send to log", name, e);
      this.retryUnsent(name);
      return false;
    }
  }

  /** Re-try sending unsent entries until the network accepts them. */
  private retryUnsent(name: string): void {
    if (this.retryTimers.has(name)) return;
    this.retryTimers.set(
      name,
      this.scheduleRetry(async () => {
        await this.refresh(name, true);
        this.retryTimers.delete(name);
        if (this.unsentLogs.has(name)) this.retryUnsent(name);
      }, this.retryDelayMs),
    );
  }

  /** Fetch a log (and subscribe to it), push missing local entries, and notify listeners on changes. */
  public async refresh(name: string, force = false, urgent = false): Promise<void> {
    if (!this.deps.isConnected()) return;
    const now = this.now();
    const last = this.lastRefresh.get(name) ?? 0;
    if (!shouldFetch({ force, sinceLast: now - last, liveAge: this.deps.net.liveAge(`log:${name}`), unsent: this.unsentLogs.has(name) })) {
      return;
    }
    this.lastRefresh.set(name, now);
    try {
      const remote = (await this.deps.net.get<{ entries: Record<string, LogEntry> }>(`log:${name}`, urgent))?.entries ?? {};
      await this.take(name, remote);
      this.loaded(name);
    } catch (e) {
      // Allow quick retry (~5s) after a transient fetch timeout instead of hiding logs for a full minute.
      this.lastRefresh.set(name, this.now() - REFRESH_EVERY_MS + TRANSIENT_RETRY_OFFSET_MS);
      console.warn("[Freenet] Could not fetch log", name, e);
    }
  }

  /** Apply a pushed state or delta notification from the node, falling back to `refresh` on malformed payloads. */
  public async applyChange(name: string, c: Change): Promise<void> {
    try {
      const remote = c.state
        ? (JSON.parse(c.state).entries as Record<string, LogEntry> | undefined)
        : c.delta
          ? { ...this.record(name), ...(JSON.parse(c.delta).entries as Record<string, LogEntry> | undefined) }
          : undefined;
      if (remote) {
        this.lastRefresh.set(name, this.now());
        await this.take(name, remote);
        this.loaded(name);
        return;
      }
    } catch (e) {
      console.warn("[Freenet] Could not apply the change of log", name, e);
    }
    return this.refresh(name, true);
  }

  /** What an entry of log `name` must pass before it is used: shape and authorship rules (`admissible`), then its signature (`signed`). */
  private checksOf(name: string): { admissible: (e: LogEntry) => boolean; signed: (e: LogEntry) => Promise<boolean> } {
    const owner = logOwner(name);
    const dm = dmParticipants(name);
    return {
      admissible: (e) =>
        !!e && typeof e.author === "string" && typeof e.id === "string" && typeof e.ts === "number" && typeof e.body === "string" &&
        (!dm || e.author === dm[0] || e.author === dm[1]) &&
        ((owner !== null && e.author === owner) || e.v === 2) &&
        survivesStrictVerify(e), // one entry the contract refuses blocks the whole push
      signed: (e) =>
        this.verify(
          e.v === 2 ? logMsg2(name, e.author, e.id, e.ts, e.body, e.nonce ?? 0) : formatLogEntryMessage(name, e.author, e.id, e.ts, e.body),
          e.sig,
          e.author,
          e.cert,
        ),
    };
  }

  /** The entries of `remote` that pass the same checks as `take`, without storing, applying or pushing anything. */
  public async verified(name: string, remote: Record<string, LogEntry>): Promise<LogEntry[]> {
    const { admissible, signed } = this.checksOf(name);
    const out: LogEntry[] = [];
    for (const [k, e] of Object.entries(remote)) {
      if (admissible(e) && k === `${e.author}:${e.id}` && (await signed(e)) && !this.deps.revocations?.isVoid(e.author, e.cert)) out.push(e);
    }
    return out;
  }

  /** Verify local & remote entries, merge newer state, fire `onChanged` when stored text changes, and push `missing`. */
  public async take(name: string, remote: Record<string, LogEntry>): Promise<void> {
    const { admissible, signed } = this.checksOf(name);
    const local = this.stored(name);
    const verifiedLocal: LogEntry[] = [];
    const localByKey = new Map<string, LogEntry>();
    for (const e of local) {
      if (!admissible(e)) continue;
      // Verify local entries too (cached per object+log) so unverified storage never overrides verified remote state.
      const ok = this.verifiedEntries.get(e) === name || (await signed(e));
      if (ok) {
        this.verifiedEntries.set(e, name);
        verifiedLocal.push(e);
        localByKey.set(`${e.author}:${e.id}`, e);
      }
    }
    const checkedRemote: Record<string, LogEntry> = {};
    for (const [k, e] of Object.entries(remote)) {
      if (!admissible(e) || k !== `${e.author}:${e.id}`) continue;
      const cur = localByKey.get(k);
      if (cur && cur.sig === e.sig && cur.ts === e.ts && cur.body === e.body && cur.v === e.v && cur.nonce === e.nonce) {
        checkedRemote[k] = e;
        continue;
      }
      if (await signed(e)) {
        checkedRemote[k] = e;
      }
    }
    const missing = verifiedLocal.filter((e) => {
      const r = checkedRemote[`${e.author}:${e.id}`];
      return !r || e.ts > r.ts || (e.ts === r.ts && e.sig > r.sig);
    });
    const remoteCount = Object.keys(checkedRemote).length;
    // equal key sets: a newer entry under a key I hold (a replaced state slot) still counts as a change
    const same = Object.entries(checkedRemote).every(([k, e]) => localByKey.get(k)?.sig === e.sig);
    if (missing.length === 0 && verifiedLocal.length === remoteCount && verifiedLocal.length === local.length && same) {
      this.unsentLogs.delete(name);
      this.deps.onSynced?.(name);
      return;
    }
    const before = this.raw(name);
    this.save(name, [...Object.values(checkedRemote), ...missing]);
    if (this.raw(name) !== before) {
      this.deps.onChanged(name);
    }
    if (missing.length) await this.push(name, missing);
    else {
      this.unsentLogs.delete(name);
      this.deps.onSynced?.(name);
    }
    this.deps.onPostTake?.(name);
  }
}
