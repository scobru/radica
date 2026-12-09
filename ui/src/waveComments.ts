// Pure helpers for timed comments on the Music waveform (TASK-082): `m:ss` in and out, and avatar clustering.
import { formatAudioTime } from "./audioPlayer.ts";

/** Longest track position a comment may name (6 h, ms): the same limit the fold applies. */
export const MAX_AT_MS = 21_600_000;

/** `m:ss` of a position in ms. */
export const formatAt = (ms: number): string => formatAudioTime(ms / 1000);

/** "1:23" or "83" (seconds) -> ms; null for empty or anything else ("1:75", "-3", "1.5", "a"). */
export function parseAt(s: string): number | null {
  const m = /^\s*(?:(\d{1,3}):([0-5]?\d)|(\d{1,6}))\s*$/.exec(s);
  if (!m) return null;
  const sec = m[3] !== undefined ? Number(m[3]) : Number(m[1]) * 60 + Number(m[2]);
  return sec * 1000;
}

/** A position as a whole ms inside the track: 0..`durMs` (0..MAX_AT_MS when the duration is unknown). */
export function clampAt(ms: number, durMs: number): number {
  if (!Number.isFinite(ms)) return 0;
  const max = durMs > 0 ? Math.min(durMs, MAX_AT_MS) : MAX_AT_MS;
  return Math.round(Math.min(max, Math.max(0, ms)));
}

export interface AvatarCluster { leftPct: number; ids: string[] }

/** Avatars under the wave. Items sorted by `at`; one avatar of `sizePx` is drawn centred on its position, clamped so it
 *  stays inside `widthPx`. An item joins the last cluster while it is closer than 0.8 x `sizePx` to that cluster's first
 *  avatar, so avatars never hide each other: a cluster of n > 1 shows a count badge. `leftPct` is the cluster's centre
 *  (0..100, edge-clamped). An unknown duration or width gives no clusters (nothing can be placed yet). */
export function layoutAvatars(items: { id: string; at: number }[], durMs: number, widthPx: number, sizePx: number): AvatarCluster[] {
  if (!(durMs > 0) || !(widthPx > 0) || !(sizePx > 0)) return [];
  const lo = sizePx / 2;
  const hi = Math.max(lo, widthPx - sizePx / 2);
  const out: { px: number; ids: string[] }[] = [];
  for (const it of [...items].sort((a, b) => a.at - b.at)) {
    const px = Math.min(hi, Math.max(lo, (clampAt(it.at, durMs) / durMs) * widthPx));
    const last = out[out.length - 1];
    if (last && px - last.px < 0.8 * sizePx) last.ids.push(it.id);
    else out.push({ px, ids: [it.id] });
  }
  return out.map((c) => ({ leftPct: (c.px / widthPx) * 100, ids: c.ids }));
}
