// End-to-end test of /api/alert with mocked upstreams (no network, no real LINE).
process.env.ALERT_SECRET = "s3cret"; process.env.LINE_CHANNEL_ACCESS_TOKEN = "tok"; process.env.LINE_TO = "Cgroup"; process.env.TWELVEDATA_API_KEY = "k";
require("./mock-upstream");
const handler = require("../api/alert");
const T = Date.parse("2026-12-04T13:30:00Z");
let ok = 0, fail = [];
const ck = (c, m) => c ? ok++ : fail.push(m);
function call(query, auth = "Bearer s3cret") {
  return new Promise(resolve => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { resolve({ status: this.statusCode, body: JSON.parse(b) }); } };
    handler({ query, headers: auth ? { authorization: auth } : {} }, res);
  });
}
(async () => {
  ck((await call({}, null)).status === 401, "no auth -> 401");
  ck((await call({}, "Bearer wrong")).status === 401, "bad secret -> 401");
  let r = await call({ dry: "1", at: String(T - 90 * 60000) });          ck(r.body.due === 0, "90 min before -> nothing due");
  r = await call({ dry: "1", at: String(T - 30 * 60000) });              ck(r.body.due === 0, "30 min before -> nothing due");
  r = await call({ dry: "1", at: String(T - 55 * 60000) });
  ck(r.body.due === 1, "55 min before -> one grouped message (NFP + unemployment together)");
  const msg = r.body.out && r.body.out[0] && r.body.out[0].text || "";
  console.log("----- message -----\n" + msg + "\n-------------------");
  ck(/NFP/.test(msg) && /อัตราว่างงาน/.test(msg), "both indicators in the message");
  ck(/คาดการณ์ทองวันนี้: [▲▼◆]/.test(msg), "headline has an arrow");
  ck(/สูงกว่าคาด ▼ ทองลง · ต่ำกว่าคาด ▲ ทองขึ้น/.test(msg), "NFP scenario: above forecast = gold down");
  ck(/สูงกว่าคาด ▲ ทองขึ้น · ต่ำกว่าคาด ▼ ทองลง/.test(msg), "unemployment scenario: above forecast = gold up");
  ck(/20:30 น\./.test(msg), "Thai time 20:30 for 13:30 UTC");
  ck(/ไม่ใช่การรับประกัน/.test(msg), "disclaimer present");
  ck(!/undefined|NaN|null/.test(msg), "no undefined/NaN in message");
  r = await call({ at: String(T - 55 * 60000) }); // real send (dry not set) uses real Date.now -> out of window
  ck(r.body.due === 0, "live run uses the real clock (not the test clock)");
  // simulate the live path by faking Date.now
  const real = Date.now; Date.now = () => T - 55 * 60000;
  r = await call({}); ck(r.body.out && r.body.out[0].result === "sent", "first live run sends: " + JSON.stringify(r.body));
  Date.now = () => T - 50 * 60000;
  r = await call({}); ck(r.body.out && r.body.out[0].result === "already sent", "repeat run is de-duplicated by retry key: " + JSON.stringify(r.body));
  Date.now = real;
  ck(global.__LINE.sent.length === 1, "exactly one LINE push: " + global.__LINE.sent.length);
  r = await call({ test: "1" }); ck(r.status === 200 && r.body.line.ok, "test message sends");
  console.log("ok", ok, "fail", fail.length); fail.forEach(f => console.log(" FAIL", f)); process.exit(fail.length ? 1 : 0);
})();
