// Two keys per provider: the second takes over when the first hits its quota; errors never leak a key.
process.env.FMP_API_KEY = "KEY-ONE"; process.env.FMP_API_KEY_2 = "KEY-TWO";
process.env.TWELVEDATA_API_KEY = "TD-ONE"; process.env.TWELVEDATA_API_KEYS = "TD-TWO, TD-THREE";
const used = [];
let fmpDead = new Set(), tdDead = new Set();
global.fetch = async (u) => { const s = String(u); const key = (/apikey=([^&]+)/.exec(s) || [])[1]; used.push(key);
  if (s.includes("financialmodelingprep")) {
    if (fmpDead.has(key)) return new Response(JSON.stringify({ "Error Message": "Limit Reach . Please upgrade your plan" }), { status: 429 });
    return new Response(JSON.stringify([{ symbol: "^VIX", price: 20 }]), { status: 200 });
  }
  if (tdDead.has(key)) return new Response(JSON.stringify({ status: "error", code: 429, message: "You have run out of API credits for the day. " + key }), { status: 200 });
  return new Response(JSON.stringify({ symbol: "XAU/USD", datetime: "2026-11-30", close: "3650.5" }), { status: 200 });
};
const handler = require("../api/tool");
const call = q => new Promise(r => { const res = { setHeader() {}, end(b) { r({ s: this.statusCode, b: JSON.parse(b) }); } }; handler({ query: q }, res); });
const fq = sym => ({ srv: "FMP", tool: "indexes", input: JSON.stringify({ endpoint: "index-quote", symbol: sym }) });
const tq = sym => ({ srv: "Twelve Data", tool: "get_quote", input: JSON.stringify({ symbol: sym }) });
let ok = 0, fail = []; const ck = (c, m) => c ? ok++ : fail.push(m);
(async () => {
  let r = await call(fq("^A")); ck(r.s === 200 && used.at(-1) === "KEY-ONE", "FMP uses key 1 first");
  fmpDead.add("KEY-ONE"); used.length = 0;
  r = await call(fq("^B")); ck(r.s === 200 && !r.b.stale && used.join() === "KEY-ONE,KEY-TWO", "key 1 refused -> key 2 answers: " + used.join());
  used.length = 0; r = await call(fq("^C")); ck(r.s === 200 && used.join() === "KEY-TWO", "key 1 is parked, next call goes straight to key 2: " + used.join());
  fmpDead.add("KEY-TWO"); used.length = 0;
  r = await call(fq("^D")); ck(r.s === 502 && /Limit/i.test(r.b.error.message) && !/KEY-/.test(JSON.stringify(r.b)), "all FMP keys spent -> honest quota error, no key in text");
  // Twelve Data: three keys from TWELVEDATA_API_KEY + TWELVEDATA_API_KEYS
  used.length = 0; r = await call(tq("XAU/USD")); ck(!/^Error/.test(r.b.payload) && used.at(-1) === "TD-ONE", "TD key 1 first");
  tdDead.add("TD-ONE"); tdDead.add("TD-TWO"); used.length = 0;
  r = await call(tq("EUR/USD")); ck(!/^Error/.test(r.b.payload) && used.join() === "TD-ONE,TD-TWO,TD-THREE", "TD falls through to the third key: " + used.join());
  tdDead.add("TD-THREE"); used.length = 0;
  r = await call(tq("USD/JPY")); ck(/^Error/.test(r.b.payload) && !/TD-/.test(r.b.payload), "all TD keys spent -> Error payload without leaking a key: " + r.b.payload);
  console.log("ok", ok, "fail", fail.length); fail.forEach(f => console.log(" FAIL", f)); process.exit(fail.length ? 1 : 0);
})();
