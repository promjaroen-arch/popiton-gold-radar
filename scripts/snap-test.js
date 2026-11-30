// GDELT snapshot resilience: normal, headlines fail, tone fails, hang until timeout, everything fails.
process.env.SNAP_GAP_MS = "10"; process.env.SNAP_TIMEOUT_MS = "300";
const fs = require("fs"), path = require("path");
const seed = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "public", "data", "gdelt.json"), "utf8"));
let mode = { tone: "ok", art: "ok", seed: "ok" };
const tone = { timeline: [{ data: [{ date: "20261130T010000Z", value: -2.5 }, { date: "20261130T020000Z", value: -2.7 }] }] };
const art = { articles: [{ title: "Fresh headline one", url: "https://example.com/1", domain: "example.com", seendate: "20261130T013000Z", sourcecountry: "US" },
                         { title: "Insecure link", url: "http://example.com/2" }] };
const hang = (opts) => new Promise((_, rej) => { opts.signal.addEventListener("abort", () => rej(new Error("aborted"))); });
global.fetch = async (u, opts = {}) => {
  const s = String(u);
  if (s.includes("/data/gdelt.json")) return mode.seed === "ok" ? new Response(JSON.stringify(seed), { status: 200 }) : new Response("no", { status: 404 });
  if (s.includes("gdeltproject")) {
    const m = s.includes("timelinetone") ? mode.tone : mode.art;
    if (m === "hang") return hang(opts);
    if (m === "429") return new Response("Please limit requests to one every 5 seconds", { status: 429 });
    return new Response(JSON.stringify(s.includes("timelinetone") ? tone : art), { status: 200 });
  }
  return new Response("{}", { status: 404 });
};
const handler = require("../api/snap");
const call = () => new Promise(r => {
  const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { r({ s: this.statusCode, h: this.headers, b: b ? (b[0] === "{" ? JSON.parse(b) : b) : null }); } };
  handler({ query: { name: "gdelt" }, headers: { host: "app.example", "x-forwarded-proto": "https" } }, res);
});
let ok = 0, fail = []; const ck = (c, m) => c ? ok++ : fail.push(m);
(async () => {
  let r = await call();
  ck(r.s === 200 && r.b.headlines.length === 1 && r.b.headlines[0].title === "Fresh headline one" && !r.b.headStale, "normal: fresh headlines, not stale");
  ck(/s-maxage=1800/.test(r.h["Cache-Control"]), "normal: cached 30 min: " + r.h["Cache-Control"]);
  ck(r.b.tone.length === 2 && r.b.__ttl === undefined, "normal: tone present, internal field removed");
  mode = { tone: "ok", art: "429", seed: "ok" };
  r = await call();
  ck(r.s === 200 && r.b.headStale === true && r.b.headlines.length > 0, "headlines refused (429): older headlines served and flagged");
  ck(r.b.headlines[0].title === "Fresh headline one", "uses the last good headlines from this instance first");
  ck(/s-maxage=120\b/.test(r.h["Cache-Control"]), "stale result cached only 2 min so it recovers: " + r.h["Cache-Control"]);
  mode = { tone: "429", art: "ok", seed: "ok" };
  r = await call();
  ck(r.s === 200 && r.b.tone.length === 2 && r.b.headlines[0].title === "Fresh headline one" && !r.b.headStale, "tone fails: last good tone reused, headlines fresh");
  mode = { tone: "hang", art: "hang", seed: "ok" };
  const t0 = Date.now(); r = await call(); const ms = Date.now() - t0;
  ck(r.s === 200 && ms < 3000, "GDELT hangs: aborted by timeout and still answers in " + ms + " ms");
  ck(r.b.fetchedAt < Date.now() - 1000, "fallback is not stamped as fresh: fetchedAt " + new Date(r.b.fetchedAt).toISOString());
  ck(r.b.headStale === true && r.b.tone.length === 2, "hang: falls back to saved parts");
  // a brand-new instance with no history and no seed: nothing to show -> redirect to the bundled file
  delete require.cache[require.resolve("../api/snap")];
  const handler2 = require("../api/snap");
  mode = { tone: "429", art: "429", seed: "bad" };
  r = await new Promise(res => { const rs = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; }, end() { res({ s: this.statusCode, loc: this.headers.Location }); } };
    handler2({ query: { name: "gdelt" }, headers: { host: "app.example" } }, rs); });
  ck(r.s === 307 && r.loc === "/data/gdelt.json", "nothing at all: redirects to the bundled copy: " + JSON.stringify(r));
  // fresh instance, GDELT dead, bundled copy available: served with the bundled copy's own time
  delete require.cache[require.resolve("../api/snap")];
  const handler3 = require("../api/snap");
  mode = { tone: "429", art: "429", seed: "ok" };
  r = await new Promise(res => { const rs = { statusCode: 200, headers: {}, setHeader() {}, end(b) { res({ s: this.statusCode, b: JSON.parse(b) }); } };
    handler3({ query: { name: "gdelt" }, headers: { host: "app.example" } }, rs); });
  ck(r.s === 200 && r.b.headStale === true && r.b.fetchedAt === seed.fetchedAt, "bundled copy keeps its own fetchedAt (" + r.b.fetchedAt + " vs " + seed.fetchedAt + ")");
  console.log("ok", ok, "fail", fail.length); fail.forEach(f => console.log(" FAIL", f)); process.exit(fail.length ? 1 : 0);
})();
