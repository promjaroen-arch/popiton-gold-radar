// Daily call counter per provider (UTC day; Twelve Data resets at 00:00 UTC, FMP's reset time is unpublished, ~00:00 UTC is our estimate).
const db = require("./db");
const PER_KEY = { FMP: 250, TWELVEDATA: 800 };
const day = (now = Date.now()) => new Date(now).toISOString().slice(0, 10);
const idOf = (p, now) => "quota/" + p + "/" + day(now);

async function bump(prefix) {                      // never throws, never blocks the caller for long
  if (!db.enabled()) return;
  try {
    await db.sql("INSERT INTO kv(key,value) VALUES($1, jsonb_build_object('n',1)) ON CONFLICT (key) DO UPDATE SET value = jsonb_build_object('n', COALESCE((kv.value->>'n')::int,0)+1), updated_at = now()", [idOf(prefix)]);
  } catch (e) {}
}
// -> { used, limit, pct } for today; pct is 0 when the DB is unavailable (fail open)
async function usage(prefix, keyCount, now = Date.now()) {
  const limit = PER_KEY[prefix] * Math.max(1, keyCount);
  const rec = db.enabled() ? await db.kvGet(idOf(prefix, now)) : null;
  const used = rec && rec.value ? Number(rec.value.n) || 0 : 0;
  return { used, limit, pct: used / limit };
}
module.exports = { bump, usage, PER_KEY, day };
