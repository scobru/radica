// One request to a model on OpenRouter, shared by The Gardener (main.js) and the Telegram bridge's moderation.
export const DEFAULT_MODEL = "openrouter/free";

export async function askRaw({ key, model, fetch = globalThis.fetch }, messages) {
  const r = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, temperature: 0, messages }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!r.ok) throw new Error(`OpenRouter HTTP ${r.status}`);
  return (await r.json()).choices?.[0]?.message?.content ?? "";
}
