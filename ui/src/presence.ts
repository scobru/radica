// Online dot on direct messages (TASK-172): who among my mutual follows is online now. No DOM and no network here: `deps`
// brings them, freenet.ts wires them.
// A beat is signed by a random presence key and names nobody. Only people known to be eligible are given that key, and it
// is replaced before the next beat once one of them no longer is. Keys never go to the console, errors included.
import { ed25519 } from "@noble/curves/ed25519.js";
import { bytesToHex, hexToBytes, randomBytes } from "@noble/hashes/utils.js";
import { logMsg2 } from "./crypto.ts";
import { PRESENCE_KEYS_PER_PEER, stateSlotFor, type LogEntry } from "./logfold.ts";
import { shouldFetch, type Change } from "./refresh.ts";

export const PRESENCE_TICK_MS = 10_000;
export const PRESENCE_BEAT_MS = 60_000;
export const PRESENCE_FRESH_MS = 150_000;
export const PRESENCE_SKEW_MS = 60_000;
export const PRESENCE_HIDDEN_MS = 5 * 60_000;
export const PRESENCE_KEY_RETRY_MS = 60_000;
// shortcut: only the first 30 eligible conversations have a dot, a paged list when someone has more mutual follows than that
export const MAX_PRESENCE_PEERS = 30;
export const PRESENCE_KEY_PREFIX = "radica_presence_";

/** Whether a peer may exchange presence with me; "unknown" until their feed and my chat list say. */
export type Standing = "yes" | "no" | "unknown";

/** `given`: who may hold the key of `seed`: false = maybe sent, true = reached the network. */
export type PresenceRecord = { on: boolean; seed: string; slot: string; given: Record<string, boolean> };

export interface PresenceDeps {
  store: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  /** Resolves once what `store` holds would survive a crash. */
  persist: () => Promise<void>;
  /** The signed-in persona, "" when none. Call `reset()` when it changes. */
  me: () => string;
  now?: () => number;
  /** For how long the page has been hidden, 0 while visible. */
  hiddenFor: () => number;
  connected: () => boolean;
  /** My own inbox, blocklist and feed were read from the network this session. */
  settled: () => boolean;
  /** The people I have a plain DM with. */
  peers: () => string[];
  standing: (peer: string) => Standing;
  /** Seal `key` for `peer` and write it to their inbox. `allowed` must be asked again right before writing. */
  sendKey: (peer: string, key: string, slot: string, allowed: () => boolean, onPushed: () => void) => Promise<void>;
  /** The presence keys `peer` gave me, newest first. */
  keysOf: (peer: string) => Promise<string[]>;
  /** Send entries to a log, without storing or queueing them. */
  push: (log: string, entries: Record<string, LogEntry>) => Promise<void>;
  read: (log: string) => Promise<Record<string, LogEntry> | null>;
  liveAge: (log: string) => number | null;
  verified: (log: string, entries: Record<string, LogEntry>) => Promise<LogEntry[]>;
}

const OFF: PresenceRecord = { on: false, seed: "", slot: "", given: {} };
const enc = new TextEncoder();
const logOf = (key: string) => `presence/${key}`;
const isHex = (v: unknown, chars: number): v is string => typeof v === "string" && v.length === chars && /^[0-9a-f]+$/.test(v);

export const presenceKeyOf = (seed: string): string => bytesToHex(ed25519.getPublicKey(hexToBytes(seed)));

/** One beat, signed by the presence key and by nothing else. Synchronous, so the one sent on close has a chance to leave. */
export function beatEntry(seed: string, on: boolean, ts: number): LogEntry {
  const author = presenceKeyOf(seed);
  const id = stateSlotFor({ type: "presence" })!;
  const body = JSON.stringify({ type: "presence", on });
  const sig = bytesToHex(ed25519.sign(enc.encode(logMsg2(logOf(author), author, id, ts, body, 0)), hexToBytes(seed)));
  return { author, id, ts, body, sig, v: 2, nonce: 0 };
}

function parseRecord(raw: string | null): PresenceRecord {
  try {
    const r = JSON.parse(raw ?? "null");
    if (!r || !isHex(r.seed, 64) || !isHex(r.slot, 32) || !r.given || typeof r.given !== "object") return OFF;
    return { on: r.on === true, seed: r.seed, slot: r.slot, given: r.given };
  } catch {
    return OFF;
  }
}

export function createPresence(deps: PresenceDeps) {
  const now = deps.now ?? (() => Date.now());
  const listeners = new Set<() => void>();
  let cached: { raw: string | null; rec: PresenceRecord } = { raw: null, rec: OFF };
  let shown = "false|"; // what the listeners were last told
  let epoch = 0; // one per persona: work begun for the one before stops

  // About `seed`, the key this window beats with
  let seed = "";
  let lastBeat = -Infinity;
  let lastTs = 0;
  let beating = false;
  let reached = false; // a beat of `seed` is on the network, so whoever gets the key finds its log
  let giving = false;
  const tried = new Map<string, number>();

  // About the others
  const keys = new Map<string, string[]>(); // eligible peer -> their presence keys
  const opening = new Set<string>();
  const beats = new Map<string, { on: boolean; ts: number }>(); // presence key -> newest beat
  const readAt = new Map<string, number>();

  /** Read from the store each time: two windows can share it. */
  function load(): PresenceRecord {
    const me = deps.me();
    const raw = me ? deps.store.getItem(PRESENCE_KEY_PREFIX + me) : null;
    if (raw !== cached.raw) cached = { raw, rec: parseRecord(raw) };
    return cached.rec;
  }
  const save = (rec: PresenceRecord): void => deps.store.setItem(PRESENCE_KEY_PREFIX + deps.me(), JSON.stringify(rec));

  const fresh = (key: string): boolean => {
    const b = beats.get(key);
    return !!b?.on && now() - b.ts < PRESENCE_FRESH_MS && b.ts <= now() + PRESENCE_SKEW_MS;
  };
  const isOnline = (peer: string): boolean => load().on && !!keys.get(peer)?.some(fresh) && deps.standing(peer) === "yes";
  const followed = (key: string): boolean => load().on && [...keys].some(([p, ks]) => ks.includes(key) && deps.standing(p) === "yes");

  function emit(): void {
    const next = `${load().on}|${[...keys.keys()].filter(isOnline).sort().join()}`;
    if (next === shown) return;
    shown = next;
    for (const cb of listeners) {
      try {
        cb();
      } catch (e) {
        console.error(e);
      }
    }
  }

  function forgetPeers(): void {
    keys.clear();
    beats.clear();
    readAt.clear();
  }

  function useSeed(s: string): void {
    if (s === seed) return;
    seed = s;
    lastBeat = -Infinity;
    reached = false;
    tried.clear();
  }

  /** Someone who may hold the current key is known to be out: nothing more may be signed with it. */
  const compromised = (rec: PresenceRecord): boolean => Object.keys(rec.given).some((p) => deps.standing(p) === "no");

  function send(on: boolean): Promise<void> {
    lastTs = Math.max(now(), lastTs + 1); // the newest wins the slot, also within one millisecond
    const e = beatEntry(seed, on, lastTs);
    return deps.push(logOf(e.author), { [`${e.author}:${e.id}`]: e });
  }

  async function beat(): Promise<void> {
    const [mine, sent] = [epoch, seed];
    lastBeat = now();
    beating = true;
    const ok = await send(true).then(() => true, () => false); // a failed beat is forgotten: the next one says more
    if (mine !== epoch) return;
    beating = false;
    if (!ok || sent !== seed) return;
    reached = true;
    await tick();
  }

  /** Last word when the switch goes off or the page closes; only after a beat, so never before everything was settled. */
  function goodbye(): void {
    const rec = load();
    // another window may have replaced the key: the old one must sign nothing more
    if (lastBeat !== -Infinity && rec.seed === seed && deps.connected() && !compromised(rec)) void send(false).catch(() => {});
    lastBeat = -Infinity;
  }

  async function giveKey(peers: string[]): Promise<void> {
    const [mine, sent] = [epoch, seed];
    const rec = load();
    const due = peers.filter((p) => rec.given[p] !== true && now() - (tried.get(p) ?? -Infinity) >= PRESENCE_KEY_RETRY_MS);
    if (giving || !due.length) return;
    giving = true;
    try {
      // before sending: a crash in between must not hide who may hold the key
      save({ ...rec, given: { ...rec.given, ...Object.fromEntries(due.map((p) => [p, false])) } });
      await deps.persist();
      const current = () => mine === epoch && load().seed === sent;
      for (const p of due) {
        const allowed = () => current() && load().on && deps.connected() && deps.standing(p) === "yes";
        if (!allowed()) continue;
        tried.set(p, now());
        await deps
          .sendKey(p, presenceKeyOf(sent), rec.slot, allowed, () => {
            const r = load();
            if (current()) save({ ...r, given: { ...r.given, [p]: true } });
          })
          .catch(() => {});
      }
    } finally {
      giving = false;
    }
  }

  async function take(key: string, entries: Record<string, LogEntry>): Promise<void> {
    const mine = epoch;
    const checked = await deps.verified(logOf(key), entries);
    if (mine !== epoch || !followed(key)) return;
    for (const e of checked) {
      if (e.author !== key || e.ts <= (beats.get(key)?.ts ?? -Infinity)) continue;
      try {
        const b = JSON.parse(e.body);
        if (b?.type === "presence") beats.set(key, { on: b.on === true, ts: e.ts });
      } catch {}
    }
    emit();
  }

  async function readKey(key: string): Promise<void> {
    const last = readAt.get(key);
    if (!shouldFetch({ force: last === undefined, sinceLast: now() - (last ?? 0), liveAge: deps.liveAge(logOf(key)), unsent: false })) return;
    readAt.set(key, now());
    const entries = await deps.read(logOf(key)).catch(() => null); // not there yet, or no answer: asked again in a minute
    if (entries) await take(key, entries);
  }

  async function follow(peer: string): Promise<void> {
    if (opening.has(peer)) return;
    const mine = epoch;
    opening.add(peer);
    const ks = await deps.keysOf(peer).catch(() => []);
    if (mine !== epoch) return;
    opening.delete(peer);
    if (!load().on || deps.standing(peer) !== "yes") return;
    keys.set(peer, ks.slice(0, PRESENCE_KEYS_PER_PEER));
    emit();
    await Promise.all(keys.get(peer)!.map(readKey));
  }

  /** Everything that is due now. What it decides, it decides in one go; the promise is for the sending and reading it began. */
  async function tick(): Promise<void> {
    let rec = load();
    if (!rec.on) forgetPeers();
    emit();
    if (!rec.on || !deps.connected() || deps.hiddenFor() >= PRESENCE_HIDDEN_MS || !deps.settled()) return;
    if (compromised(rec)) {
      rec = { ...rec, seed: bytesToHex(randomBytes(32)), given: {} };
      save(rec);
    }
    useSeed(rec.seed);
    const jobs: Promise<void>[] = [];
    if (!beating && now() - lastBeat >= PRESENCE_BEAT_MS) jobs.push(beat());

    const yes: string[] = [];
    let seen = 0;
    for (const p of deps.peers()) {
      if (seen >= MAX_PRESENCE_PEERS) break;
      const s = deps.standing(p);
      if (s !== "no") seen++;
      if (s === "yes") yes.push(p);
    }
    for (const p of keys.keys()) if (!yes.includes(p)) keys.delete(p);
    const used = new Set([...keys.values()].flat());
    for (const m of [beats, readAt]) for (const k of m.keys()) if (!used.has(k)) m.delete(k);
    if (reached) jobs.push(giveKey(yes));
    jobs.push(...yes.map(follow));
    await Promise.all(jobs);
  }

  return {
    tick,
    isOn: (): boolean => load().on,
    isOnline,

    /** Saved when it returns; the first beat, or the last one, goes out on its own. */
    setOn(on: boolean): void {
      const rec = load();
      if (rec.on === on) return;
      if (on) save({ ...rec, on, seed: rec.seed || bytesToHex(randomBytes(32)), slot: rec.slot || bytesToHex(randomBytes(16)) });
      else {
        save({ ...rec, on });
        goodbye();
      }
      void tick().catch(() => {});
    },

    /** The page is going away. */
    close(): void {
      if (load().on) goodbye();
    },

    /** The log of presence key `key` changed; without a usable `change` (a reconnect) it is read again. */
    async changed(key: string, change?: Change): Promise<void> {
      if (!followed(key)) return; // my own log, or someone no longer followed
      try {
        const entries = JSON.parse(change?.state ?? change?.delta ?? "null")?.entries;
        if (entries) return await take(key, entries);
      } catch {}
      readAt.delete(key);
      await readKey(key);
    },

    /** Another persona signed in. */
    reset(): void {
      epoch++;
      useSeed("");
      beating = false;
      opening.clear();
      forgetPeers();
      emit();
    },

    onChange(cb: () => void): () => void {
      listeners.add(cb);
      return () => void listeners.delete(cb);
    },
  };
}
