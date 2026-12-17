// AI judge + "about your answer" explanations. Uses a free Google Gemini API key (GEMINI_API_KEY)
// if one is set, otherwise an Anthropic key (ANTHROPIC_API_KEY).
import { createHash } from "node:crypto";
import { hasAI, hasDB, redis, limited, send } from "./_lib.js";

// Only the game's two prompt templates are accepted, so this can't be used as a general chatbot.
const ALLOWED = [
  'You are the expert answer judge for "Manifest Ascent"',
  "In at most 30 words, explain the historical significance of",
];

export default async function handler(req, res) {
  if (req.method === "GET") return diag(res);
  if (req.method !== "POST") return send(res, 405, { ok: false, error: "method" });
  if (!hasAI()) return send(res, 503, { ok: false, error: "not_configured" });
  const prompt = typeof req.body?.prompt === "string" ? req.body.prompt : "";
  if (!prompt || prompt.length > 9000 || !ALLOWED.some((p) => prompt.startsWith(p)))
    return send(res, 400, { ok: false, error: "bad_prompt" });
  // shared cache: the same prompt (same question + same typed answer) is answered once for everyone, for 60 days
  const ck = "ma:ai:" + createHash("sha1").update(prompt.toLowerCase().replace(/\s+/g, " ")).digest("hex");
  if (hasDB()) { try { const hit = await redis("GET", ck); if (hit) return send(res, 200, { ok: true, result: JSON.parse(hit), cached: true }); } catch {} }
  if (await limited(req, "ai", 40)) return send(res, 429, { ok: false, error: "rate_limited" });
  try {
    const text = process.env.GEMINI_API_KEY ? await gemini(prompt) : await anthropic(prompt);
    if (text == null || typeof text === "object") return send(res, 502, { ok: false, error: "upstream", detail: text && text.err });
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return send(res, 502, { ok: false, error: "no_json" });
    const result = JSON.parse(m[0]);
    if (hasDB()) { try { await redis("SET", ck, JSON.stringify(result), "EX", 60 * 60 * 24 * 60); } catch {} }
    return send(res, 200, { ok: true, result });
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
let gModel = null, gThink = null; // remembered per server instance, and in Redis across cold starts
async function pickModel(key) {
  if (process.env.GEMINI_MODEL) return process.env.GEMINI_MODEL.replace(/^models\//, "");
  if (gModel) return gModel;
  if (hasDB()) { try { const m = await redis("GET", "ma:ai:model"); if (m) return (gModel = m); } catch {} }
  const r = await fetch(`${G}/models?pageSize=200`, { headers: { "x-goog-api-key": key } });
  const j = r.ok ? await r.json() : {};
  const ok = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes("generateContent") && /flash/i.test(m.name) && !/image|tts|audio|live|embed|vision/i.test(m.name));
  const score = (n) => (/lite/i.test(n) ? 0 : 1) + (/preview|exp/i.test(n) ? 2 : 0);
  ok.sort((a, b) => score(a.name) - score(b.name) || b.name.localeCompare(a.name));
  gModel = (ok[0]?.name || "models/gemini-flash-latest").replace(/^models\//, "");
  if (hasDB()) { try { await redis("SET", "ma:ai:model", gModel, "EX", 60 * 60 * 24); } catch {} }
  return gModel;
}
// Thinking makes answers slow; ask for the least thinking the model accepts (newer and older models spell it differently).
const THINK = [{ thinkingLevel: "minimal" }, { thinkingBudget: 0 }, null];
async function gemini(prompt) {
  const key = process.env.GEMINI_API_KEY;
  const model = await pickModel(key);
  if (gThink === null && hasDB()) { try { const t = await redis("GET", "ma:ai:think:" + model); if (t !== null) gThink = Number(t); } catch {} }
  for (let i = gThink ?? 0; i < THINK.length; i++) {
    const gc = { temperature: 0.1, maxOutputTokens: 400, responseMimeType: "application/json" };
    if (THINK[i]) gc.thinkingConfig = THINK[i];
    const r = await fetch(`${G}/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: prompt }] }], generationConfig: gc }),
    });
    if (!r.ok) {
      let m = ""; try { m = (await r.json()).error?.message || ""; } catch {}
      if (r.status === 400 && /think/i.test(m) && i < THINK.length - 1) continue; // this model doesn't take that setting: try the next one
      if (r.status === 404) { gModel = null; if (hasDB()) { try { await redis("DEL", "ma:ai:model"); } catch {} } }
      return { err: `gemini_${r.status} (${model}): ${m.slice(0, 160)}` };
    }
    if (gThink !== i) { gThink = i; if (hasDB()) { try { await redis("SET", "ma:ai:think:" + model, String(i), "EX", 60 * 60 * 24 * 7); } catch {} } }
    const j = await r.json();
    const t = (j.candidates?.[0]?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || "").join("");
    return t || { err: `gemini_empty (${model}): ${j.candidates?.[0]?.finishReason || j.promptFeedback?.blockReason || "no text"}` };
  }
  return { err: "gemini_no_config" };
}

// GET /api/ai: a one-line self-test (shows which model is used and whether the key works; never shows the key)
async function diag(res) {
  if (!process.env.GEMINI_API_KEY && !process.env.ANTHROPIC_API_KEY) return send(res, 200, { ok: false, provider: null });
  if (!process.env.GEMINI_API_KEY) return send(res, 200, { ok: true, provider: "anthropic" });
  try {
    const model = await pickModel(process.env.GEMINI_API_KEY);
    const t0 = Date.now();
    const t = await gemini('Reply JSON only: {"ok":true}');
    return send(res, 200, { ok: typeof t === "string", provider: "gemini", model, ms: Date.now() - t0, thinking: THINK[gThink ?? 0], reply: typeof t === "string" ? t.slice(0, 80) : t.err });
  } catch (e) { return send(res, 200, { ok: false, provider: "gemini", error: String(e && e.message || e).slice(0, 160) }); }
}
