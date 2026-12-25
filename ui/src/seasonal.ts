// Seasonal effects: light falling snow or petals over the page on holidays (TASK-136).
// Importable without a DOM; nothing runs until refreshSeasonal().

import { safeStorage } from "./storage.ts";

export const SEASONAL_STORAGE_KEY = "radica_seasonal"; // "false" = off, anything else = on

export type Season = "christmas" | "easter";

/** Easter Sunday of the Western calendar (anonymous Gregorian algorithm), at local midnight. */
export function easterSunday(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return new Date(year, Math.floor(n / 31) - 1, (n % 31) + 1);
}

function isChristmas(date: Date): boolean {
  const [month, day] = [date.getMonth(), date.getDate()];
  return (month === 11 && day >= 20) || (month === 0 && day <= 6);
}

/** Good Friday to Easter Monday. */
function isEaster(date: Date): boolean {
  const midnight = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  // rounded: a clock change over the weekend makes a day 23 or 25 hours long
  const days = Math.round((midnight.getTime() - easterSunday(date.getFullYear()).getTime()) / 86_400_000);
  return days >= -2 && days <= 1;
}

interface Holiday {
  id: Season;
  on: (date: Date) => boolean;
  /** Adds one particle of radius `r` to the current path. */
  shape: (ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number) => void;
  light: string;
  dark: string;
}

const HOLIDAYS: readonly Holiday[] = [
  { id: "christmas", on: isChristmas, shape: (ctx, x, y, r) => ctx.arc(x, y, r, 0, 2 * Math.PI), light: "#8fa6c0", dark: "#ffffff" },
  { id: "easter", on: isEaster, shape: (ctx, x, y, r, angle) => ctx.ellipse(x, y, r * 2, r, angle, 0, 2 * Math.PI), light: "#e58fb0", dark: "#f4a9c4" },
];

export function seasonOn(date: Date): Season | null {
  return HOLIDAYS.find((h) => h.on(date))?.id ?? null;
}

export function isSeasonalEnabled(): boolean {
  return safeStorage.getItem(SEASONAL_STORAGE_KEY) !== "false";
}

export function setSeasonalEnabled(on: boolean): void {
  safeStorage.setItem(SEASONAL_STORAGE_KEY, on ? "true" : "false");
  refreshSeasonal();
}

const PARTICLES = 40;
const PARTICLES_PHONE = 18;
const FRAME_MS = 32; // just under 1/30 s, so a 60 Hz screen draws every second frame

let running: { season: Season; stop: () => void } | null = null;
let reducedMotion: MediaQueryList | null = null;

/** Start or stop the effect to match the date, the setting, reduced motion and tab visibility. Safe to call repeatedly. */
export function refreshSeasonal(): void {
  if (typeof document === "undefined") return;
  if (!reducedMotion) {
    reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
    reducedMotion.addEventListener("change", refreshSeasonal);
    document.addEventListener("visibilitychange", refreshSeasonal);
  }
  // shortcut: the date is read only here, so a tab left visible over midnight changes late; add a timer if that matters
  const season = isSeasonalEnabled() && !reducedMotion.matches && !document.hidden ? seasonOn(new Date()) : null;
  if (season === (running?.season ?? null)) return;
  running?.stop();
  running = null;
  const holiday = HOLIDAYS.find((h) => h.id === season);
  if (holiday) running = start(holiday);
}

function start(holiday: Holiday): typeof running {
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  canvas.className = "seasonal-fx";
  canvas.setAttribute("aria-hidden", "true");
  document.body.appendChild(canvas);
  const resize = new ResizeObserver(() => {
    canvas.width = canvas.clientWidth;
    canvas.height = canvas.clientHeight;
  });
  resize.observe(canvas);

  // x and y are fractions of the canvas, so a resize keeps the particles spread out
  const particles = Array.from({ length: PARTICLES }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 1.5 + Math.random() * 2,
    speed: 20 + Math.random() * 30, // px per second
    phase: Math.random() * 2 * Math.PI,
  }));
  let last = performance.now();
  const draw = (now: number) => {
    frame = requestAnimationFrame(draw);
    if (now - last < FRAME_MS) return;
    const seconds = Math.min(now - last, 100) / 1000; // no jump after a stall
    last = now;
    const { width, height } = canvas;
    if (!width || !height) return;
    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = document.documentElement.getAttribute("data-theme") === "dark" ? holiday.dark : holiday.light;
    ctx.globalAlpha = 0.7;
    for (const p of particles.slice(0, innerWidth <= 768 ? PARTICLES_PHONE : PARTICLES)) {
      p.y += (p.speed * seconds) / height;
      if (p.y * height > height + 10) {
        p.y = -10 / height;
        p.x = Math.random();
      }
      const angle = p.phase + now / 1500;
      ctx.beginPath();
      holiday.shape(ctx, p.x * width + 12 * Math.sin(angle), p.y * height, p.r, angle);
      ctx.fill();
    }
  };
  let frame = requestAnimationFrame(draw);
  return {
    season: holiday.id,
    stop: () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      canvas.remove();
    },
  };
}
