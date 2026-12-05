// Tiny Postgres (Neon) client over its HTTPS SQL endpoint: no dependency, no pool.
// Needs DATABASE_URL in the environment. Every helper returns null / false when the DB is missing or down,
// so the app keeps working from browser storage and bundled seeds.
function target() {
  const url = process.env.DATABASE_URL;
  if (!url) return null;
  try { const u = new URL(url); return { url, host: u.host }; } catch (e) { return null; }
}

async function sql(query, params) {
  const t = target();
  if (!t) return null;
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 8000);
  try {
    const r = await fetch(`https://${t.host}/sql`, {
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", "Neon-Connection-String": t.url },
      body: JSON.stringify({ query, params: params || [] })
    });
    if (!r.ok) return null;
    const j = await r.json();
    return j.rows || [];
  } catch (e) { return null; } finally { clearTimeout(timer); }
}

async function ensure() {
  return sql("CREATE TABLE IF NOT EXISTS kv (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())");
}

async function kvGet(key) {
  const rows = await sql("SELECT value, (extract(epoch from updated_at)*1000)::bigint AS ts FROM kv WHERE key = $1", [key]);
  return rows && rows[0] ? { value: rows[0].value, ts: Number(rows[0].ts) } : null;
}
async function kvList(prefix) {
  const rows = await sql("SELECT key, value, (extract(epoch from updated_at)*1000)::bigint AS ts FROM kv WHERE key LIKE $1 ORDER BY key LIMIT 500", [prefix.replace(/[%_\\]/g, "\\$&") + "%"]);
  return rows ? rows.map(r => ({ key: r.key, value: r.value, ts: Number(r.ts) })) : null;
}
async function kvSet(key, value, merge) {
  const q = merge
    ? "INSERT INTO kv(key,value) VALUES($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value = kv.value || EXCLUDED.value, updated_at = now() RETURNING 1 AS ok"
    : "INSERT INTO kv(key,value) VALUES($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now() RETURNING 1 AS ok";
  const rows = await sql(q, [key, JSON.stringify(value)]);
  return !!(rows && rows.length);
}

module.exports = { sql, ensure, kvGet, kvList, kvSet, enabled: () => !!target() };
