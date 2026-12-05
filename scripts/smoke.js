// Browser smoke test against the local server (run after scripts/local-server.js is up)
const { chromium } = require("playwright");
(async () => {
  const b = await chromium.launch(); let fail = [], ok = 0; const ck = (c, m) => c ? ok++ : fail.push(m);
  for (const w of [1280, 390]) {
    const p = await (await b.newContext({ viewport: { width: w, height: 900 } })).newPage(); const errs = [];
    p.on("pageerror", e => errs.push(e.message));
    p.on("console", m => { if (m.type() === "error" && !/Failed to load resource|fonts/.test(m.text())) errs.push(m.text().slice(0, 160)); });
    await p.goto("http://localhost:" + (process.env.PORT || 3111) + "/");
    await p.waitForTimeout(9000);
    for (const t of ["overview", "factors", "events", "geo", "history", "learn", "sources"]) {
      await p.click("#tab-" + t); await p.waitForTimeout(250);
      ck((await p.$eval("#p-" + t, e => e.innerText.trim().length)) > 40, w + " tab empty: " + t);
    }
    await p.click("#tab-history");
    const cards = await p.$$eval("#hist-rel .rel-card", e => e.length); ck(cards === 6, w + " release cards " + cards);
    await p.click("#hist-rel .rel-more"); await p.waitForTimeout(200);
    const all = await p.$$eval("#hist-rel .rel-card", e => e.length); ck(all === 16, w + " all release cards " + all);
    await p.click("#tab-sources");
    const src = await p.$eval("#p-sources", e => e.innerText);
    ck(/FRED/.test(src) && /ForexFactory/.test(src), w + " sources mention snapshots");
    ck(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, w + " h-overflow");
    ck(!errs.length, w + " errors: " + errs.join(" | "));
    if (w === 1280) { await p.click("#tab-overview"); await p.screenshot({ path: "/tmp/smoke-overview.png" }); await p.click("#tab-sources"); await p.screenshot({ path: "/tmp/smoke-sources.png" }); }
  }
  console.log("ok", ok, "fail", fail.length); fail.forEach(f => console.log(" FAIL", f)); await b.close();
})();
