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
module.exports = { send, getText };
