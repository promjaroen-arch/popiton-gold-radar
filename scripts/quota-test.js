// Server cache behaviour: good answer is remembered, a later quota error serves it marked stale, errors are not retried for 5 minutes.
process.env.FMP_API_KEY = "k"; process.env.TWELVEDATA_API_KEY = "k";
let calls = 0, mode = "good";
global.fetch = async (u) => { calls++;
  if (mode === "good") return new Response(JSON.stringify([{ symbol: "^VIX", price: 20 }]), { status: 200 });
  return new Response(JSON.stringify({ "Error Message": "Limit Reach . Please upgrade your plan" }), { status: 429 }); };
const handler = require("../api/tool");
const call = (q) => new Promise(r => { const res = { setHeader() {}, end(b) { r({ s: this.statusCode, b: JSON.parse(b) }); } }; handler({ query: q }, res); });
const q1 = { srv: "FMP", tool: "indexes", input: JSON.stringify({ endpoint: "index-quote", symbol: "^VIX" }) };
const q2 = { srv: "FMP", tool: "indexes", input: JSON.stringify({ endpoint: "index-quote", symbol: "^GSPC" }) };
let ok = 0, fail = []; const ck = (c, m) => c ? ok++ : fail.push(m);
(async () => {
  let r = await call(q1); ck(r.s === 200 && !r.b.stale, "good answer");
  mode = "quota";
  r = await call(q1); ck(r.s === 200 && r.b.stale === true && r.b.payload[0].price === 20 && r.b.storedAt, "quota error -> last good served as stale: " + JSON.stringify(r.b).slice(0, 80));
  const c0 = calls; r = await call(q1); ck(calls === c0, "no new upstream call within 5 min of a quota refusal");
  r = await call(q2); ck(r.s === 502 && /Limit/.test(r.b.error.message), "no earlier good answer -> honest quota error");
  const c1 = calls; await call(q2); ck(calls === c1, "second request for the failing key is not sent upstream");
  console.log("ok", ok, "fail", fail.length); fail.forEach(f => console.log(" FAIL", f)); process.exit(fail.length ? 1 : 0);
})();
