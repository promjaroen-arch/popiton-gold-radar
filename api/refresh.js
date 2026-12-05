// GET /api/refresh  — called on a schedule (GitHub Actions, every 30 min), not by visitors.
// Back-fills the gold price around each past release in the shared history: one Twelve Data 5-minute series
// covers ~41 hours, so a run every few hours is enough even when nobody had the page open at announcement time.
// Safe to hit by anyone: a run is skipped if the last one was < 10 minutes ago, and it only fills empty fields.
const { send, getText } = require("../lib/send");
const { withKeys } = require("../lib/keys");
const db = require("../lib/db");

const MIN_GAP = 10 * 60 * 1000, POST_MS = 15 * 60 * 1000, SETTLE_MS = 20 * 60 * 1000;

function parseBars(text) {                       // "datetime;open;high;low;close" rows, newest first
  const out = [];
  String(text || "").split("\n").slice(1).forEach(l => {
    const c = l.split(";"); if (c.length < 5) return;
    const t = Date.parse(String(c[0]).replace(" ", "T") + "Z"), close = parseFloat(c[4]);
    if (isFinite(t) && isFinite(close)) out.push({ t, close });
  });
  return out.sort((a, b) => a.t - b.t);
}
// price at time `ms`: the close of the 5-minute bar that ends at (or right before) ms; null if the series does not cover it
function priceAt(bars, ms) {
  if (!bars.length) return null;
  const first = bars[0].t, last = bars[bars.length - 1].t + 5 * 60000;
  if (ms - 5 * 60000 < first || ms > last + 60000) return null;
  let best = null;
  for (const b of bars) { if (b.t + 5 * 60000 <= ms + 1000) best = b; else break; }
  return best && ms - (best.t + 5 * 60000) <= 10 * 60000 ? best.close : null;
}
function fillFor(h, bars, now) {                 // -> patch with only the fields that were empty and can now be filled
  const when = Number(h.whenMs); const patch = {};
  if (!when || now < when + SETTLE_MS) return patch;
  if (h.preGold == null) { const p = priceAt(bars, when); if (p != null) { patch.preGold = p; patch.preGoldAt = when; } }
  if (h.postGold == null) { const p = priceAt(bars, when + POST_MS); if (p != null) { patch.postGold = p; patch.postGoldAt = when + POST_MS; } }
  if (Object.keys(patch).length) patch.goldBackfilled = true;
  return patch;
}

module.exports = async (req, res) => {
  if (!db.enabled()) return send(res, 503, { error: "storage not configured" });
  try {
    await db.ensure();
    const now = Date.now();
    const last = await db.kvGet("meta/refresh");
    if (last && last.value && now - Number(last.value.at) < MIN_GAP) return send(res, 200, { skipped: "ran recently", last: last.value }, 0);
    const rows = (await db.kvList("history/")) || [];
    const todo = rows.filter(r => { const h = r.value || {}; return h.whenMs && now > h.whenMs + SETTLE_MS && now - h.whenMs < 40 * 3600000 && (h.preGold == null || h.postGold == null); });
    const report = { at: now, checked: rows.length, needing: todo.length, filled: 0, note: "" };
    if (todo.length) {
      const out = await withKeys("TWELVEDATA", async key => {
        const q = new URLSearchParams({ symbol: "XAU/USD", interval: "5min", outputsize: "500", timezone: "UTC", apikey: key });
        const r = await getText("https://api.twelvedata.com/time_series?" + q);
        let j = null; try { j = JSON.parse(r.text); } catch (e) {}
        if (!j || j.status === "error" || !Array.isArray(j.values)) return { status: 200, body: { payload: "Error: " + String((j && j.message) || "HTTP " + r.status).replace(key, "***") } };
        return { status: 200, body: { payload: "datetime;open;high;low;close\n" + j.values.map(v => [v.datetime, v.open, v.high, v.low, v.close].join(";")).join("\n") } };
      });
      const text = out && out.body && out.body.payload;
      if (typeof text !== "string" || /^Error:/.test(text)) report.note = "series unavailable: " + String(text || (out && out.body && out.body.error && out.body.error.message) || "").slice(0, 120);
      else {
        const bars = parseBars(text);
        for (const r of todo) {
          const patch = fillFor(r.value, bars, now);
          if (Object.keys(patch).length && await db.kvSet(r.key, patch, true)) report.filled++;
        }
      }
    }
    await db.kvSet("meta/refresh", report, false);
    return send(res, 200, report, 0);
  } catch (e) { return send(res, 500, { error: "failed" }); }
};
module.exports.priceAt = priceAt; module.exports.parseBars = parseBars; module.exports.fillFor = fillFor;
