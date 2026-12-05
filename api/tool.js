// Server-side data proxy for the dashboard. API keys stay in environment variables.
// GET /api/tool?srv=FMP|Twelve%20Data&tool=...&input={json}
const { send, getText } = require("../lib/send");
const { withKeys, isQuota } = require("../lib/keys");

// connector endpoint name -> [FMP stable path, CDN cache seconds]
const FMP_ENDPOINTS = {
  "index-quote": ["quote", 2700], "commodities-quote": ["quote", 2700],
  "treasury-rates": ["treasury-rates", 43200], "economics-indicators": ["economic-indicators", 43200],
  "commodities-historical-price-eod-light": ["historical-price-eod/light", 43200],
  "index-historical-price-eod-light": ["historical-price-eod/light", 43200]
};
const TD_INTERVALS = new Set(["1min", "5min", "15min", "30min", "1h", "4h", "1day"]);
const SYMBOL = /^[A-Za-z0-9\/.^\-]{1,24}$/;
const NAME = /^[A-Za-z0-9]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

// last good answer per request, kept in this function instance: served (marked stale) if the provider says the quota is spent
const MEM = new Map(), MEM_ERR = new Map();
function marketClosed(now = Date.now()) {          // gold/FX: closed from Fri 22:00 UTC to Sun 23:00 UTC
  const d = new Date(now), day = d.getUTCDay(), h = d.getUTCHours();
  return (day === 6) || (day === 5 && h >= 22) || (day === 0 && h < 23);
}
function semi(rows, cols) {
  return [cols.join(";")].concat(rows.map(r => cols.map(c => (r[c] === undefined || r[c] === null ? "" : String(r[c]))).join(";"))).join("\n");
}

async function fmp(input, key) {
  const ep = String(input.endpoint || "");
  if (!(ep in FMP_ENDPOINTS)) return { status: 400, body: { error: { code: "bad_request", message: "endpoint not allowed" } } };
  const q = new URLSearchParams();
  if (input.symbol) { if (!SYMBOL.test(input.symbol)) return { status: 400, body: { error: { code: "bad_request", message: "bad symbol" } } }; q.set("symbol", input.symbol); }
  if (input.name)   { if (!NAME.test(input.name)) return { status: 400, body: { error: { code: "bad_request", message: "bad name" } } }; q.set("name", input.name); }
  if (input.from_date) { if (!DAY.test(input.from_date)) return { status: 400, body: { error: { code: "bad_request", message: "bad date" } } }; q.set("from", input.from_date); }
  if (input.to_date)   { if (!DAY.test(input.to_date)) return { status: 400, body: { error: { code: "bad_request", message: "bad date" } } }; q.set("to", input.to_date); }
  q.set("apikey", key);
  const r = await getText(`https://financialmodelingprep.com/stable/${FMP_ENDPOINTS[ep][0]}?${q}`);
  let j = null; try { j = JSON.parse(r.text); } catch (e) {}
  if (!r.ok || j === null || (j && !Array.isArray(j) && (j["Error Message"] || j.message))) {
    const msg = "HTTP " + r.status + " · " + ((j && (j["Error Message"] || j.message)) || r.text.slice(0, 160) || "(empty body)");
    return { status: 502, body: { error: { code: "tool_error", message: String(msg).replace(key, "***") } } };
  }
  // Brent is the one quote we want fresh: 10 minutes while the oil market is open, an hour while it is closed
  const ttl = (ep === "commodities-quote" && input.symbol === "BZUSD") ? (marketClosed() ? 3600 : 600) : FMP_ENDPOINTS[ep][1];
  return { status: 200, ttl, body: { payload: j } };
}

async function td(tool, input, key) {
  const symbol = String(input.symbol || "");
  if (!SYMBOL.test(symbol)) return { status: 400, body: { error: { code: "bad_request", message: "bad symbol" } } };
  const q = new URLSearchParams({ symbol, apikey: key });
  let path, ttl;
  if (tool === "get_quote") { path = "quote"; ttl = marketClosed() ? 3600 : (symbol === "XAU/USD" ? 180 : 900); }
  else if (tool === "get_time_series") {
    path = "time_series"; ttl = 21600;
    const iv = String(input.interval || "1day");
    if (!TD_INTERVALS.has(iv)) return { status: 400, body: { error: { code: "bad_request", message: "bad interval" } } };
    q.set("interval", iv);
    q.set("outputsize", String(Math.max(1, Math.min(500, parseInt(input.outputsize, 10) || 150))));
  } else return { status: 400, body: { error: { code: "bad_request", message: "tool not allowed" } } };
  const r = await getText(`https://api.twelvedata.com/${path}?${q}`);
  let j = null; try { j = JSON.parse(r.text); } catch (e) {}
  if (!j) return { status: 502, body: { error: { code: "tool_error", message: "HTTP " + r.status } } };
  // the dashboard reads Twelve Data results as ";"-separated text and reads errors from text starting "Error:"
  if (j.status === "error" || j.code >= 400) return { status: 200, ttl: 0, body: { payload: "Error: " + String(j.message || "upstream error").replace(key, "***") } };
  if (path === "quote") {
    return { status: 200, ttl, body: { payload: semi([j], ["symbol", "name", "datetime", "timestamp", "open", "high", "low", "close", "previous_close", "change", "percent_change", "is_market_open"]) } };
  }
  const rows = Array.isArray(j.values) ? j.values : [];
  return { status: 200, ttl, body: { payload: semi(rows, ["datetime", "open", "high", "low", "close"]) } };
}

async function cached(key, fn) {
  const err = MEM_ERR.get(key);
  if (err && Date.now() - err.at < 300000) return err.out;               // do not hammer a provider that just refused us
  const out = await fn();
  const quotaErr = isQuota(out);
  if (out.status === 200 && !quotaErr && out.body && out.body.payload !== undefined && !/^Error:/.test(String(out.body.payload))) {
    MEM.set(key, { at: Date.now(), payload: out.body.payload });
    return out;
  }
  if (quotaErr) {
    MEM_ERR.set(key, { at: Date.now(), out });
    const last = MEM.get(key);
    if (last && Date.now() - last.at < 86400000)                            // serve the last good number, clearly marked
      return { status: 200, ttl: 300, body: { payload: last.payload, stale: true, storedAt: last.at } };
  }
  return out;
}

const crypto = require("crypto");
const quota = require("../lib/quota");
const { keysFor } = require("../lib/keys");

// ---- only the requests the dashboard really makes are accepted: no way to burn the quota or fill the database with made-up queries ----
const FMP_Q = { "index-quote": ["^VIX", "^GSPC", "^IXIC"], "commodities-quote": ["GCUSD", "BZUSD"] };
const FMP_H = { "commodities-historical-price-eod-light": ["GCUSD", "BZUSD"], "index-historical-price-eod-light": ["^VIX", "^GSPC", "^IXIC"] };
const FMP_NAMES = ["inflationRate", "federalFunds", "totalNonfarmPayroll", "unemploymentRate", "CPI", "initialClaims"];
const TD_QUOTES = ["XAU/USD", "EUR/USD", "USD/JPY", "UUP", "USD/THB"];
const sameKeys = (o, ks) => { const a = Object.keys(o).sort().join(), b = ks.slice().sort().join(); return a === b; };
function allowed(srv, tool, input) {
  const ep = input.endpoint, day = v => DAY.test(String(v || "")) ? Date.parse(v + "T00:00:00Z") : NaN, now = Date.now();
  if (srv === "FMP") {
    if (!["indexes", "commodity", "economics"].includes(tool)) return false;
    if (ep === "treasury-rates") return sameKeys(input, ["endpoint"]);
    if (ep === "economics-indicators") return sameKeys(input, ["endpoint", "name"]) && FMP_NAMES.includes(input.name);
    if (FMP_Q[ep]) return sameKeys(input, ["endpoint", "symbol"]) && FMP_Q[ep].includes(input.symbol);
    if (FMP_H[ep]) {
      if (!sameKeys(input, ["endpoint", "symbol", "from_date", "to_date"]) || !FMP_H[ep].includes(input.symbol)) return false;
      const f = day(input.from_date), t = day(input.to_date);
      return isFinite(f) && isFinite(t) && t - now < 3 * 86400000 && now - t < 3 * 86400000 && t > f && t - f <= 200 * 86400000;
    }
    return false;
  }
  if (srv === "Twelve Data") {
    if (tool === "get_quote") return sameKeys(input, ["symbol"]) && TD_QUOTES.includes(input.symbol);
    if (tool === "get_time_series") return sameKeys(input, ["symbol", "interval", "outputsize"]) && input.symbol === "EUR/USD" && input.interval === "1day" && Number(input.outputsize) >= 1 && Number(input.outputsize) <= 500;
    return false;
  }
  return false;
}
const provOf = srv => srv === "FMP" ? "FMP" : "TWELVEDATA";
const db = require("../lib/db");
const reqKey = (srv, tool, input) => srv + "|" + tool + "|" + JSON.stringify(input);
const recId = key => "tool/" + crypto.createHash("sha1").update(key).digest("hex").slice(0, 20);

// one live provider call (keys rotate, quota errors fall back to the in-memory last good value)
async function live(srv, tool, input) {
  const key = reqKey(srv, tool, input);
  if (srv === "FMP") return cached(key, () => withKeys("FMP", k => fmp(input, k)));
  if (srv === "Twelve Data") return cached(key, () => withKeys("TWELVEDATA", k => td(tool, input, k)));
  return { status: 400, body: { error: { code: "bad_request", message: "unknown source" } } };
}
const okOut = out => out && out.status === 200 && out.body && out.body.payload !== undefined && !out.body.stale && !/^Error:/.test(String(out.body.payload));

// Visitors read the stored copy. The provider is called only when nothing is stored, or the stored copy is older than 1.5 x its
// lifetime (i.e. the scheduled /api/refresh has not kept it fresh). Every good live answer is written back, permanently.
async function serve(srv, tool, input) {
  const now = Date.now(), key = reqKey(srv, tool, input);
  if (!db.enabled()) return live(srv, tool, input);
  const id = recId(key);
  const rec = await db.kvGet(id);
  const r = rec && rec.value && rec.value.payload !== undefined ? rec.value : null;
  if (r) {
    const life = (Number(r.ttl) || 3600) * 1000, age = now - Number(r.at);
    if (age < life * 1.5) {
      if (now - Number(r.seenAt || 0) > 3600000) db.kvSet(id, { seenAt: now }, true);        // remember it is still wanted (<= 1 write/hour)
      return age < life ? { status: 200, ttl: 60, body: { payload: r.payload } } : { status: 200, ttl: 60, body: { payload: r.payload, stale: true, storedAt: Number(r.at) } };
    }
  }
  if (r) {                                                   // nearly out of quota: keep what we have instead of spending the rest on a visitor
    const u = await quota.usage(provOf(srv), keysFor(provOf(srv)).length, now);
    if (u.pct >= 0.95) return { status: 200, ttl: 300, body: { payload: r.payload, stale: true, storedAt: Number(r.at) } };
  }
  // a stored copy exists but is too old: answer with it right away unless the provider replies within 2.5 s (never make a visitor wait on a slow provider)
  const pending = (async () => {
    const o = await live(srv, tool, input);
    if (okOut(o)) { await db.ensure(); await db.kvSet(id, { srv, tool, input, payload: o.body.payload, at: Date.now(), seenAt: Date.now(), ttl: o.ttl || 3600, fails: 0, lastErr: "" }, false); }
    return o;
  })();
  pending.catch(() => {});
  const out = r ? await Promise.race([pending, new Promise(res => setTimeout(() => res(null), 2500))]) : await pending;
  if (out && okOut(out)) return out;
  if (!out && r) return { status: 200, ttl: 60, body: { payload: r.payload, stale: true, storedAt: Number(r.at) } };
  if (r) {
    db.kvSet(id, { fails: (Number(r.fails) || 0) + 1, lastErr: String(out.body && (out.body.error && out.body.error.message || out.body.payload) || "").slice(0, 160), seenAt: now }, true);
    return { status: 200, ttl: 120, body: { payload: r.payload, stale: true, storedAt: Number(r.at) } };    // old number, clearly marked, beats an empty card
  }
  return out;
}

module.exports = async (req, res) => {
  try {
    const srv = String(req.query.srv || ""), tool = String(req.query.tool || "");
    let input = {}; try { input = JSON.parse(req.query.input || "{}"); } catch (e) { return send(res, 400, { error: { code: "bad_request", message: "bad input" } }); }
    if (!input || typeof input !== "object") input = {};
    if (!allowed(srv, tool, input)) return send(res, 400, { error: { code: "bad_request", message: "request not allowed" } });
    const out = await serve(srv, tool, input);
    send(res, out.status, out.body, out.ttl);
  } catch (e) {
    send(res, 502, { error: { code: "upstream_error", message: String(e && e.message || e).slice(0, 160) } });
  }
};
module.exports.live = live; module.exports.marketClosed = marketClosed; module.exports.allowed = allowed; module.exports.okOut = okOut; module.exports.recId = recId;
