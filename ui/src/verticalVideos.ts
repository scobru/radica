// Which post videos are vertical (TASK-173): Tube leaves them to Moments. A post does not say its video's shape, but its
// poster has it, so a video is known to be vertical once its poster has loaded anywhere in the app.
const KEY = "radica_vertical_videos";
const MAX = 1000; // about 210 KB; the oldest go first and are measured again when their poster loads

export interface VerticalVideos {
  uris: ReadonlySet<string>;
  /** Record a loaded poster; true when it shows a vertical video not known before. */
  measured(uri: string, width: number, height: number): boolean;
}

export function createVerticalVideos(store: { getItem(k: string): string | null; setItem(k: string, v: string): void }): VerticalVideos {
  const uris = new Set<string>();
  try {
    const saved: unknown = JSON.parse(store.getItem(KEY) || "[]");
    if (Array.isArray(saved)) for (const u of saved) if (typeof u === "string") uris.add(u);
  } catch {} // damaged: measured again
  return {
    uris,
    measured(uri, width, height) {
      if (height <= width || uris.has(uri)) return false; // a square video stays in Tube
      uris.add(uri);
      if (uris.size > MAX) uris.delete(uris.values().next().value!);
      try {
        store.setItem(KEY, JSON.stringify([...uris]));
      } catch {} // storage full: known until the page closes
      return true;
    },
  };
}
