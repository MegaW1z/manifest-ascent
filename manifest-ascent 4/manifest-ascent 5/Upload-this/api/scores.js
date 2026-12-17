// Shared scores for real percentiles and the Daily class leaderboard (Upstash Redis).
import { hasDB, redis, limited, clean, send } from "./_lib.js";
const MODES = new Set(["daily", "classic", "endless"]);
// Unit 5 keeps the original key names; other units get their own ("ma:u8:daily:...").
const unitOf = (v) => { const n = Math.round(Number(v)); return n >= 1 && n <= 9 ? n : 5; };
const K = (u, rest) => (u === 5 ? `ma:${rest}` : `ma:u${u}:${rest}`);

export default async function handler(req, res) {
  if (!hasDB()) return send(res, 503, { ok: false, error: "not_configured" });
  try {
    if (req.method === "POST") {
      if (await limited(req, "scores", 20)) return send(res, 429, { ok: false, error: "rate_limited" });
      const b = req.body || {};
      const mode = String(b.mode), len = Math.round(Number(b.len)), score = Math.round(Number(b.score));
      const uid = String(b.uid || ""), date = String(b.date || ""), u = unitOf(b.u);
      if (!MODES.has(mode) || !/^[a-z0-9]{12,40}$/.test(uid) || !Number.isFinite(score) || score < 0) return send(res, 400, { ok: false, error: "bad_input" });
      if (mode !== "endless" && (!(len >= 1 && len <= 25) || score > len * 100)) return send(res, 400, { ok: false, error: "bad_score" });
      if (mode === "endless" && score > 1e6) return send(res, 400, { ok: false, error: "bad_score" });
      const row = JSON.stringify({ uid, score, nick: clean(b.nick, 16), cls: clean(b.cls, 8).toUpperCase(), t: Date.now() });
      // play counters for /stats (no personal data: unique players are counted by an anonymous id)
      const today = new Date().toISOString().slice(0, 10);
      try {
        await redis("INCR", "ma:count:total"); await redis("INCR", `ma:count:${mode}`); await redis("INCR", `ma:count:unit:${u}`);
        await redis("INCR", `ma:count:day:${today}`); await redis("EXPIRE", `ma:count:day:${today}`, 60 * 60 * 24 * 120);
        await redis("PFADD", "ma:players", uid); await redis("PFADD", `ma:players:${today}`, uid); await redis("EXPIRE", `ma:players:${today}`, 60 * 60 * 24 * 120);
      } catch {}
      if (mode === "daily") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { ok: false, error: "bad_date" });
        const key = K(u, `daily:${date}`);
        await redis("HSETNX", key, uid, row); // one Daily score per player per day
        await redis("EXPIRE", key, 60 * 60 * 24 * 45);
      } else {
        const key = K(u, `${mode}:${mode === "classic" ? len : "x"}`);
        await redis("LPUSH", key, row);
        await redis("LTRIM", key, 0, 1999);
      }
      return send(res, 200, { ok: true });
    }
    if (req.method === "GET") {
      const mode = String(req.query.mode), len = Math.round(Number(req.query.len)), date = String(req.query.date || ""), u = unitOf(req.query.u);
      if (!MODES.has(mode)) return send(res, 400, { ok: false, error: "bad_mode" });
      let raw = [];
      if (mode === "daily") {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return send(res, 400, { ok: false, error: "bad_date" });
        raw = (await redis("HVALS", K(u, `daily:${date}`))) || [];
      } else {
        raw = (await redis("LRANGE", K(u, `${mode}:${mode === "classic" ? len : "x"}`), 0, 1999)) || [];
      }
      const rows = raw.map((s) => { try { return JSON.parse(s); } catch { return null; } }).filter(Boolean);
      return send(res, 200, { ok: true, rows });
    }
    return send(res, 405, { ok: false, error: "method" });
  } catch (e) {
    return send(res, 500, { ok: false, error: "failed" });
  }
}
