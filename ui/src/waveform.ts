// The Music page waveform (TASK-082): FreeTunes' `peaks` (one base64url char per slice, level 0..63) drawn as SVG bars.
import { trackWaveformBars } from "./audioPlayer.ts";

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** Whether `s` is a usable peaks string. It comes from the network, so length and alphabet are checked. */
export const isPeaks = (s: unknown): s is string => typeof s === "string" && /^[A-Za-z0-9_-]{8,400}$/.test(s);

/** SVG path (viewBox `0 0 <peaks.length> 64`) of vertical bars centred on the middle line, as in FreeTunes. */
export function wavePath(peaks: string): string {
  return [...peaks].map((c, x) => {
    const h = Math.max(1, (B64.indexOf(c) / 63) * 60);
    return `M${x + 0.5} ${32 - h / 2}v${h}`;
  }).join("");
}

/** Peaks for a release without real ones: the old deterministic bars from `seed`, so there is one render path. */
export function pseudoPeaks(seed: string, count = 24): string {
  return trackWaveformBars(seed, Math.max(8, count)).map((v) => B64[Math.round((Math.min(100, v) / 100) * 63)]).join("");
}

/** Where `x` falls between `left` and `left + width`, clamped to 0..1 (0 when the width is unknown). */
export function fractionAt(x: number, left: number, width: number): number {
  if (!(width > 0) || !Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, (x - left) / width));
}
