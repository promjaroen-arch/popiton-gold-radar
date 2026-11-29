// Pure helpers for the LINE pre-release alert (no network here, so they can be unit-tested).
const crypto = require("crypto");

// High-impact USD calendar titles we know how to read. sign: +1 = higher-than-expected data supports gold, -1 = weighs on gold.
const KNOWN = [
  { re: /^non-?farm employment change$/i, id: "nfp",  name: "NFP (การจ้างงานนอกภาคเกษตร)", sign: -1, scale: 50,   unit: "K" },
  { re: /^unemployment rate$/i,           id: "unem", name: "อัตราว่างงาน",                 sign: +1, scale: 0.2,  unit: "%" },
  { re: /^average hourly earnings m\/m$/i,id: "ahe",  name: "ค่าจ้างรายชั่วโมง m/m",         sign: -1, scale: 0.1,  unit: "%" },
  { re: /^cpi m\/m$/i,                    id: "cpi",  name: "CPI m/m",                      sign: -1, scale: 0.1,  unit: "%" },
  { re: /^core cpi m\/m$/i,               id: "cpi",  name: "Core CPI m/m",                 sign: -1, scale: 0.1,  unit: "%" },
  { re: /^core pce price index m\/m$/i,   id: "pce",  name: "Core PCE m/m",                 sign: -1, scale: 0.1,  unit: "%" },
  { re: /^federal funds rate$/i,          id: "fomc", name: "FOMC มติดอกเบี้ย",              sign: -1, scale: 0.25, unit: "%" },
  { re: /^ppi m\/m$/i,                    id: "ppi",  name: "PPI m/m (ราคาผู้ผลิต)",          sign: -1, scale: 0.1,  unit: "%" },
  { re: /^core ppi m\/m$/i,               id: "ppi",  name: "Core PPI m/m",                 sign: -1, scale: 0.1,  unit: "%" },
  { re: /^(advance|prelim|second|final) gdp q\/q$/i, id: "gdp", name: "GDP q/q",          sign: -1, scale: 0.3,  unit: "%" },
  { re: /^retail sales m\/m$/i,           id: "retail", name: "Retail Sales m/m",           sign: -1, scale: 0.3,  unit: "%" },
  { re: /^core retail sales m\/m$/i,      id: "retail", name: "Core Retail Sales m/m",      sign: -1, scale: 0.3,  unit: "%" },
  { re: /^ism manufacturing pmi$/i,       id: "ism",  name: "ISM Manufacturing PMI",        sign: -1, scale: 1,    unit: "" }
];
function known(title) { for (const k of KNOWN) if (k.re.test(String(title).trim())) return k; return null; }
function numOf(s) { const n = parseFloat(String(s || "").replace(/,/g, "")); return isFinite(n) ? n : null; }

// calendar events in the alert window: between 45 and 65 minutes ahead (cron runs every 5 min; the LINE retry key stops repeats)
function dueGroups(events, now, from = 45, to = 65) {
  // every High-impact USD release, plus Medium ones we have a reading rule for (PPI, GDP, Retail Sales, ISM)
  const hi = (events || []).filter(e => e && e.country === "USD" && typeof e.tMs === "number" && (e.impact === "High" || (e.impact === "Medium" && known(e.title))));
  const byTime = new Map();
  hi.forEach(e => {
    const m = (e.tMs - now) / 60000;
    if (m > from && m <= to) { if (!byTime.has(e.tMs)) byTime.set(e.tMs, []); byTime.get(e.tMs).push(e); }
  });
  return Array.from(byTime.entries()).sort((a, b) => a[0] - b[0]).map(([tMs, evs]) => ({ tMs, events: evs }));
}

// market-implied lean from free FRED series: +1 supports gold, -1 weighs, 0 flat, null unknown
function leanFor(id, fred) {
  const last = a => a && a.length ? a[a.length - 1] : null;
  if (id === "nfp" || id === "unem") {
    const a = fred.ICSA; if (!a || a.length < 8) return null;
    const v = a.slice(-8).map(x => x[1]);
    const r1 = (v[4] + v[5] + v[6] + v[7]) / 4, r2 = (v[0] + v[1] + v[2] + v[3]) / 4, d = (r1 - r2) / 1000;
    return { d: d > 5 ? 1 : d < -5 ? -1 : 0,
      t: `ผู้ขอรับสวัสดิการว่างงานเฉลี่ย 4 สัปดาห์ ${d >= 0 ? "+" : ""}${d.toFixed(0)}K เทียบ 4 สัปดาห์ก่อน` };
  }
  if (id === "cpi" || id === "pce") {
    const a = fred.T10YIE; if (!a || a.length < 11) return null;
    const d = a[a.length - 1][1] - a[a.length - 11][1];
    return { d: d < -0.03 ? 1 : d > 0.03 ? -1 : 0,
      t: `เงินเฟ้อคาดการณ์ 10 ปี ${a[a.length - 1][1].toFixed(2)}% (${d >= 0 ? "+" : ""}${d.toFixed(2)} pp ใน 10 วันทำการ)` };
  }
  if (id === "fomc") {
    const y = last(fred.DGS2), f = last(fred.FEDFUNDS); if (!y || !f) return null;
    const sp = y[1] - f[1];
    return { d: sp < -0.10 ? 1 : sp > 0.10 ? -1 : 0, t: `พันธบัตร 2 ปี ${y[1].toFixed(2)}% เทียบดอกเบี้ยนโยบาย ${f[1].toFixed(2)}%` };
  }
  return null;
}

const ARROW = { 1: "▲", "-1": "▼", 0: "◆" };
function scenarioLine(k, e) {
  const up = k.sign > 0;                       // does "higher than forecast" help gold?
  return `สูงกว่าคาด ${up ? "▲ ทองขึ้น" : "▼ ทองลง"} · ต่ำกว่าคาด ${up ? "▼ ทองลง" : "▲ ทองขึ้น"}`;
}

function th(ms) {
  return new Date(ms).toLocaleString("th-TH", { timeZone: "Asia/Bangkok", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
}

// one message for a group of events released at the same minute
function buildMessage(group, fred, price, now) {
  const lines = [];
  const mins = Math.round((group.tMs - now) / 60000);
  let leanScore = 0, leanN = 0; const why = [];
  const items = group.events.map(e => {
    const k = known(e.title);
    const fc = numOf(e.forecast), pv = numOf(e.previous);
    let f = null;
    if (k && fc !== null && pv !== null) { const imp = ((fc - pv) / k.scale) * k.sign; f = Math.abs(imp) >= 0.3 ? (imp > 0 ? 1 : -1) : 0; }
    const l = k ? leanFor(k.id, fred) : null;
    return { e, k, fc, pv, f, l };
  });
  items.forEach(it => {
    [it.f, it.l && it.l.d].forEach(x => { if (x !== null && x !== undefined) { leanScore += x; leanN++; } });
    if (it.l && !why.includes(it.l.t)) why.push(it.l.t);
  });
  const dir = leanN === 0 ? null : (leanScore > 0 ? 1 : leanScore < 0 ? -1 : 0);

  lines.push(`⏰ อีกประมาณ ${mins} นาที ข่าวแรงสหรัฐ`);
  lines.push(`เวลา ${th(group.tMs)} น. (ไทย) · ${new Date(group.tMs).toISOString().slice(11, 16)} UTC`);
  lines.push("");
  lines.push(dir === null ? "📊 คาดการณ์ทองวันนี้: ยังคำนวณทิศไม่ได้ (ข้อมูลไม่พอ)"
    : `📊 คาดการณ์ทองวันนี้: ${ARROW[dir]} ${dir > 0 ? "เอียงขึ้น" : dir < 0 ? "เอียงลง" : "ยังไม่ชัด / ผสม"}`);
  if (price) lines.push(`ทอง XAU/USD ตอนนี้ $${price}`);
  lines.push("");
  items.forEach(it => {
    const k = it.k, name = k ? k.name : it.e.title;
    lines.push(`• ${name}`);
    lines.push(`  คาด ${it.e.forecast || "—"} · ก่อนหน้า ${it.e.previous || "—"}`);
    if (k) lines.push(`  ${scenarioLine(k, it.e)}`);
    else lines.push("  (ยังไม่มีกติกาอ่านทิศของข่าวนี้ — ดูในหน้าเรดาร์)");
  });
  if (why.length) { lines.push(""); lines.push("เหตุผลของมุมมอง: " + why.join(" · ")); }
  lines.push("");
  lines.push("⚠ ราคาทองมักสวิงแรงช่วงประกาศ ทิศจริงขึ้นกับค่าที่ออกเทียบค่าคาด ไม่ใช่การรับประกันผล");
  lines.push("ดูรายละเอียด: https://popiton-gold-radar.vercel.app/#events");
  return lines.join("\n");
}

// deterministic UUID so a repeated cron run gets the same LINE retry key (LINE accepts a key once within 24 h)
function retryKey(group) {
  const h = crypto.createHash("sha1").update("gold-radar:" + group.tMs + ":" + group.events.map(e => e.title).sort().join("|")).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

module.exports = { known, numOf, dueGroups, leanFor, buildMessage, retryKey, th };
