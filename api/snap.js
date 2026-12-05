// Live "snapshots": FRED series, ForexFactory weekly calendar, GDELT tone + headlines.
// GET /api/snap?name=fred|calendar|gdelt  (falls back to the bundled seed file when the source is unreachable)
const { send, getText } = require("../lib/send");

const SERIES = [
  ["DFII10", "Real Yield 10Y (TIPS)", "%", "daily", 130], ["DGS10", "US10Y Nominal", "%", "daily", 130],
  ["DGS2", "US2Y", "%", "daily", 130], ["T10YIE", "10Y Breakeven Inflation", "%", "daily", 130],
  ["DTWEXBGS", "Broad USD Index (trade-weighted)", "index", "daily", 130], ["DCOILWTICO", "WTI Crude", "USD/bbl", "daily", 130],
  ["DCOILBRENTEU", "Brent Crude", "USD/bbl", "daily", 130], ["VIXCLS", "VIX Close", "index", "daily", 130],
  ["CPIAUCSL", "CPI All Items", "index", "monthly", 26], ["PCEPILFE", "Core PCE Price Index", "index", "monthly", 26],
  ["PPIACO", "PPI All Commodities", "index", "monthly", 26],
  // official first-print values used to fill in "actual" after a release
  ["ICSA", "Initial Jobless Claims", "persons", "weekly", 26], ["PAYEMS", "Nonfarm Payrolls (level)", "thousands", "monthly", 26],
  ["UNRATE", "Unemployment Rate", "%", "monthly", 26], ["PPIFIS", "PPI Final Demand", "index", "monthly", 26],
  ["RSAFS", "Retail Sales", "USD mn", "monthly", 26], ["DFF", "Effective Fed Funds Rate", "%", "daily", 60],
  ["A191RL1Q225SBEA", "Real GDP growth (annualized QoQ)", "%", "quarterly", 12]
];
const db = require("../lib/db");
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fred(req, diag) {
  const out = {};
  await Promise.all(SERIES.map(async ([id, label, unit, freq, keep]) => {
    const t0 = Date.now();
    try {
      const r = await getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`, 15000);
      if (!r.ok) { diag[id] = `HTTP ${r.status} in ${Date.now() - t0} ms`; return; }
      const obs = [];
      r.text.split("\n").slice(1).forEach(l => {
        const p = l.trim().split(",");
        if (p.length < 2 || p[1] === "" || p[1] === ".") return;
        const v = parseFloat(p[1]); if (isFinite(v)) obs.push([p[0], Math.round(v * 1e4) / 1e4]);
      });
      diag[id] = `ok ${obs.length} rows in ${Date.now() - t0} ms`;
      if (obs.length) out[id] = { label, unit, freq, obs: obs.slice(-keep) };
    } catch (e) { const c = e && e.cause; diag[id] = `${e && e.name || "error"}: ${String(e && e.message || e).slice(0, 60)} | cause ${c ? [c.code, c.errno, c.syscall, c.hostname, String(c.message || "").slice(0, 60)].filter(Boolean).join(" ") : "none"} after ${Date.now() - t0} ms`; }
  }));
  if (!out.DFII10) return null;
  return { source: "FRED (fredgraph.csv)", fetchedAt: Date.now(), series: out };
}

async function calendar() {
  const r = await getText("https://nfs.faireconomy.media/ff_calendar_thisweek.json");
  if (!r.ok) return null;
  let ff; try { ff = JSON.parse(r.text); } catch (e) { return null; }
  if (!Array.isArray(ff)) return null;
  const events = [];
  ff.forEach(e => {
    if (!(e.country === "USD" || (e.country === "All" && (e.impact === "High" || e.impact === "Medium")))) return;
    const t = new Date(e.date).getTime(); if (!isFinite(t)) return;
    events.push({ title: String(e.title || "").slice(0, 80), country: e.country, impact: e.impact || "", tMs: t, forecast: e.forecast || "", previous: e.previous || "" });
  });
  events.sort((a, b) => a.tMs - b.tMs);
  return { source: "ForexFactory JSON feed (ff_calendar_thisweek)", fetchedAt: Date.now(),
           weekFromMs: events.length ? events[0].tMs : null, weekToMs: events.length ? events[events.length - 1].tMs : null, events };
}

const GQ = '(war OR missile OR airstrike OR sanctions OR invasion OR ceasefire OR "strait of hormuz" OR "red sea")';
// GDELT is slow and allows one request per ~5 s. Budget: tone <= T1, gap, headlines <= T2 (+ one retry), all under the 60 s function limit.
const GAP = Number(process.env.SNAP_GAP_MS) || 5300;
const T1 = Number(process.env.SNAP_TIMEOUT_MS) || 18000, T2 = Math.round(T1 * 1.35);   // 18 + 5.3 + 24 s stays inside the 60 s limit
const LAST = { tone: null, toneAt: 0, heads: null, headsAt: 0 };            // last good parts kept in this function instance

async function textOf(url, ms, diag, label) {
  const t0 = Date.now();
  try {
    const r = await getText(url, ms);
    if (diag) diag[label] = `HTTP ${r.status}, ${r.text.length} bytes in ${Date.now() - t0} ms` + (r.ok ? "" : " | " + r.text.slice(0, 80).replace(/\s+/g, " "));
    return r.ok ? r.text : "";
  } catch (e) {
    const c = e && e.cause;
    if (diag) diag[label] = `${e && e.name || "error"}: ${String(e && e.message || e).slice(0, 60)}${c ? " | cause " + [c.code, c.message].filter(Boolean).join(" ").slice(0, 80) : ""} after ${Date.now() - t0} ms`;
    return "";
  }
}
function parseTone(text) {
  try { return JSON.parse(text).timeline[0].data.map(d => [String(d.date).slice(0, 8), Math.round(d.value * 1000) / 1000]); } catch (e) { return []; }
}
function parseHeads(text) {
  const seen = new Set(), heads = [];
  try {
    JSON.parse(text).articles.forEach(x => {
      const title = String(x.title || "").replace(/\s+/g, " ").trim();
      const key = title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
      const url = String(x.url || "");
      if (!title || seen.has(key) || url.indexOf("https://") !== 0) return;
      seen.add(key);
      heads.push({ title: title.slice(0, 160), domain: String(x.domain || "").slice(0, 60), url: url.slice(0, 300),
                   seen: x.seendate || "", country: String(x.sourcecountry || "").slice(0, 40) });
    });
  } catch (e) {}
  return heads.slice(0, 12);
}
async function seedGdelt(req) {                      // the bundled copy, used only when a live part is missing
  try {
    const proto = req.headers["x-forwarded-proto"] || "https";
    const r = await getText(`${proto}://${req.headers.host}/data/gdelt.json`, 4000);
    return r.ok ? JSON.parse(r.text) : null;
  } catch (e) { return null; }
}
async function dbLast() { const r = await db.kvGet("gdelt/last"); return r && r.value && r.value.heads && r.value.heads.length ? r.value : null; }
async function gdelt(req, diag) {
  diag = diag || {};
  const t0 = Date.now();
  const base = "https://api.gdeltproject.org/api/v2/doc/doc?query=" + encodeURIComponent(GQ) + "&format=json";
  const artUrl = base + "&mode=artlist&maxrecords=40&sort=datedesc&timespan=2d";
  let seed = null;
  let tone = parseTone(await textOf(base + "&mode=timelinetone&timespan=3d", T1, diag, "tone"));
  let toneAt = Date.now(), headsAt = Date.now();      // when each part was really fetched, so a fallback never looks fresh
  if (tone.length) { LAST.tone = tone; LAST.toneAt = toneAt; } else { tone = LAST.tone || []; toneAt = LAST.toneAt; }
  // last good copy kept in the database, so a rate-limited call (or a cold instance) still shows real, dated data
  let saved = null;
  if (!tone.length && !LAST.tone) { const r = await db.kvGet("gdelt/last"); saved = r && r.value; if (saved && saved.tone && saved.tone.length) { tone = saved.tone; toneAt = saved.toneAt || r.ts; } }
  await sleep(GAP);
  let heads = parseHeads(await textOf(artUrl, T2, diag, "headlines"));
  if (!heads.length && Date.now() - t0 < 25000) { await sleep(GAP); heads = parseHeads(await textOf(artUrl, T2, diag, "headlines retry")); }
  let stale = false;
  if (heads.length) { LAST.heads = heads; LAST.headsAt = headsAt; }
  else {
    stale = true;                                    // older headlines beat an empty card; each one still shows its own time
    if (LAST.heads) { heads = LAST.heads; headsAt = LAST.headsAt; }
    else if (saved && saved.heads && saved.heads.length || (saved = await dbLast())) { heads = saved.heads || []; headsAt = saved.headsAt || 0; }
    else { seed = await seedGdelt(req); heads = (seed && seed.headlines) || []; headsAt = (seed && seed.fetchedAt) || 0; }
  }
  if (!tone.length) { seed = seed || await seedGdelt(req); tone = (seed && seed.tone) || []; toneAt = (seed && seed.fetchedAt) || 0; }
  if (!tone.length && !heads.length) return null;
  if (!stale && tone.length && heads.length && db.enabled()) await db.kvSet("gdelt/last", { tone, toneAt, heads, headsAt }, false);
  const parts = [];                                  // the document is only as fresh as its oldest part
  if (tone.length) parts.push(toneAt);
  if (heads.length) parts.push(headsAt);
  return { source: "GDELT DOC 2.0", fetchedAt: Math.min.apply(null, parts) || Date.now(), query: GQ, tone, headlines: heads, headStale: stale, volumeAvailable: false,
           note: "ไม่ได้ดึงกราฟปริมาณข่าว (จำกัดอัตราของ GDELT) แสดงเฉพาะโทนข่าวและพาดหัว", __ttl: stale ? 120 : 1800 };
}

const JOBS = { fred: [fred, 3600], calendar: [calendar, 900], gdelt: [gdelt, 1800] };

module.exports = async (req, res) => {
  const name = String(req.query.name || "");
  const job = JOBS[name];
  if (!job) return send(res, 400, { error: "unknown snapshot" });
  try {
    const diag = {};
    const doc = await job[0](req, diag);
    if (req.query.debug) return send(res, 200, { name, ok: !!doc, diag });
    if (doc) { const ttl = doc.__ttl || job[1]; delete doc.__ttl; return send(res, 200, doc, ttl); }
  } catch (e) {}
  res.statusCode = 307;                              // source unreachable: serve the bundled seed (its own fetchedAt shows it is old)
  res.setHeader("Location", `/data/${name}.json`);
  res.setHeader("Cache-Control", "no-store");
  res.end();
};
