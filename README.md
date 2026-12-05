# Popiton Gold Radar

Gold-direction dashboard (Thai UI): macro bias vs short-term catalysts, event radar with countdown, geopolitics tab,
history of past releases (forecast → actual → gold reaction), backtest.

```
public/index.html   the whole front end (single file)
public/shim.js      runtime adapter: /api calls + per-viewer localStorage
public/data/*.json  seed data (releases history, event consensus, fallback snapshots)
api/tool.js         FMP + Twelve Data proxy (keys stay server-side, CDN-cached)
api/snap.js         live FRED / ForexFactory / GDELT snapshots
scripts/            build_snapshots.py, build_releases.py (rebuild seed JSON), local-server.js, smoke.js
```

## Deploy (Vercel)
Root directory: repo root (no subfolder). Framework: Other. Set environment variables:

| name | what |
|---|---|
| `FMP_API_KEY` | Financial Modeling Prep key (free tier: 250 calls/day) |
| `TWELVEDATA_API_KEY` | Twelve Data key (free tier: 8/min, 800/day) |

Responses are cached at the CDN (90 s for quotes, hours for daily series), so many viewers share one set of upstream calls.

## Local test (no network or keys needed)
```
MOCK=1 FMP_API_KEY=x TWELVEDATA_API_KEY=y node scripts/local-server.js
node scripts/smoke.js
```

## Updating the release history
`public/data/releases.json` is a hand-curated snapshot (forecast/actual sourced from the web, gold prices from Twelve Data
15-min bars). Rebuild with `scripts/build_releases.py` after adding rounds, then commit.

## LINE pre-release alert
`api/alert.js` is called every 5 minutes (`.github/workflows/gold-radar-alert.yml`). When a high-impact USD release is
45–65 minutes away it pushes one LINE message: forecast vs previous, a lean for gold (▲/▼/◆) and the
"above / below forecast" scenarios. LINE's `X-Line-Retry-Key` (derived from the event) keeps each release to one message.
`api/line-webhook.js` replies with the group ID when someone types `id` in the group.

Vercel env: `LINE_CHANNEL_ACCESS_TOKEN`, `LINE_CHANNEL_SECRET`, `LINE_TO` (group ID), `ALERT_SECRET` (random string).
GitHub secret: `ALERT_SECRET` (same value). Test: `node scripts/alert-test.js` (mocked), or `/api/alert?test=1` with the secret.

## More than one API key (quota fallback)
`lib/keys.js` tries keys in order and parks a key for ~10 minutes (65 s for per-minute limits) when the provider says its quota is spent.
Add extra keys as Vercel env vars: `FMP_API_KEY_2` … `FMP_API_KEY_9` and `TWELVEDATA_API_KEY_2` … `_9`, or one comma-separated
`FMP_API_KEYS` / `TWELVEDATA_API_KEYS`. Redeploy after adding. Test: `node scripts/keys-test.js`.
