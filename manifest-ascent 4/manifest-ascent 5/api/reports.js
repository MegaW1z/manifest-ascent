// "Report an unfair answer": anyone can submit; only someone with ADMIN_KEY can read the list.
import { hasDB, redis, limited, clean, send } from "./_lib.js";

export default async function handler(req, res) {
  if (!hasDB()) return send(res, 503, { ok: false, error: "not_configured" });
  try {
    if (req.method === "POST") {
      if (await limited(req, "reports", 15)) return send(res, 429, { ok: false, error: "rate_limited" });
      const b = req.body || {};
      const row = JSON.stringify({
        q: Math.round(Number(b.q)) || 0, prompt: clean(b.prompt, 140), typed: clean(b.typed, 80),
        kind: clean(b.kind, 30), date: clean(b.date, 10), nick: clean(b.nick, 16), cls: clean(b.cls, 8).toUpperCase(),
      });
      await redis("LPUSH", "ma:reports", row);
      await redis("LTRIM", "ma:reports", 0, 999);
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET") {
      const key = process.env.ADMIN_KEY;
      if (!key || req.headers["x-admin-key"] !== key) return send(res, 401, { ok: false, error: "unauthorized" });
      const raw = (await redis("LRANGE", "ma:reports", 0, 999)) || [];
      return send(res, 200, { ok: true, rows: raw.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean) });
    }
    return send(res, 405, { ok: false, error: "method" });
  } catch (e) {
    return send(res, 500, { ok: false, error: "failed" });
  }
}
