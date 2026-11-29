// Canned answers for FMP / Twelve Data / FRED / ForexFactory / GDELT, used only by local tests.
const realFetch = global.fetch;
const json = (o, status = 200) => Promise.resolve(new Response(JSON.stringify(o), { status }));
const text = (t, status = 200) => Promise.resolve(new Response(t, { status }));
global.fetch = (u, opts) => {
  const s = String(u);
  if (/localhost|127\.0\.0\.1/.test(s)) return realFetch(u, opts);
  global.__CALLS = (global.__CALLS || []).concat(s.replace(/apikey=[^&]+/, "apikey=***"));
  if (s.includes("api.twelvedata.com/quote")) {
    if (s.includes("symbol=BAD")) return json({ status: "error", code: 429, message: "You have run out of API credits for the current minute." });
    return json({ symbol: "XAU/USD", name: "Gold", datetime: "2026-11-29 20:15:00", timestamp: 1795983300, open: "3650.1", high: "3660", low: "3640", close: "3658.71", previous_close: "3654.3", change: "4.41", percent_change: "0.12", is_market_open: false });
  }
  if (s.includes("api.twelvedata.com/time_series")) return json({ values: [{ datetime: "2026-11-27", open: "1.05", high: "1.06", low: "1.04", close: "1.055" }, { datetime: "2026-11-26", open: "1.04", high: "1.05", low: "1.03", close: "1.05" }] });
  if (s.includes("financialmodelingprep.com/stable/")) {
    if (s.includes("symbol=LIMIT")) return json({ "Error Message": "Limit Reach . Please upgrade your plan" }, 429);
    if (s.includes("index-quote")) return json([{ symbol: "^VIX", price: 16.2, changePercentage: -1.1, timestamp: 1795983300 }]);
    return json([{ date: "2026-11-25", value: 3.3 }, { date: "2026-10-29", value: 3.1 }]);
  }
  if (s.includes("fredgraph.csv")) {
    if (s.includes("id=ICSA")) { let t = "observation_date,ICSA\n"; for (let i = 0; i < 12; i++) t += `2026-0${1 + (i >> 2)}-${10 + (i % 4)},${i < 8 ? 190000 : 205000}\n`; return text(t); }
    if (s.includes("id=T10YIE")) { let t = "observation_date,T10YIE\n"; for (let i = 0; i < 20; i++) t += `2026-11-${String(i + 1).padStart(2, "0")},${(2.2 - i * 0.01).toFixed(2)}\n`; return text(t); }
    if (s.includes("id=DGS2")) return text("observation_date,DGS2\n2026-11-27,4.69\n");
    if (s.includes("id=FEDFUNDS")) return text("observation_date,FEDFUNDS\n2026-10-01,4.00\n");
    return text("observation_date,X\n2026-11-25,1.9\n2026-11-26,.\n2026-11-27,1.95\n");
  }
  if (s.includes("api.line.me")) {
    global.__LINE = global.__LINE || { keys: new Set(), sent: [] };
    const k = (opts.headers || {})["X-Line-Retry-Key"], body = JSON.parse(opts.body || "{}");
    if (!/^Bearer tok/.test((opts.headers || {}).Authorization || "")) return json({ message: "auth" }, 401);
    if (k && global.__LINE.keys.has(k)) return json({ message: "The retry key is already accepted" }, 409);
    if (k) global.__LINE.keys.add(k);
    global.__LINE.sent.push(body); return json({ sentMessages: [{ id: "1" }] });
  }
  if (s.includes("faireconomy")) return json([
    { title: "Non-Farm Employment Change", country: "USD", impact: "High", date: "2026-12-04T08:30:00-05:00", forecast: "92K", previous: "165K" },
    { title: "Unemployment Rate", country: "USD", impact: "High", date: "2026-12-04T08:30:00-05:00", forecast: "4.1%", previous: "4.1%" },
    { title: "Prelim UoM Consumer Sentiment", country: "USD", impact: "Medium", date: "2026-12-04T10:00:00-05:00", forecast: "53.1", previous: "51.0" },
    { title: "CPI m/m", country: "USD", impact: "High", date: "2026-12-10T08:30:00-05:00", forecast: "0.1%", previous: "0.4%" }, { title: "Bank Holiday", country: "JPY", impact: "Low", date: "2026-12-10T00:00:00-05:00" }]);
  if (s.includes("gdeltproject")) {
    if (s.includes("timelinetone")) return json({ timeline: [{ data: [{ date: "20261129T120000Z", value: -2.5 }, { date: "20261129T130000Z", value: -2.7 }] }] });
    return json({ articles: [{ title: "Ceasefire talks", url: "https://example.com/a", domain: "example.com", seendate: "20261129T131500Z", sourcecountry: "US" }, { title: "Ceasefire talks", url: "https://example.com/b" }, { title: "Insecure", url: "http://x.com/c" }] });
  }
  return realFetch(u, opts);
};
