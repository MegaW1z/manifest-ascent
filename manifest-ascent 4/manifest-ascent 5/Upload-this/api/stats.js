// Public play counts for the /stats page (totals only, nothing personal).
import { hasDB, redis, send } from "./_lib.js";
export default async function handler(req, res) {
  if (!hasDB()) return send(res, 503, { ok: false, error: "not_configured" });
  try {
    const n = async (k) => Number((await redis("GET", k)) || 0);
    const days = [];
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10);
      days.push({ date: d, climbs: await n(`ma:count:day:${d}`), players: Number(await redis("PFCOUNT", `ma:players:${d}`)) });
    }
    return send(res, 200, {
      ok: true,
      climbs: await n("ma:count:total"),
      players: Number(await redis("PFCOUNT", "ma:players")),
      byMode: { daily: await n("ma:count:daily"), classic: await n("ma:count:classic"), endless: await n("ma:count:endless") },
      byUnit: Object.fromEntries(await Promise.all([1,2,3,4,5,6,7,8,9].map(async (u) => [u, await n(`ma:count:unit:${u}`)]))),
      days,
    });
  } catch (e) { return send(res, 500, { ok: false, error: "failed" }); }
}
