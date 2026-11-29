"""Turn the raw FRED / ForexFactory / GDELT downloads into compact documents for the dashboard's db.
Reads ./raw, writes ./snap/{fred,calendar,gdelt}.json. Pure transformation: no network."""
import csv, json, time, datetime, re, sys, os
RAW = os.path.join(os.path.dirname(os.path.abspath(__file__)), "raw")
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "snap")
now_ms = int(time.time() * 1000)

SERIES = [  # id, label, unit, frequency, keep (observations)
 ("DFII10", "Real Yield 10Y (TIPS)", "%", "daily", 130),
 ("DGS10", "US10Y Nominal", "%", "daily", 130),
 ("DGS2", "US2Y", "%", "daily", 130),
 ("T10YIE", "10Y Breakeven Inflation", "%", "daily", 130),
 ("DTWEXBGS", "Broad USD Index (trade-weighted)", "index", "daily", 130),
 ("DCOILWTICO", "WTI Crude", "USD/bbl", "daily", 130),
 ("DCOILBRENTEU", "Brent Crude", "USD/bbl", "daily", 130),
 ("VIXCLS", "VIX Close", "index", "daily", 130),
 ("CPIAUCSL", "CPI All Items", "index", "monthly", 26),
 ("PCEPILFE", "Core PCE Price Index", "index", "monthly", 26),
 ("PPIACO", "PPI All Commodities", "index", "monthly", 26),
]
series = {}
for sid, label, unit, freq, keep in SERIES:
    obs = []
    with open(f"{RAW}/fred_{sid}.csv", newline="", encoding="utf-8") as f:
        rd = csv.reader(f); next(rd)
        for row in rd:
            if len(row) < 2 or row[1] in ("", "."): continue      # FRED marks gaps with "."
            try: obs.append([row[0], round(float(row[1]), 4)])
            except ValueError: pass
    obs = obs[-keep:]
    series[sid] = {"label": label, "unit": unit, "freq": freq, "obs": obs}
fred = {"source": "FRED (fredgraph.csv)", "fetchedAt": now_ms, "series": series}

ff = json.load(open(f"{RAW}/ff.json", encoding="utf-8"))
events = []
for e in ff:
    if e.get("country") == "USD" or (e.get("country") == "All" and e.get("impact") in ("High", "Medium")):
        try: t = int(datetime.datetime.fromisoformat(e["date"]).timestamp() * 1000)
        except Exception: continue
        events.append({"title": e.get("title", "")[:80], "country": e["country"], "impact": e.get("impact", ""),
                       "tMs": t, "forecast": e.get("forecast", ""), "previous": e.get("previous", "")})
events.sort(key=lambda x: x["tMs"])
calendar = {"source": "ForexFactory JSON feed (ff_calendar_thisweek)", "fetchedAt": now_ms,
            "weekFromMs": events[0]["tMs"] if events else None, "weekToMs": events[-1]["tMs"] if events else None,
            "events": events}

tone = json.load(open(f"{RAW}/gdelt_timelinetone.json", encoding="utf-8"))["timeline"][0]["data"]
tone = [[d["date"][:8], round(d["value"], 3)] for d in tone]
seen, heads = set(), []
for a in json.load(open(f"{RAW}/gdelt_artlist.json", encoding="utf-8"))["articles"]:
    title = re.sub(r"\s+", " ", a.get("title", "")).strip()
    key = re.sub(r"[^a-z0-9]", "", title.lower())[:60]
    url = a.get("url", "")
    if not title or key in seen or not url.startswith("https://"): continue       # https links only
    seen.add(key)
    heads.append({"title": title[:160], "domain": a.get("domain", "")[:60], "url": url[:300],
                  "seen": a.get("seendate", ""), "country": a.get("sourcecountry", "")[:40]})
gdelt = {"source": "GDELT DOC 2.0", "fetchedAt": now_ms,
         "query": '(war OR missile OR airstrike OR sanctions OR invasion OR ceasefire OR "strait of hormuz" OR "red sea")',
         "tone": tone, "headlines": heads, "volumeAvailable": False,
         "note": "Volume timeline was rate-limited when fetched; tone and headlines only."}

for name, doc in (("fred", fred), ("calendar", calendar), ("gdelt", gdelt)):
    p = f"{OUT}/{name}.json"
    json.dump(doc, open(p, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    print(f"{name:9} {os.path.getsize(p)/1024:6.1f} KB")
print("FRED obs dates:", {k: v["obs"][-1][0] for k, v in series.items()})
print("calendar events:", len(events), "| headlines:", len(heads), "| tone points:", len(tone))
