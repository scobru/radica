// Spore Radio integration (github.com/scobru/spore) for Radica.
// Detects spore:radio:<roomId> links and renders radio cards whose on-air status is read from Spore's radio contract.
// The contract is unsigned: anyone with the room id can write it, so station text is untrusted.

import { maskText } from "./caption.ts";
import { keyOf } from "./contractKey.ts";
import { escapeHtml as esc } from "./html.ts";

export const SPORE_REPO = "https://github.com/scobru/spore";
// shortcut: BLAKE3 of spore's src/wasm/radio_contract.wasm, pinned; a rebuilt contract reads "unknown" until bumped.
export const RADIO_CODE_HASH = "7af8146c5a92e797d9cfd23e1ffd8f52d3a987a4f44b91201f1d7525ce7ca3c2";

export const radioInstance = (roomId: string): string => keyOf(RADIO_CODE_HASH, new TextEncoder().encode(roomId)).encode();

export interface SporeRadioRef {
  djKey: string;
  stationName?: string;
}

export interface RadioStation {
  station_name: string;
  dj_name: string;
  now_playing: string;
  live: boolean;
  ts: number;
}

export type RadioStatus = "online" | "offline" | "unknown";

const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The station in a radio room's state, or null when it cannot be read. A state without a station is off air. */
export function parseRadioState(bytes: Uint8Array | null): RadioStation | null {
  if (!bytes) return null;
  try {
    const state = JSON.parse(new TextDecoder().decode(bytes));
    if (!state || typeof state !== "object" || Array.isArray(state)) return null;
    const s = state.station ?? {};
    return {
      station_name: str(s.station_name),
      dj_name: str(s.dj_name),
      now_playing: str(s.now_playing),
      live: s.live === true,
      ts: typeof s.ts === "number" ? s.ts : 0,
    };
  } catch {
    return null;
  }
}

// shortcut: compares the broadcaster's clock with the reader's; a skew of 90 s or more reads offline.
export const radioStatus = (station: RadioStation | null | undefined, now = Date.now()): RadioStatus =>
  !station ? "unknown" : station.live && Math.abs(now - station.ts) < 90_000 ? "online" : "offline";

/** Regex to detect spore:radio:<key>, spore://radio/<key>, #spore-radio/<key>, #spore-radio=<key> or markdown link [label](spore:radio:<key>) */
const SPORE_RADIO_RE = /(?:spore:radio:|spore:\/\/radio\/|#\/?spore-radio[\/=])([a-zA-Z0-9_-]{3,64})/i;
const SPORE_MD_RE = /\[([^\]]+)\]\((?:spore:radio:|spore:\/\/radio\/|#\/?spore-radio[\/=])([a-zA-Z0-9_-]{3,64})\)/i;

export function sporeRadioLink(caption: string): SporeRadioRef | null {
  if (!caption) return null;
  const md = SPORE_MD_RE.exec(caption);
  if (md) return { djKey: md[2], stationName: md[1].replace(/^📻\s*/, "") };
  const uri = SPORE_RADIO_RE.exec(caption);
  return uri ? { djKey: uri[1] } : null;
}

// Last read of each room, by exact room id (the contract key is case-sensitive).
const rooms = new Map<string, { at: number; station: RadioStation | null; read: Promise<void> }>();

const BADGES: Record<RadioStatus, [cls: string, html: string]> = {
  online: ["spore-radio-live-badge", `<span class="spore-radio-pulse"></span>🔴 LIVE NOW`],
  offline: ["spore-radio-offline-badge", "⚪ OFFLINE"],
  unknown: ["spore-radio-offline-badge", "⚪ STATUS UNKNOWN"],
};

const shortId = (id: string): string => (id.length > 12 ? `${id.slice(0, 8)}...` : id);
const djText = (id: string, s?: RadioStation | null): string => `@${s?.dj_name ? maskText(s.dj_name) : shortId(id)}`;
const nowText = (s?: RadioStation | null): string => maskText(s?.now_playing || "Continuous P2P Audio Stream");

/** Render a Spore Radio Card in feeds, chat, communities and profiles */
export function sporeRadioCard(caption: string): string {
  const ref = sporeRadioLink(caption);
  if (!ref) return "";

  const station = rooms.get(ref.djKey)?.station;
  const status = radioStatus(station);
  const [badgeClass, badgeHtml] = BADGES[status];
  const title = maskText(station?.station_name || ref.stationName || `Spore FM (@${shortId(ref.djKey)})`);
  const sporeUri = `spore:radio:${ref.djKey}`;

  return (
    `<div class="spore-radio-card blog-post-card" data-dj-key="${esc(ref.djKey)}">` +
    `<div class="blog-embed-card spore-radio-embed">` +
    `<div class="blog-embed-head">` +
    `<span class="blog-badge spore-radio-badge">&#x1F4FB; Spore Radio</span>` +
    `<span class="${badgeClass}" data-status="${status}">${badgeHtml}</span>` +
    `<span class="spore-radio-ring-badge">4-Slot Ring Buffer</span>` +
    `</div>` +
    `<div class="spore-radio-body">` +
    `<div class="spore-radio-station-title">${esc(title)}</div>` +
    `<div class="spore-radio-meta">DJ: <b>${esc(djText(ref.djKey, station))}</b> \u00B7 <span class="spore-radio-protocol">Freenet P2P Stream</span></div>` +
    `<div class="spore-radio-now-playing">` +
    `<span class="spore-radio-np-icon">&#x1F3B5;</span> ` +
    `<span class="spore-radio-np-text">${esc(nowText(station))}</span>` +
    `</div>` +
    `</div>` +
    `<div class="spore-radio-footer">` +
    `<a class="btn-primary btn-xs spore-radio-listen-btn" href="${esc(sporeUri)}" target="_blank" rel="noopener noreferrer" title="Tune in via Spore Desktop Client">` +
    `&#x25B6; Tune In on Spore` +
    `</a>` +
    `<a class="btn-secondary btn-xs" href="${esc(SPORE_REPO)}" target="_blank" rel="noopener noreferrer" title="About Spore Client">` +
    `About Spore \u2197` +
    `</a>` +
    `</div>` +
    `</div>` +
    `</div>`
  );
}

/** Reads the rooms of the radio cards under `root` (each at most once per 30 s) and updates those cards in place. */
export async function fillSporeRadio(
  root: ParentNode,
  get: (instance: string) => Promise<Uint8Array | null>,
  clock: () => number = Date.now,
): Promise<void> {
  await Promise.all(
    Array.from(root.querySelectorAll(".spore-radio-card[data-dj-key]"), async (card) => {
      const id = card.getAttribute("data-dj-key")!;
      let room = rooms.get(id);
      if (!room || clock() - room.at >= 30_000) {
        const next = { at: clock(), station: room?.station ?? null, read: Promise.resolve() };
        next.read = Promise.resolve()
          .then(() => get(radioInstance(id)))
          .then(parseRadioState, () => null)
          .then((station) => void (next.station = station));
        rooms.set(id, (room = next));
      }
      await room.read;

      const { station } = room;
      const status = radioStatus(station, clock());
      const badge = card.querySelector("[data-status]");
      // rewritten only on a change, so the live pulse does not restart on every pass
      if (badge && badge.getAttribute("data-status") !== status) {
        [badge.className, badge.innerHTML] = BADGES[status];
        badge.setAttribute("data-status", status);
      }
      const set = (selector: string, text: string) => {
        const el = card.querySelector(selector);
        if (el && el.textContent !== text) el.textContent = text;
      };
      // without a station name the card keeps the one it was rendered with (the link's label)
      if (station?.station_name) set(".spore-radio-station-title", maskText(station.station_name));
      set(".spore-radio-meta b", djText(id, station));
      set(".spore-radio-np-text", nowText(station));
    }),
  );
}
