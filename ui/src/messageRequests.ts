// Message requests (TASK-177): direct messages and Secret Chats from people I do not follow wait under "Requests" until
// their Linfa (linfa.ts) reaches the level I chose. Nothing is refused or deleted: this only says which conversations wait.
import { STAGES, stageOf } from "./linfa.ts";

/** Indexes of STAGES that can be chosen; 0 = Off. */
export const REQUEST_LEVELS = [0, 1, 2, 3, 4] as const;
/** The pass of somebody I accepted, follow or wrote to: above every stage. */
export const ACCEPTED = STAGES.length;
/** Passes reached by level alone that are stored: strangers must not grow the durable package. */
export const AUTO_PASS_CAP = 500;
export const RECHECK_MS = 10 * 60_000;
/** After a feed that could not be read. */
export const RETRY_MS = 30_000;

/** `min`: the chosen level, absent until chosen. `passed`: the highest stage each person was let in with. */
export interface DmFilter { min?: number; passed: Record<string, number> }

export const dmFilterKey = (me: string): string => `radica_dm_filter_${me}`;

const HEX64 = /^[0-9a-f]{64}$/;
const isLevel = (v: unknown): v is number => (REQUEST_LEVELS as readonly unknown[]).includes(v);

/** The stored value without anything invalid; never throws. */
export function parseDmFilter(raw: string | null): DmFilter {
  let v: any;
  try {
    v = JSON.parse(raw || "{}");
  } catch {}
  const passed = Object.entries(v?.passed ?? {}).filter(
    (e): e is [string, number] => HEX64.test(e[0]) && Number.isInteger(e[1]) && (e[1] as number) >= 1 && (e[1] as number) <= ACCEPTED,
  );
  return { ...(isLevel(v?.min) ? { min: v.min } : {}), passed: Object.fromEntries(passed) };
}

/** Backup import: this device's level wins, each person keeps their highest pass. */
export function mergeDmFilter(local: string | null, backup: string | null): string {
  const mine = parseDmFilter(local);
  const theirs = parseDmFilter(backup);
  const all = { ...mine.passed };
  for (const [peer, stage] of Object.entries(theirs.passed)) all[peer] = Math.max(stage, all[peer] ?? 0);
  let auto = 0;
  const passed = Object.fromEntries(Object.entries(all).filter(([, stage]) => stage === ACCEPTED || ++auto <= AUTO_PASS_CAP));
  return JSON.stringify({ min: mine.min ?? theirs.min, passed });
}

export interface MessageRequestsDeps {
  store: Pick<Storage, "getItem" | "setItem">;
  me(): string | null | undefined;
  isFollowed(peer: string): boolean;
  hasWritten(peer: string): boolean;
  hasConversation(peer: string): boolean;
  /** Their Linfa as I see it; null: their feed could not be read now. */
  linfaTotal(peer: string): Promise<number | null>;
  /** Somebody left Requests by level. */
  onPass(): void;
  now?(): number;
}

export interface MessageRequests {
  /** The chosen level; 0 (Off) without a persona. */
  level(): number;
  setLevel(level: number): void;
  isRequest(peer: string): boolean;
  /** Let `peer` in for good. */
  accept(peer: string): void;
  /** Work out the level of those of `peers` who wait, one at a time in the background. */
  check(peers: string[]): Promise<void>;
}

export function createMessageRequests(deps: MessageRequestsDeps): MessageRequests {
  const now = deps.now ?? Date.now;
  const sessionPasses = new Map<string, number>(); // reached by level past AUTO_PASS_CAP
  const checkAgainAt = new Map<string, number>();
  let waiting: string[] = [];
  let running: Promise<void> | null = null;

  let cached: { raw: string | null; val: DmFilter } | undefined; // isRequest runs for every row on every redraw
  const read = (me: string): DmFilter => {
    const raw = deps.store.getItem(dmFilterKey(me));
    if (cached?.raw !== raw) cached = undefined;
    return (cached ??= { raw, val: parseDmFilter(raw) }).val;
  };
  const save = (me: string, filter: DmFilter) => deps.store.setItem(dmFilterKey(me), JSON.stringify(filter));

  const level = (): number => {
    const me = deps.me();
    return me ? (read(me).min ?? 0) : 0;
  };

  const acceptAll = (peers: string[]): void => {
    const me = deps.me();
    if (!me) return;
    const filter = read(me);
    const fresh = peers.filter((p) => p !== me && HEX64.test(p) && filter.passed[p] !== ACCEPTED);
    if (fresh.length) save(me, { ...filter, passed: { ...filter.passed, ...Object.fromEntries(fresh.map((p) => [p, ACCEPTED])) } });
  };

  const passByLevel = (me: string, peer: string, stage: number): void => {
    const filter = read(me);
    const auto = Object.values(filter.passed).filter((s) => s < ACCEPTED).length;
    if (!(peer in filter.passed) && auto >= AUTO_PASS_CAP) sessionPasses.set(peer, stage);
    else save(me, { ...filter, passed: { ...filter.passed, [peer]: stage } });
  };

  const isRequest = (peer: string): boolean => {
    const me = deps.me();
    const min = level();
    if (!me || !min || peer === me) return false;
    if (Math.max(read(me).passed[peer] ?? 0, sessionPasses.get(peer) ?? 0) >= min) return false;
    return !deps.isFollowed(peer) && !deps.hasWritten(peer) && deps.hasConversation(peer);
  };

  const run = async (me: string): Promise<void> => {
    while (deps.me() === me) {
      const peer = waiting.find((p) => (checkAgainAt.get(p) ?? 0) <= now() && isRequest(p));
      if (!peer) return;
      const min = level();
      const total = await deps.linfaTotal(peer).catch(() => null);
      if (deps.me() !== me) return;
      if (level() !== min) continue; // another level was chosen meanwhile: asked again if it still matters
      checkAgainAt.set(peer, now() + (total === null ? RETRY_MS : RECHECK_MS));
      const stage = total === null ? 0 : stageOf(total).index;
      if (stage < min || !isRequest(peer)) continue;
      passByLevel(me, peer, stage);
      deps.onPass();
    }
  };

  return {
    level,
    setLevel(min) {
      const me = deps.me();
      if (!me || !isLevel(min)) return;
      save(me, { ...read(me), min });
      checkAgainAt.clear();
    },
    isRequest,
    accept: (peer) => acceptAll([peer]),
    async check(peers) {
      const me = deps.me();
      if (!me || !level()) return;
      // following and having written can end (unfollow, disappearing messages): kept from now on
      acceptAll(peers.filter((p) => deps.isFollowed(p) || deps.hasWritten(p)));
      waiting = peers;
      await (running ??= run(me).finally(() => (running = null)));
    },
  };
}
