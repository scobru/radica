// Pure notification read/clear/dismiss persistence helpers shared by FreenetClient and unit tests.
// Merges durable local storage marks/IDs monotonically with signed `inbox/<me>` log state so reloads
// in sandboxed shells and delayed inbox fetches never regress read or cleared notifications.

import type { NotificationItem } from "./types.ts";

export interface NotifStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface InboxNotifState {
  readUpTo: number;
  clearUpTo: number;
  readIds: ReadonlySet<string>;
  dismissedIds: ReadonlySet<string>;
}

export interface EffectiveNotifState {
  readUpTo: number;
  clearUpTo: number;
  readIds: Set<string>;
  dismissedIds: Set<string>;
}

export const MAX_TRACKED_NOTIF_IDS = 500;

export const notifsKey = (owner: string): string => `freenet_notifs_${owner}`;
export const notifsDismissedKey = (owner: string): string => `freenet_notifs_dismissed_${owner}`;
export const notifsReadIdsKey = (owner: string): string => `freenet_notifs_read_ids_${owner}`;
export const notifsReadUpToKey = (owner: string): string => `freenet_notifs_read_upto_${owner}`;
export const notifsClearUpToKey = (owner: string): string => `freenet_notifs_clear_upto_${owner}`;

/** Safely parse a JSON array of non-empty string notification IDs from storage. */
export function readNotifIdList(store: Pick<NotifStorageLike, "getItem">, key: string): string[] {
  try {
    const raw = JSON.parse(store.getItem(key) || "[]");
    if (!Array.isArray(raw)) return [];
    return raw.filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

/** Append new unique IDs preserving order, capped to the newest `cap` entries; returns true only when storage changed. */
export function writeNotifIdList(
  store: NotifStorageLike,
  key: string,
  additions: Iterable<string>,
  cap = MAX_TRACKED_NOTIF_IDS,
): boolean {
  const existing = readNotifIdList(store, key);
  const seen = new Set(existing);
  const next = [...existing];
  let added = false;
  for (const id of additions) {
    if (typeof id !== "string" || id.length === 0 || seen.has(id)) continue;
    seen.add(id);
    next.push(id);
    added = true;
  }
  const capped = cap > 0 ? next.slice(-cap) : [];
  if (!added && capped.length === existing.length) return false;
  store.setItem(key, JSON.stringify(capped));
  return true;
}

/** Read a monotonic numeric notification watermark (`0` when absent, negative, or non-finite). */
export function readNotifMark(store: Pick<NotifStorageLike, "getItem">, key: string): number {
  const raw = store.getItem(key);
  if (!raw) return 0;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Advance a monotonic notification watermark only when `value` is finite and strictly greater than the stored value. */
export function writeMaxNotifMark(
  store: NotifStorageLike,
  key: string,
  value: number,
): { value: number; changed: boolean } {
  const prev = readNotifMark(store, key);
  if (typeof value === "number" && Number.isFinite(value) && value > prev) {
    store.setItem(key, String(value));
    return { value, changed: true };
  }
  return { value: prev, changed: false };
}

/** Merge durable storage marks/IDs with optional signed `inbox/<me>` state using Math.max and set union. */
export function effectiveNotifState(
  store: Pick<NotifStorageLike, "getItem">,
  owner: string,
  inbox?: Partial<InboxNotifState>,
): EffectiveNotifState {
  const readUpTo = Math.max(
    readNotifMark(store, notifsReadUpToKey(owner)),
    typeof inbox?.readUpTo === "number" && Number.isFinite(inbox.readUpTo) && inbox.readUpTo > 0 ? inbox.readUpTo : 0,
  );
  const clearUpTo = Math.max(
    readNotifMark(store, notifsClearUpToKey(owner)),
    typeof inbox?.clearUpTo === "number" && Number.isFinite(inbox.clearUpTo) && inbox.clearUpTo > 0 ? inbox.clearUpTo : 0,
  );
  const readIds = new Set(readNotifIdList(store, notifsReadIdsKey(owner)));
  if (inbox?.readIds) {
    for (const id of inbox.readIds) if (id) readIds.add(id);
  }
  const dismissedIds = new Set(readNotifIdList(store, notifsDismissedKey(owner)));
  if (inbox?.dismissedIds) {
    for (const id of inbox.dismissedIds) if (id) dismissedIds.add(id);
  }
  return { readUpTo, clearUpTo, readIds, dismissedIds };
}

/** True when a notification is already marked read or covered by `readUpTo` / `readIds`. */
export function isNotificationRead(
  item: Pick<NotificationItem, "id" | "timestamp" | "read">,
  state: Pick<EffectiveNotifState, "readUpTo" | "readIds">,
): boolean {
  return Boolean(item.read || item.timestamp <= state.readUpTo || state.readIds.has(item.id));
}

/** Drop dismissed/cleared items and promote items covered by `readUpTo`/`readIds` to `read: true`. */
export function applyNotifStateToList(
  list: readonly NotificationItem[],
  state: EffectiveNotifState,
): { list: NotificationItem[]; changed: boolean } {
  let changed = false;
  const out: NotificationItem[] = [];
  for (const item of list) {
    if (state.dismissedIds.has(item.id) || item.timestamp <= state.clearUpTo) {
      changed = true;
      continue;
    }
    if (!item.read && isNotificationRead(item, state)) {
      changed = true;
      out.push({ ...item, read: true });
    } else {
      out.push(item);
    }
  }
  return { list: out, changed };
}

/** Compute the highest finite positive timestamp across `list`, `extraTimestamps`, and `prev` (`0` if none). */
export function computeNotifWatermark(
  list: readonly Pick<NotificationItem, "timestamp">[],
  prev = 0,
  extraTimestamps: readonly number[] = [],
): number {
  let max = Number.isFinite(prev) && prev > 0 ? prev : 0;
  for (const item of list) {
    if (typeof item.timestamp === "number" && Number.isFinite(item.timestamp) && item.timestamp > max) {
      max = item.timestamp;
    }
  }
  for (const ts of extraTimestamps) {
    if (typeof ts === "number" && Number.isFinite(ts) && ts > max) {
      max = ts;
    }
  }
  return max;
}
