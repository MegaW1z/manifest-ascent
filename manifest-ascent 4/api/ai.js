// AI judge + "about your answer" explanations, using your own Anthropic API key.
import { hasAI, limited, send } from "./_lib.js";

// Only the game's two prompt templates are accepted, so this can't be used as a general chatbot.
const ALLOWED = [
  'You are the expert answer judge for "Manifest Ascent"',
  "In at most 30 words, explain the historical significance of",
];

export default async function handler(req, res) {
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "method" });
  if (!hasAI()) return send(res, 503, { ok: false, error: "not_configured" });
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt : "";
  if (!prompt || prompt.length > 9000 || !ALLOWED.some((p) => prompt.startsWith(p)))
    return send(res, 400, { ok: false, error: "bad_prompt" });
  if (await limited(req, "ai", 40)) return send(res, 429, { ok: false, error: "rate_limited" });
  try {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "x-api-key": process.env.ANTHROPIC_API_KEY,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: process.env.AI_MODEL || "claude-haiku-5-5",
        max_tokens: 400,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    const j = await r.json();
    if (!r.ok) return send(res, 502, { ok: false, error: "upstream_" + r.status });
    const text = (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return send(res, 502, { ok: false, error: "no_json" });
    return send(res, 200, { ok: true, result: JSON.parse(m[0]) });
  } catch (e) {
    return send(res, 500, { ok: false, error: "failed" });
  }
}
