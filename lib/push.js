// Web Push for phone notifications. Device subscriptions live in Upstash Redis (REST) once it is configured.
// Without a store nothing is saved, and the API says so instead of pretending.
const crypto = require("crypto");
const PUB = "BNux6l_48DhA9Kh34v_cwkrupZiG0dO2ODdFZnBuBaidSo_DNaE1jEaCcV70UgaO-1WyC0XAtnu_gm4EH2gtRvw";
const SUBJECT = "https://popiton-gold-radar.vercel.app";
const UP_URL = process.env.UPSTASH_REDIS_REST_URL, UP_TOK = process.env.UPSTASH_REDIS_REST_TOKEN;
const persistent = !!(UP_URL && UP_TOK);
const ALLOW_MEM = process.env.PUSH_MEMORY_STORE === "1";   // tests only
const MEM_SUBS = new Map(), MEM_ONCE = new Map();
let webpush = null, SENDER = null;

function wp() {
  if (!webpush) {
    webpush = require("web-push");
    if (process.env.VAPID_PRIVATE_KEY) webpush.setVapidDetails(SUBJECT, PUB, process.env.VAPID_PRIVATE_KEY);
  }
  return webpush;
}
async function up(cmd) {
  const r = await fetch(UP_URL, { method: "POST", headers: { Authorization: "Bearer " + UP_TOK, "Content-Type": "application/json" }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new Error("store: " + j.error);
  return j.result;
}
const idOf = sub => crypto.createHash("sha256").update(sub.endpoint).digest("hex").slice(0, 40);
const canStore = () => persistent || ALLOW_MEM;

async function add(sub) {
  if (!canStore()) return { ok: false, error: "ยังไม่ได้ตั้งค่าที่เก็บการแจ้งเตือน (Upstash Redis) จึงบันทึกอุปกรณ์นี้ไม่ได้" };
  const id = idOf(sub), v = JSON.stringify(sub);
  if (persistent) await up(["HSET", "gr:subs", id, v]); else MEM_SUBS.set(id, sub);
  return { ok: true };
}
async function all() {
  if (persistent) {
    const arr = (await up(["HGETALL", "gr:subs"])) || [];
    const out = [];
    for (let i = 0; i + 1 < arr.length; i += 2) { try { out.push({ id: arr[i], sub: JSON.parse(arr[i + 1]) }); } catch (e) {} }
    return out;
  }
  return [...MEM_SUBS].map(([id, sub]) => ({ id, sub }));
}
async function drop(id) { if (persistent) await up(["HDEL", "gr:subs", id]); else MEM_SUBS.delete(id); }
// true the first time a key is seen (kept 48 h), so the 5-minute job never sends the same alert twice
async function once(key) {
  if (persistent) return (await up(["SET", "gr:once:" + key, "1", "NX", "EX", "172800"])) === "OK";
  if (MEM_ONCE.has(key)) return false;
  MEM_ONCE.set(key, 1); return true;
}
function _setSender(fn) { SENDER = fn; }
async function sendAll(payload) {
  const subs = await all(), body = JSON.stringify(payload);
  const res = { total: subs.length, sent: 0, gone: 0, failed: 0 };
  for (const { id, sub } of subs) {
    try {
      if (SENDER) await SENDER(sub, body);
      else await wp().sendNotification(sub, body, { TTL: 3600, urgency: "high" });
      res.sent++;
    } catch (e) {
      if (e && (e.statusCode === 404 || e.statusCode === 410)) { await drop(id); res.gone++; } else res.failed++;
    }
  }
  return res;
}
module.exports = { PUB, persistent, canStore, add, all, drop, once, sendAll, _setSender };
