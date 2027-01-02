import { test, expect } from "./offline.ts";

// Tube leaves vertical videos to Moments (TASK-173). No node: posts come in as a peer's events, posters from the media cache.

test("a vertical video leaves Tube and stays in Moments Reels; a wide one stays in Tube", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(async () => {
    const { freenet } = await import("/src/freenet.ts");
    const { keepChatMediaUrl } = await import("/src/chatMedia.ts");
    const { solvePoW, postIdWithPow, POST_POW_BITS } = await import("/src/pow.ts");
    const key = "b".repeat(64);
    const now = Date.now(); // once: a slow proof of work must not make the second post the newer one
    let n = 0;
    for (const [caption, w, h] of [["tall clip", 288, 512], ["wide clip", 910, 512]] as const) {
      n++;
      const c = document.createElement("canvas");
      Object.assign(c, { width: w, height: h });
      c.getContext("2d")!.fillRect(0, 0, w, h);
      const jpeg = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/jpeg"));
      const poster = String(n).repeat(64);
      keepChatMediaUrl(poster, key, new Uint8Array(await jpeg.arrayBuffer()), "img", "image/jpeg");
      const author = "e".repeat(64), ts = now - n * 1000;
      const id = postIdWithPow(ts, await solvePoW(author, ts, POST_POW_BITS));
      (freenet as unknown as { handlePeerEvent(d: unknown): void }).handlePeerEvent({ type: "post", post: { id, author, category: "moment", caption, media_uri: `radica-video:${"ac"[n - 1].repeat(64)}:${key}:${poster}`, timestamp: ts, sig: "", is_nsfw: false, likes: {}, comments: {} } });
    }
  });
  const open = (id: string) => page.locator(id).evaluate((b: HTMLElement) => b.click());
  await open("#open-tube-btn");
  await expect(page.locator("#tube-grid .tube-title")).toHaveText(["wide clip"]);
  await expect(page.locator("#tube-count-pill")).toHaveText("1 video");
  await open("#open-media-btn");
  await page.locator('.moments-filter-btn[data-mfilter="reels"]').click();
  await expect(page.locator(".reels-counter")).toHaveText("1 / 2");
  await expect(page.locator(".reels-caption")).toHaveText("tall clip");
});
