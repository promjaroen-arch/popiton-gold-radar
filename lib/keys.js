// Several API keys per provider, tried in order. When one key hits its quota it is parked for a while and the next one is used.
// Env names (any mix): <PREFIX>_API_KEY, <PREFIX>_API_KEY_2 ... _9, and <PREFIX>_API_KEYS (comma-separated).
// PREFIX is FMP or TWELVEDATA.
const quota = require("./quota");
const parked = new Map();                                  // key -> time (ms) until which it is skipped

function keysFor(prefix) {
  const out = [];
  const add = v => { v = String(v || "").trim(); if (v && !out.includes(v)) out.push(v); };
  add(process.env[prefix + "_API_KEY"]);
  for (let i = 2; i <= 9; i++) add(process.env[`${prefix}_API_KEY_${i}`]);
  String(process.env[prefix + "_API_KEYS"] || "").split(",").forEach(add);
  return out;
}
function usable(keys, now = Date.now()) { return keys.filter(k => (parked.get(k) || 0) <= now); }
function park(key, ms) { parked.set(key, Date.now() + ms); }

const QUOTA = /rate limit|limit reach|quota|too many request|exceeded|credits/i;
// did the provider refuse because the quota is spent?  (FMP answers with an HTTP error, Twelve Data with an "Error:" payload)
function isQuota(out) {
  if (!out) return false;
  const msg = out.body && out.body.error && out.body.error.message;
  if (out.status !== 200) return QUOTA.test(String(msg || ""));
  const p = out.body && out.body.payload;
  return typeof p === "string" && /^Error:/.test(p) && QUOTA.test(p);
}
// per-minute limits come back in a minute, daily ones are parked longer (the next key takes over meanwhile)
function parkFor(out, defaultMs) {
  const text = JSON.stringify(out && out.body || "");
  return /minute/i.test(text) ? 65000 : defaultMs;
}

// run fn(key) with the first usable key; on a quota refusal park that key and try the next one
async function withKeys(prefix, fn, parkMs = 600000) {
  const all = keysFor(prefix);
  if (!all.length) return { status: 503, body: { error: { code: "tool_error", message: `เซิร์ฟเวอร์ยังไม่ได้ตั้งค่า ${prefix}_API_KEY` } } };
  let last = null;
  for (const key of usable(all)) {
    const counted = quota.bump(prefix);
    const out = await fn(key);
    await counted;
    if (!isQuota(out)) return out;
    park(key, parkFor(out, parkMs));
    last = out;
  }
  return last || { status: 502, body: { error: { code: "tool_error", message: `Limit Reach: ทุก key ของ ${prefix} ถึงโควตาแล้ว (${all.length} ชุด)` } } };
}

module.exports = { keysFor, withKeys, isQuota, park, parked };
