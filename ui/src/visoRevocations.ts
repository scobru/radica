// App keys a Viso persona revoked ("Authorized apps" in Viso). The persona publishes the signed slot `revoked:<app key>` in
// its own identity contract, and every certificate for that key signed at or before the slot's time is void: what was
// written with it is not shown. A newer certificate for the same key is valid (the person signed in again).
// Rule and format: github.com/scobru/viso, docs/dapp-integration.md "Honouring revocations" and docs/resources.md.
//
// For readers only: what the feed and log stores keep and push never depends on it, so a void record is hidden, never deleted or sent
// differently (the contracts still hold it, and dropping it locally would make the sync push and fetch it for ever).
// A lookup that failed, or found no identity contract, means "unknown": what is already known stays.

import { visoRevokedOf } from "./viso.ts";
import { limiter } from "./limit.ts";
import type { Cert } from "./whoiam.ts";

export const REVOKED_KEY = "radica_viso_revoked";
/** How long an answer, or a miss, stands before the persona is asked again. Most misses are personas without a contract. */
export const RECHECK_FOUND_MS = 10 * 60_000;
export const RECHECK_MISSED_MS = 30 * 60_000;

export interface Revocations {
  /** Whether `cert` by `author` is revoked, as far as is known now; asks Viso in the background when it is time to. */
  isVoid(author: string, cert?: Cert | null): boolean;
  /** Ask again about the personas already met whose last answer is old. */
  recheck(): void;
  /** Goes up with every new revocation: what was filtered before is out of date. */
  readonly version: number;
}

export interface RevocationsDeps {
  /** The persona's identity contract state; null when it has none or the lookup failed. */
  lookup: (pkHex: string) => Promise<Uint8Array | null>;
  storage: { getItem(key: string): string | null; setItem(key: string, value: string): void };
  /** While false nobody is asked: a miss would stand for half an hour. `recheck` asks once it is true. */
  isConnected: () => boolean;
  onRevoked: (author: string) => void;
  now?: () => number;
}

/** The app key (lowercase hex) a certificate authorizes, or null. */
export const appKeyOf = (cert: Cert): string | null => /^wd1\.([0-9a-f]{64})\./i.exec(cert.challenge ?? "")?.[1].toLowerCase() ?? null;

export function createRevocations({ lookup, storage, isConnected, onRevoked, now = Date.now }: RevocationsDeps): Revocations {
  const revoked = new Map<string, number>(); // `<persona>:<app key>` -> time of its revocation
  const due = new Map<string, number>(); // persona -> when to ask again; Infinity while asking
  const gate = limiter(2); // a miss holds its slot for seconds, and the other background reads share the queue behind it
  let version = 0;

  try {
    for (const [k, ts] of Object.entries(JSON.parse(storage.getItem(REVOKED_KEY) ?? "{}"))) {
      if (/^[0-9a-f]{64}:[0-9a-f]{64}$/.test(k) && Number.isSafeInteger(ts)) revoked.set(k, ts as number);
    }
  } catch {}

  async function ask(author: string): Promise<void> {
    if (!isConnected()) return void due.set(author, 0);
    due.set(author, Infinity);
    let found = false;
    let news = false;
    try {
      const state = await gate(() => lookup(author));
      found = !!state;
      for (const [key, ts] of state ? await visoRevokedOf(state, author) : []) {
        const k = `${author}:${key}`;
        if ((revoked.get(k) ?? -1) >= ts) continue; // an old copy of the contract never takes a revocation back
        revoked.set(k, ts);
        news = true;
      }
    } catch {}
    due.set(author, now() + (found ? RECHECK_FOUND_MS : RECHECK_MISSED_MS));
    if (!news) return;
    version++;
    storage.setItem(REVOKED_KEY, JSON.stringify(Object.fromEntries(revoked)));
    onRevoked(author);
  }

  return {
    isVoid(author, cert) {
      if (!cert) return false; // signed by the persona's own key
      if ((due.get(author) ?? 0) <= now()) void ask(author);
      const key = appKeyOf(cert);
      return key !== null && cert.ts <= (revoked.get(`${author}:${key}`) ?? -1);
    },
    recheck() {
      for (const [author, at] of due) if (at <= now()) void ask(author);
    },
    get version() {
      return version;
    },
  };
}
