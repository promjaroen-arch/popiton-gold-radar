// GET /api/refresh  — called on a schedule (GitHub Actions, every 30 min), not by visitors.
// Back-fills the gold price around each past release in the shared history: one Twelve Data 5-minute series
// covers ~41 hours, so a run every few hours is enough even when nobody had the page open at announcement time.
// Safe to hit by anyone: a run is skipped if the last one was < 10 minutes ago, and it only fills empty fields.
const { send, getText } = require("../lib/send");
const { withKeys } = require("../lib/keys");
const db = require("../lib/db");
const tool = require("./tool");
const quota = require("../lib/quota");
const { keysFor } = require("../lib/keys");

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

// ---- checker: how healthy is the stored feed? ----
const WANTED_MS = 36 * 3600000;                       // stop refreshing what nobody asked for in 36 h (history queries carry a date range, so each day makes a new record)
function review(rows, now) {
  const items = rows.map(r => { const v = r.value || {}, life = (Number(v.ttl) || 3600) * 1000, age = now - Number(v.at || 0);
    return { id: r.key, name: (v.srv || "?") + " " + (v.tool || "") + " " + JSON.stringify(v.input || {}).slice(0, 60), age, life, ratio: age / life, fails: Number(v.fails) || 0, err: v.lastErr || "", wanted: now - Number(v.seenAt || v.at || 0) < WANTED_MS, v }; });
  return items;
}
function summary(items) {
  const s = { total: items.length, fresh: 0, aging: 0, stale: 0, failing: 0, oldestMin: 0 };
  items.forEach(i => { if (i.ratio < 1) s.fresh++; else if (i.ratio < 1.5) s.aging++; else s.stale++; if (i.fails) s.failing++; s.oldestMin = Math.max(s.oldestMin, Math.round(i.age / 60000)); });
  return s;
}
// ---- filler: re-fetch what is due, most overdue first, within a small per-run budget (protects the daily quota) ----
// when a provider's day is mostly spent only the essentials are refreshed (gold, dollar, yields, VIX); at 95% nothing is
// quotes do not move while the market is shut: once a value fetched after the close is stored, leave it alone until reopening
function closedSince(now) { let t = now; for (let k = 0; k < 400 && tool.marketClosed(t); k++) t -= 600000; return t + 600000; }
const isQuote = v => v.tool === "get_quote" || /quote$/.test(String((v.input || {}).endpoint || ""));
const ESSENTIAL = i => /XAU\/USD|UUP|treasury-rates|\^VIX|"GCUSD"/.test(i.name);
const provOf = i => i.v.srv === "FMP" ? "FMP" : "TWELVEDATA";
async function fillFeed(allItems, now, budget) {
  const use = {};
  for (const p of ["FMP", "TWELVEDATA"]) use[p] = await quota.usage(p, keysFor(p).length, now);
  const skipped = [], closed = tool.marketClosed(now), since = closed ? closedSince(now) : 0;
  const items = allItems.filter(i => {
    if (closed && isQuote(i.v) && Number(i.v.at) >= since) return false;     // already has its post-close value
 const u = use[provOf(i)]; const ok = u.pct < 0.8 || (u.pct < 0.95 && ESSENTIAL(i)); if (!ok) skipped.push(i.name.slice(0, 30)); return ok; });
  const due = items.filter(i => i.wanted && i.ratio >= 0.85 && !(i.fails >= 3 && now - Number(i.v.at) < 30 * 60000 && i.ratio < 3))
    .sort((a, b) => b.ratio - a.ratio).slice(0, budget);
  const out = { tried: due.length, ok: 0, failed: [], quota: { FMP: Math.round(use.FMP.pct * 100) + "%", TD: Math.round(use.TWELVEDATA.pct * 100) + "%" }, heldBack: skipped.length };
  for (let k = 0; k < due.length; k += 4) await Promise.all(due.slice(k, k + 4).map(async i => {
    const v = i.v, o = await tool.live(v.srv, v.tool, v.input);
    if (tool.okOut(o)) { out.ok++; await db.kvSet(i.id, { payload: o.body.payload, at: Date.now(), ttl: o.ttl || v.ttl || 3600, fails: 0, lastErr: "" }, true); }
    else { const m = String(o.body && (o.body.error && o.body.error.message || o.body.payload) || "").slice(0, 120); out.failed.push(i.name.slice(0, 40) + ": " + m); await db.kvSet(i.id, { fails: i.fails + 1, lastErr: m }, true); }
  }));
  return out;
}

module.exports = async (req, res) => {
  if (!db.enabled()) return send(res, 503, { error: "storage not configured" });
  try {
    await db.ensure();
    const now = Date.now();
    if (req.query && req.query.status) {                 // read-only health report, no provider calls
      const items = review((await db.kvList("tool/")) || [], now), meta = await db.kvGet("meta/refresh");
      const q = {}; for (const p of ["FMP", "TWELVEDATA"]) q[p] = await quota.usage(p, keysFor(p).length, now);
      return send(res, 200, { feed: summary(items), quota: q, last: meta && meta.value, items: items.map(i => ({ n: i.name, ageMin: Math.round(i.age / 60000), lifeMin: Math.round(i.life / 60000), fails: i.fails, err: i.err })) }, 0);
    }
    const need = process.env.REFRESH_TOKEN;                // when set, only the scheduler (which knows it) may trigger a run
    if (need && req.headers["x-refresh-token"] !== need) return send(res, 401, { error: "unauthorized" }, 0);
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
    const items = review((await db.kvList("tool/")) || [], now);
    report.feed = summary(items);
    report.fill = await fillFeed(items, now, 12);
    await db.kvSet("meta/refresh", report, false);
    return send(res, 200, report, 0);
  } catch (e) { return send(res, 500, { error: "failed" }); }
};
module.exports.priceAt = priceAt; module.exports.parseBars = parseBars; module.exports.fillFor = fillFor;
