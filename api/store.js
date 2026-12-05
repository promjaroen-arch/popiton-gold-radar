// GET  /api/store?c=history|events|settings   -> { docs: { id: { data, ts } } }
// POST /api/store  { path:"history/<id>", data:{...}, merge:true|false }
// Shared copy of the small documents the page keeps (release history, saved consensus, geo settings),
// so they survive a cleared browser and show on every device. Plain JSON only, size-capped, fixed collections.
const { send } = require("../lib/send");
const db = require("../lib/db");
const COLS = ["history", "events", "settings"];
const ID = /^[A-Za-z0-9._-]{1,64}$/;
let ready = false;

module.exports = async (req, res) => {
  if (!db.enabled()) return send(res, 503, { error: "storage not configured" });
  if (!ready) { const r = await db.ensure(); if (r === null) return send(res, 503, { error: "storage unavailable" }); ready = true; }
  try {
    if (req.method === "GET") {
      const c = String(req.query.c || "");
      if (COLS.indexOf(c) < 0) return send(res, 400, { error: "unknown collection" });
      const rows = await db.kvList(c + "/");
      if (!rows) return send(res, 503, { error: "storage unavailable" });
      const docs = {};
      rows.forEach(r => { docs[r.key.slice(c.length + 1)] = { data: r.value, ts: r.ts }; });
      return send(res, 200, { docs }, 0);
    }
    if (req.method === "POST") {
      let b = req.body;
      if (typeof b === "string") { try { b = JSON.parse(b); } catch (e) { b = null; } }
      const p = b && typeof b.path === "string" ? b.path.split("/") : [];
      if (p.length !== 2 || COLS.indexOf(p[0]) < 0 || !ID.test(p[1])) return send(res, 400, { error: "bad path" });
      const d = b.data;
      if (!d || typeof d !== "object" || Array.isArray(d)) return send(res, 400, { error: "bad data" });
      if (JSON.stringify(d).length > 20000) return send(res, 413, { error: "too large" });
      const ok = await db.kvSet(p[0] + "/" + p[1], d, !!b.merge);
      return send(res, ok ? 200 : 503, { ok });
    }
    return send(res, 405, { error: "method not allowed" });
  } catch (e) { return send(res, 500, { error: "failed" }); }
};
