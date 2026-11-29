// Server-side data proxy for the dashboard. API keys stay in environment variables.
// GET /api/tool?srv=FMP|Twelve%20Data&tool=...&input={json}
const { send, getText } = require("../lib/send");

// connector endpoint name -> [FMP stable path, CDN cache seconds]
const FMP_ENDPOINTS = {
  "index-quote": ["quote", 90], "commodities-quote": ["quote", 90],
  "treasury-rates": ["treasury-rates", 10800], "economics-indicators": ["economic-indicators", 10800],
  "commodities-historical-price-eod-light": ["historical-price-eod/light", 21600],
  "index-historical-price-eod-light": ["historical-price-eod/light", 21600]
};
const TD_INTERVALS = new Set(["1min", "5min", "15min", "30min", "1h", "4h", "1day"]);
const SYMBOL = /^[A-Za-z0-9\/.^\-]{1,24}$/;
const NAME = /^[A-Za-z0-9]{1,40}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function semi(rows, cols) {
  return [cols.join(";")].concat(rows.map(r => cols.map(c => (r[c] === undefined || r[c] === null ? "" : String(r[c]))).join(";"))).join("\n");
}

async function fmp(input) {
  const key = process.env.FMP_API_KEY;
  if (!key) return { status: 503, body: { error: { code: "tool_error", message: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า FMP_API_KEY" } } };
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
  return { status: 200, ttl: FMP_ENDPOINTS[ep][1], body: { payload: j } };
}

async function td(tool, input) {
  const key = process.env.TWELVEDATA_API_KEY;
  if (!key) return { status: 503, body: { error: { code: "tool_error", message: "เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า TWELVEDATA_API_KEY" } } };
  const symbol = String(input.symbol || "");
  if (!SYMBOL.test(symbol)) return { status: 400, body: { error: { code: "bad_request", message: "bad symbol" } } };
  const q = new URLSearchParams({ symbol, apikey: key });
  let path, ttl;
  if (tool === "get_quote") { path = "quote"; ttl = 90; }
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

module.exports = async (req, res) => {
  try {
    const srv = String(req.query.srv || ""), tool = String(req.query.tool || "");
    let input = {}; try { input = JSON.parse(req.query.input || "{}"); } catch (e) { return send(res, 400, { error: { code: "bad_request", message: "bad input" } }); }
    if (!input || typeof input !== "object") input = {};
    let out;
    if (srv === "FMP") out = await fmp(input);
    else if (srv === "Twelve Data") out = await td(tool, input);
    else out = { status: 400, body: { error: { code: "bad_request", message: "unknown source" } } };
    send(res, out.status, out.body, out.ttl);
  } catch (e) {
    send(res, 502, { error: { code: "upstream_error", message: String(e && e.message || e).slice(0, 160) } });
  }
};
