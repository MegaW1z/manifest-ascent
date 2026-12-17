import { hasAI, hasDB, send } from "./_lib.js";
export default function handler(req, res) {
  send(res, 200, { ok: true, ai: hasAI(), db: hasDB() });
}
