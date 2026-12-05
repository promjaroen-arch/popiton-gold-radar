// Official-source news: central bank / statistics agencies' own RSS feeds (no API key, no quota).
// GET /api/feeds  ->  { fetchedAt, items:[{src,title,link,ts}], sources:[{id,name,ok,n,url|err}] }
const { send, getText } = require("../lib/send");

// each source lists candidate URLs; the first one that answers with items wins
const SOURCES = [
  { id: "fed", name: "Federal Reserve", urls: ["https://www.federalreserve.gov/feeds/press_monetary.xml", "https://www.federalreserve.gov/feeds/press_all.xml"] },
  { id: "bls", name: "BLS (US Labor Statistics)", urls: ["https://www.bls.gov/feed/bls_latest.rss", "https://www.bls.gov/feed/cpi.rss"] },
  { id: "bea", name: "BEA (US Economic Analysis)", urls: ["https://apps.bea.gov/rss/rss.xml", "https://www.bea.gov/news/rss.xml"] },
  { id: "treasury", name: "US Treasury", urls: ["https://home.treasury.gov/news/press-releases/feed", "https://home.treasury.gov/rss/press-releases"] },
  { id: "eia", name: "EIA (US Energy)", urls: ["https://www.eia.gov/rss/todayinenergy.xml", "https://www.eia.gov/rss/press_room.xml"] },
  { id: "ecb", name: "ECB", urls: ["https://www.ecb.europa.eu/rss/press.html", "https://www.ecb.europa.eu/rss/fxref-usd.html"] },
  { id: "imf", name: "IMF", urls: ["https://www.imf.org/en/News/rss?language=eng", "https://www.imf.org/external/rss/feeds.aspx?category=WHATSNEW"] },
  { id: "wgc", name: "World Gold Council", urls: ["https://www.gold.org/goldhub/rss", "https://www.gold.org/rss.xml", "https://www.gold.org/news-and-events/rss"] }
];

// keep only items that can move gold; each source's feed also carries speeches, explainers and corporate pages
const KEEP = {
  fed: () => true,                                                    // monetary-policy releases only (feed is already filtered)
  bea: t => /GDP|personal income|outlays|PCE|trade in goods|price/i.test(t),
  bls: t => /consumer price|employment situation|producer price|unemployment|jobs|inflation|CPI/i.test(t),
  eia: t => /crude|oil|petroleum|gasoline|opec|chokepoint|refiner|price/i.test(t),
  ecb: (t, l) => /\/press\/pr\//.test(l) || /interest rate|monetary policy|inflation/i.test(t),
  wgc: (t, l) => /central bank|demand trends|gold demand|etf|investment|price|outlook|reserves/i.test(t + " " + l)
};
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function clean(s) {
  return String(s || "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e) => {
      if (e[0] === "#") { const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return n > 31 && n < 65535 ? String.fromCharCode(n) : " "; }
      return ENT[e.toLowerCase()] || m;
    })
    .replace(/\s+/g, " ").trim();
}
function tag(block, name) {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? m[1] : "";
}
function parse(xml) {
  const out = [];
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/gi) || [];
  blocks.forEach(b => {
    const title = clean(tag(b, "title"));
    let link = clean(tag(b, "link"));
    if (!link) { const h = b.match(/<link[^>]*href=["']([^"']+)["']/i); link = h ? h[1] : ""; }
    const d = clean(tag(b, "pubDate") || tag(b, "dc:date") || tag(b, "published") || tag(b, "updated"));
    const ts = Date.parse(d);
    if (!title || !/^https?:\/\//i.test(link) || !isFinite(ts)) return;
    out.push({ title: title.slice(0, 220), link, ts });
  });
  return out;
}

module.exports = async (req, res) => {
  const t0 = Date.now();
  const sources = [];
  const items = [];
  await Promise.all(SOURCES.map(async s => {
    const tried = [];
    for (const url of s.urls) {
      try {
        const r = await getText(url, 9000);
        if (!r.ok) { tried.push(`${new URL(url).pathname} HTTP ${r.status}`); continue; }
        const list = parse(r.text);
        if (!list.length) { tried.push(`${new URL(url).pathname} no items`); continue; }
        list.filter(i => (KEEP[s.id] || (() => true))(i.title, i.link)).sort((a, b) => b.ts - a.ts).slice(0, 8).forEach(i => items.push({ src: s.id, srcName: s.name, ...i }));
        sources.push({ id: s.id, name: s.name, ok: true, n: items.filter(i => i.src === s.id).length, url });
        return;
      } catch (e) { tried.push(`${new URL(url).pathname} ${String(e && e.name || e).slice(0, 30)}`); }
    }
    sources.push({ id: s.id, name: s.name, ok: false, err: tried.join("; ") });
  }));
  items.sort((a, b) => b.ts - a.ts);
  send(res, 200, { fetchedAt: Date.now(), ms: Date.now() - t0, items: items.slice(0, 60), sources }, 600);
};
module.exports.parse = parse;
