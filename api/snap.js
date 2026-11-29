// Live "snapshots": FRED series, ForexFactory weekly calendar, GDELT tone + headlines.
// GET /api/snap?name=fred|calendar|gdelt  (falls back to the bundled seed file when the source is unreachable)
const { send, getText } = require("../lib/send");

const SERIES = [
  ["DFII10", "Real Yield 10Y (TIPS)", "%", "daily", 130], ["DGS10", "US10Y Nominal", "%", "daily", 130],
  ["DGS2", "US2Y", "%", "daily", 130], ["T10YIE", "10Y Breakeven Inflation", "%", "daily", 130],
  ["DTWEXBGS", "Broad USD Index (trade-weighted)", "index", "daily", 130], ["DCOILWTICO", "WTI Crude", "USD/bbl", "daily", 130],
  ["DCOILBRENTEU", "Brent Crude", "USD/bbl", "daily", 130], ["VIXCLS", "VIX Close", "index", "daily", 130],
  ["CPIAUCSL", "CPI All Items", "index", "monthly", 26], ["PCEPILFE", "Core PCE Price Index", "index", "monthly", 26],
  ["PPIACO", "PPI All Commodities", "index", "monthly", 26]
];
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function fred() {
  const out = {};
  await Promise.all(SERIES.map(async ([id, label, unit, freq, keep]) => {
    try {
      const r = await getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`);
      if (!r.ok) return;
      const obs = [];
      r.text.split("\n").slice(1).forEach(l => {
        const p = l.trim().split(",");
        if (p.length < 2 || p[1] === "" || p[1] === ".") return;
        const v = parseFloat(p[1]); if (isFinite(v)) obs.push([p[0], Math.round(v * 1e4) / 1e4]);
      });
      if (obs.length) out[id] = { label, unit, freq, obs: obs.slice(-keep) };
    } catch (e) {}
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
async function gdelt() {
  const base = "https://api.gdeltproject.org/api/v2/doc/doc?query=" + encodeURIComponent(GQ) + "&format=json";
  const t = await getText(base + "&mode=timelinetone&timespan=3d", 15000);
  let tone = [];
  try { tone = JSON.parse(t.text).timeline[0].data.map(d => [String(d.date).slice(0, 8), Math.round(d.value * 1000) / 1000]); } catch (e) {}
  await sleep(5500);                                   // GDELT allows one request per 5 seconds
  const a = await getText(base + "&mode=artlist&maxrecords=40&sort=datedesc&timespan=2d", 15000);
  const seen = new Set(), heads = [];
  try {
    JSON.parse(a.text).articles.forEach(x => {
      const title = String(x.title || "").replace(/\s+/g, " ").trim();
      const key = title.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 60);
      const url = String(x.url || "");
      if (!title || seen.has(key) || url.indexOf("https://") !== 0) return;
      seen.add(key);
      heads.push({ title: title.slice(0, 160), domain: String(x.domain || "").slice(0, 60), url: url.slice(0, 300),
                   seen: x.seendate || "", country: String(x.sourcecountry || "").slice(0, 40) });
    });
  } catch (e) {}
  if (!tone.length && !heads.length) return null;
  return { source: "GDELT DOC 2.0", fetchedAt: Date.now(), query: GQ, tone, headlines: heads.slice(0, 12), volumeAvailable: false,
           note: "ไม่ได้ดึงกราฟปริมาณข่าว (จำกัดอัตราของ GDELT) แสดงเฉพาะโทนข่าวและพาดหัว" };
}

const JOBS = { fred: [fred, 3600], calendar: [calendar, 900], gdelt: [gdelt, 1800] };

module.exports = async (req, res) => {
  const name = String(req.query.name || "");
  const job = JOBS[name];
  if (!job) return send(res, 400, { error: "unknown snapshot" });
  try {
    const doc = await job[0]();
    if (doc) return send(res, 200, doc, job[1]);
  } catch (e) {}
  res.statusCode = 307;                              // source unreachable: serve the bundled seed (its own fetchedAt shows it is old)
  res.setHeader("Location", `/data/${name}.json`);
  res.setHeader("Cache-Control", "no-store");
  res.end();
};
