// small helpers shared by the API routes
function send(res, status, body, cacheSeconds) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheSeconds && status === 200
    ? `public, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 3}`
    : "no-store");
  res.end(JSON.stringify(body));
}
const UA = "Mozilla/5.0 (compatible; PopitonGoldRadar/1.0; +https://popiton-gold-radar.vercel.app)";
// plain HTTP/1.1 GET: some hosts (FRED) drop the HTTP/2 connection that fetch() uses from Vercel
function httpsGet(url, ms) {
  return new Promise((resolve, reject) => {
    const req = require("https").get(url, { headers: { "User-Agent": UA, Accept: "*/*" }, timeout: ms }, res => {
      const chunks = [];
      res.on("data", c => chunks.push(c));
      res.on("end", () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}
async function getText(url, ms = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": UA } });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text };
  } catch (e) {
    if (e && e.name === "AbortError") throw e;          // our own timeout: no second attempt
    return await httpsGet(url, ms);                      // connection-level failure: retry over HTTP/1.1
  } finally { clearTimeout(t); }
}
// request body as text; Vercel may already have parsed it into req.body
function readBody(req) {
  if (req.body !== undefined) return Promise.resolve(typeof req.body === "string" ? req.body : JSON.stringify(req.body));
  return new Promise((resolve, reject) => {
    let d = "";
    req.on("data", c => { d += c; if (d.length > 20000) { reject(new Error("too large")); req.destroy(); } });
    req.on("end", () => resolve(d)); req.on("error", reject);
  });
}
module.exports = { send, getText, readBody };
