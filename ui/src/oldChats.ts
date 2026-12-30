// Old-format entries of direct messages and rooms (written before log contract v2, 2026-11-20): log v4 refuses them, so they
// stay under the earlier contracts (TASK-148). Readers get them from there, merged like the copy of TASK-154: read only,
// never stored as a log and never pushed. Private: they are encrypted, and no copy of them is made anywhere.

import { formatLogEntryMessage, verifyAuthorSignature } from "./crypto.ts";
import type { LogEntry } from "./logfold.ts";
import { dmParticipants, survivesStrictVerify } from "../../shared/legacyFilter.js";

const NONE: LogEntry[] = [];
const NONE_KEY = "radica_old_chats_none";
const RETRY_MS = 60_000;

export interface OldChatsDeps {
  /** What the earlier contracts hold of log `name`; `complete` is false when one of them did not answer. */
  legacy: (name: string) => Promise<{ states: { entries?: Record<string, LogEntry> }[]; complete: boolean }>;
  isConnected: () => boolean;
  storage: { getItem(k: string): string | null; setItem(k: string, v: string): void };
  onReady: (name: string) => void;
  now?: () => number;
}

export class OldChats {
  private readonly deps: OldChatsDeps;
  private readonly now: () => number;
  private found = new Map<string, LogEntry[]>();
  private askAt = new Map<string, number>(); // when a read may ask (again)

  constructor(deps: OldChatsDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => Date.now());
  }

  /** The old entries of a conversation's or room's log; the first read asks for them. The same array while unchanged. */
  public log(name: string): LogEntry[] {
    if (!/^(dm|room)\//.test(name)) return NONE;
    if (this.deps.isConnected() && this.now() >= (this.askAt.get(name) ?? 0)) {
      this.askAt.set(name, Infinity);
      if (!this.none().includes(name)) void this.load(name);
    }
    return this.found.get(name) ?? NONE;
  }

  /** Logs known to have no old entry anywhere: not asked for again on this device. */
  private none(): string[] {
    try {
      return JSON.parse(this.deps.storage.getItem(NONE_KEY) ?? "[]");
    } catch {
      return [];
    }
  }

  private async load(name: string): Promise<void> {
    const old = await this.deps.legacy(name).catch(() => null);
    const dm = dmParticipants(name);
    const byKey = new Map((this.found.get(name) ?? NONE).map((e) => [`${e.author}:${e.id}`, e]));
    const had = byKey.size;
    for (const [k, e] of (old?.states ?? []).flatMap((s) => Object.entries(s.entries ?? {}))) {
      if (!e || (e.v !== undefined && e.v !== null) || k !== `${e.author}:${e.id}` || byKey.has(k)) continue;
      if (typeof e.ts !== "number" || e.ts > this.now() || typeof e.body !== "string" || typeof e.sig !== "string") continue;
      if ((dm && !dm.includes(e.author)) || !survivesStrictVerify(e)) continue;
      if (await verifyAuthorSignature(formatLogEntryMessage(name, e.author, e.id, e.ts, e.body), e.sig, e.author, e.cert).catch(() => false)) byKey.set(k, e);
    }
    if (!old?.complete) this.askAt.set(name, this.now() + RETRY_MS);
    // all missing may only be this node not finding them: asked again next session
    else if (!byKey.size && old.states.length) this.deps.storage.setItem(NONE_KEY, JSON.stringify([...new Set([...this.none(), name])]));
    if (byKey.size === had) return;
    this.found.set(name, [...byKey.values()]);
    this.deps.onReady(name);
  }
}
