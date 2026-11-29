// small helpers shared by the API routes
function send(res, status, body, cacheSeconds) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", cacheSeconds && status === 200
    ? `public, s-maxage=${cacheSeconds}, stale-while-revalidate=${cacheSeconds * 3}`
    : "no-store");
  res.end(JSON.stringify(body));
}
async function getText(url, ms = 12000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { "User-Agent": "popiton-gold-radar/1.0" } });
    const text = await r.text();
    return { ok: r.ok, status: r.status, text };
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
