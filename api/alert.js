// Pre-release LINE alert. Called every 5 minutes by a scheduler (GitHub Actions), protected by ALERT_SECRET.
//   GET /api/alert                 -> send alerts for high-impact USD events 45-65 min ahead
//   GET /api/alert?dry=1[&at=ms]   -> build the messages but do not send (at = pretend "now", for testing)
//   GET /api/alert?test=1          -> send a short test message to LINE_TO
const crypto = require("crypto");
const { send, getText } = require("../lib/send");
const L = require("../lib/alertlib");
const P = require("../lib/push");

function authorized(req) {
  const secret = process.env.ALERT_SECRET;
  if (!secret) return false;
  const got = String(req.headers.authorization || "").replace(/^Bearer\s+/i, "") || String(req.query.key || "");
  const a = Buffer.from(got), b = Buffer.from(secret);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
async function fredSeries(id, keep = 40) {
  try {
    const r = await getText(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}`);
    if (!r.ok) return null;
    const obs = [];
    r.text.split("\n").slice(1).forEach(l => { const p = l.trim().split(","); const v = parseFloat(p[1]); if (p.length > 1 && isFinite(v)) obs.push([p[0], v]); });
    return obs.slice(-keep);
  } catch (e) { return null; }
}
async function goldPrice() {
  const { withKeys } = require("../lib/keys");
  try {
    const out = await withKeys("TWELVEDATA", async key => {
      const r = await getText(`https://api.twelvedata.com/quote?symbol=XAU%2FUSD&apikey=${key}`, 8000);
      const j = JSON.parse(r.text);
      if (j.status === "error") return { status: 200, body: { payload: "Error: " + String(j.message || "") } };
      return { status: 200, body: { payload: String(parseFloat(j.close)) } };
    });
    const c = parseFloat(out && out.body && out.body.payload);
    return isFinite(c) ? c.toFixed(2) : null;
  } catch (e) { return null; }
}
async function linePush(text, retryKey) {
  const token = process.env.LINE_CHANNEL_ACCESS_TOKEN, to = process.env.LINE_TO;
  if (!token || !to) return { ok: false, status: 0, text: "LINE_CHANNEL_ACCESS_TOKEN / LINE_TO not set" };
  const headers = { "Content-Type": "application/json", Authorization: "Bearer " + token };
  if (retryKey) headers["X-Line-Retry-Key"] = retryKey;
  const r = await fetch("https://api.line.me/v2/bot/message/push", { method: "POST", headers, body: JSON.stringify({ to, messages: [{ type: "text", text: text.slice(0, 4900) }] }) });
  return { ok: r.ok, status: r.status, text: (await r.text()).slice(0, 200) };
}

function pushPayload(g, text, now) {
  const mins = Math.round((g.tMs - now) / 60000);
  const lines = text.split("\n").filter(l => /คาดการณ์ทองวันนี้|^• /.test(l)).slice(0, 4);
  return { title: "⏰ ข่าวสหรัฐอีกประมาณ " + mins + " นาที", body: lines.join("\n") || "เปิดดูคาดการณ์ทองในแอป", tag: "gold-" + g.tMs, url: "/#events" };
}

module.exports = async (req, res) => {
  if (!authorized(req)) return send(res, 401, { error: "unauthorized" });
  try {
    if (req.query.test) {
      const r = await linePush("✅ ทดสอบระบบแจ้งเตือน Popiton Gold Radar — ถ้าเห็นข้อความนี้ แปลว่าบอทส่งเข้ากลุ่มได้แล้ว");
      const p = await P.sendAll({ title: "Gold Radar ทดสอบ", body: "ถ้าเห็นข้อความนี้ การแจ้งเตือนเข้ามือถือทำงานแล้ว", tag: "gold-test", url: "/#events" });
      return send(res, r.ok ? 200 : 502, { test: true, line: r, push: p });
    }
    const dry = !!req.query.dry;
    const now = dry && req.query.at ? Number(req.query.at) : Date.now();
    const cal = await getText("https://nfs.faireconomy.media/ff_calendar_thisweek.json");
    if (!cal.ok) return send(res, 502, { error: "calendar unavailable", status: cal.status });
    const events = JSON.parse(cal.text).map(e => ({ title: String(e.title || ""), country: e.country, impact: e.impact, tMs: new Date(e.date).getTime(), forecast: e.forecast || "", previous: e.previous || "" }));
    const groups = L.dueGroups(events, now);
    if (!groups.length) return send(res, 200, { due: 0 });

    const [ICSA, T10YIE, DGS2, FEDFUNDS, price] = await Promise.all([fredSeries("ICSA"), fredSeries("T10YIE"), fredSeries("DGS2"), fredSeries("FEDFUNDS"), goldPrice()]);
    const fred = { ICSA, T10YIE, DGS2, FEDFUNDS };
    const out = [];
    for (const g of groups) {
      const text = L.buildMessage(g, fred, price, now);
      if (dry) { out.push({ tMs: g.tMs, text }); continue; }
      const r = await linePush(text, L.retryKey(g));
      // phone push: only the first time this release is seen, so the 5-minute job never repeats it
      const pushRes = (await P.once("push:" + L.retryKey(g))) ? await P.sendAll(pushPayload(g, text, now)) : null;
      out.push({ tMs: g.tMs, status: r.status, result: r.status === 409 ? "already sent" : (r.ok ? "sent" : "failed: " + r.text), push: pushRes });
    }
    send(res, 200, { due: groups.length, dry, out });
  } catch (e) {
    send(res, 500, { error: String(e && e.message || e).slice(0, 160) });
  }
};
