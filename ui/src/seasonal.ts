// Seasonal effects: light falling snow, confetti, petals or bats over the page on holidays (TASK-137).
// Importable without a DOM; nothing runs until refreshSeasonal().

import { safeStorage } from "./storage.ts";

export const SEASONAL_STORAGE_KEY = "radica_seasonal"; // "false" = off, anything else = on

export type Season = "newyear" | "christmas" | "easter" | "halloween";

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

function isNewYear(date: Date): boolean {
  const [month, day] = [date.getMonth(), date.getDate()];
  return (month === 11 && day === 31) || (month === 0 && day === 1);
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
  /** Colours per theme, shared out among the particles. */
  light: readonly string[];
  dark: readonly string[];
  /** Share of the usual particle count, 1 if absent. */
  density?: number;
}

type Shape = Holiday["shape"];

const confetti: Shape = (ctx, x, y, r, angle) => {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.rect(-2 * r, -r, 4 * r, 2 * r);
  ctx.restore();
};

/** Drawn on a grid where a wing is 10 long; stays within 10 px above and below its centre. */
const bat: Shape = (ctx, x, y, r, angle) => {
  const size = (6 + 2 * r) / 10;
  const beat = Math.sin(angle * 12); // about 0.8 s
  const tip = 0.5 + 3 * beat;
  const wrist = -4.5 + beat;
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(0.25 * Math.sin(angle)); // angle only grows: a sine keeps the bat upright
  ctx.scale(size, size);
  ctx.moveTo(0, -3);
  ctx.lineTo(1.4, -5.5); // right ear
  ctx.lineTo(1.7, -1);
  ctx.quadraticCurveTo(3.5, -1, 4.8, wrist);
  ctx.quadraticCurveTo(8.5, wrist + 1, 10, tip);
  ctx.quadraticCurveTo(7.8, tip / 2 - 0.5, 6.4, tip / 2 + 2.5);
  ctx.quadraticCurveTo(4.8, -0.5, 3.2, 2.8);
  ctx.quadraticCurveTo(1.6, 1.5, 0, 5.5); // tail
  ctx.quadraticCurveTo(-1.6, 1.5, -3.2, 2.8);
  ctx.quadraticCurveTo(-4.8, -0.5, -6.4, tip / 2 + 2.5);
  ctx.quadraticCurveTo(-7.8, tip / 2 - 0.5, -10, tip);
  ctx.quadraticCurveTo(-8.5, wrist + 1, -4.8, wrist);
  ctx.quadraticCurveTo(-3.5, -1, -1.7, -1);
  ctx.lineTo(-1.4, -5.5); // left ear
  ctx.closePath();
  ctx.restore();
};

// The first match wins: newyear stays before christmas, whose dates include it.
const HOLIDAYS: readonly Holiday[] = [
  { id: "newyear", on: isNewYear, shape: confetti, light: ["#d62f4b", "#1f78d1", "#d98a00", "#238a4b", "#8a3fc4"], dark: ["#ff6b81", "#5cb8ff", "#ffd54a", "#5fe08f", "#cf8cff"] },
  { id: "christmas", on: isChristmas, shape: (ctx, x, y, r) => ctx.arc(x, y, r, 0, 2 * Math.PI), light: ["#8fa6c0"], dark: ["#ffffff"] },
  { id: "easter", on: isEaster, shape: (ctx, x, y, r, angle) => ctx.ellipse(x, y, r * 2, r, angle, 0, 2 * Math.PI), light: ["#e58fb0"], dark: ["#f4a9c4"] },
  { id: "halloween", on: (date) => date.getMonth() === 9 && date.getDate() >= 25, shape: bat, light: ["#4b2a73"], dark: ["#b79bea", "#ff9d45"], density: 0.4 },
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
    const colours = document.documentElement.getAttribute("data-theme") === "dark" ? holiday.dark : holiday.light;
    ctx.globalAlpha = 0.7;
    const count = Math.round((innerWidth <= 768 ? PARTICLES_PHONE : PARTICLES) * (holiday.density ?? 1));
    for (const [i, p] of particles.slice(0, count).entries()) {
      p.y += (p.speed * seconds) / height;
      if (p.y * height > height + 10) {
        p.y = -10 / height;
        p.x = Math.random();
      }
      const angle = p.phase + now / 1500;
      ctx.fillStyle = colours[i % colours.length];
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
