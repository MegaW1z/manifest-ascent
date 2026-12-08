// Shared helpers for Manifest Ascent's Vercel functions. Files starting with "_" are not routes.
const URL_ = process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN = process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const hasDB = () => !!(URL_ && TOKEN);
export const hasAI = () => !!(process.env.GEMINI_API_KEY || process.env.ANTHROPIC_API_KEY);

// One Redis command over Upstash's REST API, e.g. redis("LPUSH", "key", "value")
export async function redis(...cmd) {
  const r = await fetch(URL_, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify(cmd.map(String)),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

// Simple fixed-window rate limit per IP (skipped when no database is configured)
export async function limited(req, bucket, max) {
  if (!hasDB()) return false;
  const ip = String(req.headers["x-forwarded-for"] || "anon").split(",")[0].trim().slice(0, 64);
  const key = `ma:rl:${bucket}:${ip}:${Math.floor(Date.now() / 60000)}`;
  try {
    const n = await redis("INCR", key);
    if (n === 1) await redis("EXPIRE", key, 120);
    return n > max;
  } catch { return false; }
}

export const clean = (v, n) => String(v ?? "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
export const send = (res, code, obj) => { res.setHeader("Cache-Control", "no-store"); res.status(code).json(obj); };
