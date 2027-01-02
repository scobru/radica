// Pure helpers for TASK-179 Optional Modern Layout (Beta):
// layout mode parsing, promo visibility, compact filter label, throttled auto-translation scheduler,
// synthesized badge summary, and Floating Chat Dock moderation-aware selectors.
// No DOM access and no top-level t() calls so Node tests run directly.

import type { ChatMessage } from "./types.ts";

export const UI_LAYOUT_KEY = "radica_ui_layout";
export const UI_PROMO_DISMISSED_KEY = "radica_ui_promo_dismissed";
export const RAIL_KEY = "radica_ui_rail"; // "icons" = collapsed Modern rail, anything else = full
export const AUTO_TRANSLATE_KEY = "radica_auto_translate";

export type UiLayoutMode = "classic" | "modern";

export function parseUiLayout(raw: string | null | undefined): UiLayoutMode {
  return raw === "modern" ? "modern" : "classic";
}

export function isModernLayoutActive(mode: UiLayoutMode, messengerMode: boolean): boolean {
  return !messengerMode && mode === "modern";
}

export function shouldShowLayoutPromo(
  mode: UiLayoutMode,
  dismissed: boolean,
  messengerMode: boolean,
): boolean {
  return !messengerMode && mode === "classic" && !dismissed;
}

export interface FilterChipResult {
  label: string;
  filtered: boolean;
}

export function formatFilterChipLabel(
  sort: string,
  category: string,
  tr: (key: string) => string,
): FilterChipResult {
  const sortLabels: Record<string, string> = {
    recent: tr("Recent"),
    top24h: tr("Top 24h"),
    top7d: tr("Top 7 days"),
    topAll: tr("Top all time"),
  };
  const catLabels: Record<string, string> = {
    all: tr("All"),
    thought: tr("Thoughts"),
    moment: tr("Moments"),
    event: tr("Events"),
    poll: tr("Polls"),
  };
  const sortLabel = sortLabels[sort] ?? tr("Recent");
  const catLabel = catLabels[category] ?? tr("All");
  const filtered = sort !== "recent" || category !== "all";
  return { label: `${sortLabel} · ${catLabel}`, filtered };
}

export interface AutoTranslateCandidate {
  key: string;
  from: string | null;
  hasTranslation: boolean;
}

export interface AutoTranslateSchedulerOptions {
  maxConcurrent?: number;
  maxPerBatch?: number;
}

export interface AutoTranslateScheduler {
  pickTargets(candidates: readonly AutoTranslateCandidate[], readerLang: string): AutoTranslateCandidate[];
  markInFlight(key: string): void;
  markDone(key: string): void;
  markFailed(key: string): void;
  setReverted(key: string, reverted: boolean): void;
  isReverted(key: string): boolean;
  inFlightCount(): number;
  reset(): void;
}

/**
 * Throttles automatic on-device translation so visible posts translate sequentially
 * without flooding the Bergamot worker or fighting manual "Show original" toggles.
 */
export function createAutoTranslateScheduler(opts: AutoTranslateSchedulerOptions = {}): AutoTranslateScheduler {
  const maxConcurrent = Math.max(1, opts.maxConcurrent ?? 1);
  const maxPerBatch = Math.max(1, opts.maxPerBatch ?? 6);
  const inFlight = new Set<string>();
  const failed = new Set<string>();
  const reverted = new Set<string>();

  return {
    pickTargets(candidates, readerLang) {
      if (inFlight.size >= maxConcurrent) return [];
      const room = Math.min(maxPerBatch, maxConcurrent - inFlight.size);
      const out: AutoTranslateCandidate[] = [];
      for (const c of candidates) {
        if (out.length >= room) break;
        if (!c.from || c.from === readerLang) continue;
        if (c.hasTranslation) continue;
        if (inFlight.has(c.key) || failed.has(c.key) || reverted.has(c.key)) continue;
        out.push(c);
      }
      return out;
    },
    markInFlight(key) {
      inFlight.add(key);
    },
    markDone(key) {
      inFlight.delete(key);
    },
    markFailed(key) {
      inFlight.delete(key);
      failed.add(key);
    },
    setReverted(key, on) {
      if (on) reverted.add(key);
      else reverted.delete(key);
    },
    isReverted(key) {
      return reverted.has(key);
    },
    inFlightCount() {
      return inFlight.size;
    },
    reset() {
      inFlight.clear();
      failed.clear();
      reverted.clear();
    },
  };
}

export interface AuthorBadgeSummaryInput {
  trustTier: number;
  trustLabel?: string;
  githubPoh: boolean;
  googlePoh: boolean;
  anteBits: number;
  skipRooted?: boolean;
}

export interface AuthorBadgeItem {
  kind: "trust" | "github" | "google" | "ante";
  label: string;
}

export function anteLabelForBits(bits: number): string | null {
  if (bits >= 24) return `Veteran · ${bits}b`;
  if (bits >= 20) return `Forged · ${bits}b`;
  if (bits >= 16) return `Seeded · ${bits}b`;
  return null;
}

/** Synthesizes inline trust/PoH/Ante proofs into a compact count + popover list for Modern cards. */
export function summarizeAuthorBadges(input: AuthorBadgeSummaryInput): { count: number; items: AuthorBadgeItem[] } {
  const items: AuthorBadgeItem[] = [];
  const label = input.trustLabel?.trim();
  if (label && !(input.skipRooted && input.trustTier === 1 && label === "Rooted")) {
    items.push({ kind: "trust", label });
  }
  if (input.githubPoh) items.push({ kind: "github", label: "GitHub PoH" });
  if (input.googlePoh) items.push({ kind: "google", label: "Google PoH" });
  const ante = anteLabelForBits(input.anteBits);
  if (ante) items.push({ kind: "ante", label: ante });
  return { count: items.length, items };
}

export interface DockConversationInput {
  peer: string;
  roomId: string;
  unread: number;
  lastTs: number;
  preview: string;
  online: boolean;
  isRemoved?: boolean;
  isRequest?: boolean;
  previewAuthor?: string;
  previewId?: string;
}

export interface DockConversation {
  peer: string;
  roomId: string;
  unread: number;
  lastTs: number;
  preview: string;
  online: boolean;
}

/** Layer 1 + Layer 2 filter for Floating Chat Dock conversation list. */
export function selectDockConversations(input: {
  items: readonly DockConversationInput[];
  me: string;
  isHiddenAuthor: (pk: string) => boolean;
  maskFn?: (text: string) => string;
  limit?: number;
}): DockConversation[] {
  const { items, me, isHiddenAuthor, maskFn, limit = 12 } = input;
  const visible = items
    .filter((c) => {
      if (!c.peer || c.peer === me) return false;
      if (c.isRemoved || c.isRequest) return false;
      if (isHiddenAuthor(c.peer)) return false;
      if (c.previewAuthor && c.previewAuthor !== me && isHiddenAuthor(c.previewAuthor)) return false;
      return true;
    })
    .map((c) => ({
      peer: c.peer,
      roomId: c.roomId,
      unread: Math.max(0, c.unread),
      lastTs: c.lastTs,
      preview: c.preview ? (maskFn ? maskFn(c.preview) : c.preview) : "",
      online: Boolean(c.online),
    }))
    .sort((a, b) => {
      if ((b.unread > 0 ? 1 : 0) !== (a.unread > 0 ? 1 : 0)) return b.unread - a.unread;
      return b.lastTs - a.lastTs;
    });
  return visible.slice(0, Math.max(0, limit));
}

export function dockUnreadTotal(convs: readonly Pick<DockConversation, "unread">[]): number {
  let n = 0;
  for (const c of convs) n += Math.max(0, c.unread);
  return n;
}

/**
 * Layer 1 + Layer 2 filter for messages shown in the Floating Chat Dock thread.
 * Authors always still see their own messages.
 */
export function filterDockMessages(
  messages: readonly ChatMessage[],
  me: string,
  isMessageHidden: (msg: ChatMessage) => boolean,
  maskFn?: (text: string) => string,
): ChatMessage[] {
  const out: ChatMessage[] = [];
  for (const m of messages) {
    if (m.sender !== me && isMessageHidden(m)) continue;
    out.push(maskFn ? { ...m, text: maskFn(m.text) } : m);
  }
  return out;
}
