// AI judge + "about your answer" explanations. Uses a free Google Gemini API key (GEMINI_API_KEY)
// if one is set, otherwise an Anthropic key (ANTHROPIC_API_KEY).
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
    const text = process.env.GEMINI_API_KEY ? await gemini(prompt) : await anthropic(prompt);
    if (text == null) return send(res, 502, { ok: false, error: "upstream" });
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return send(res, 502, { ok: false, error: "no_json" });
    return send(res, 200, { ok: true, result: JSON.parse(m[0]) });
  } catch (e) {
    return send(res, 500, { ok: false, error: "failed" });
  }
}

async function anthropic(prompt) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": process.env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.AI_MODEL || "claude-haiku-5-5", max_tokens: 400, messages: [{ role: "user", content: prompt }] }),
  });
  if (!r.ok) return null;
  const j = await r.json();
  return (j.content || []).filter((c) => c.type === "text").map((c) => c.text).join("");
}

// Gemini: pick a fast "Flash" text model from the account's model list (or GEMINI_MODEL), so a renamed model never breaks the judge.
const G = "https://generativelanguage.googleapis.com/v1beta";
let gModel = null;
async function pickModel(key) {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL.replace(/^models\//, "");
  if (gModel) return gModel;
  const r = await fetch(`${G}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  const j = r.ok ? await r.json() : {};
  const ok = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /flash/i.test(m.name) && !/image|tts|audio|live|embed|vision/i.test(m.name));
  const score = (n) => (/lite/i.test(n) ? 0 : 1) + (/preview|exp/i.test(n) ? 2 : 0);
  ok.sort((a, b) => score(a.name) - score(b.name) || b.name.localeCompare(a.name));
  gModel = (ok[0]?.name || "models/gemini-flash-latest").replace(/^models\//, "");
  return gModel;
}
async function gemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  const model = await pickModel(key);
  const r = await fetch(`${G}/models/${encodeURIComponent(model)}:generateContent`, {
    method: "POST",
    headers: { "x-goog-api-key": key, "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: { temperature: 0.1, maxOutputTokens: 800, responseMimeType: "application/json" } }),
  });
  if (!r.ok) { if (r.status === 404) gModel = null; return null; }
  const j = await r.json();
  return (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
}
