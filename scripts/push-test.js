// Phone-push plumbing: validation, device store, Upstash command shapes, dead-device cleanup, once-per-release.
const { spawnSync } = require("child_process");
const path = require("path");
const root = path.join(__dirname, "..");
let ok = 0, fail = [];
const ck = (c, m) => c ? ok++ : fail.push(m);
function child(code, env) {
  const r = spawnSync(process.execPath, ["-e", code], { cwd: root, env: Object.assign({}, process.env, env), encoding: "utf8" });
  if (r.status !== 0) throw new Error("child failed: " + r.stderr.slice(0, 300));
  return JSON.parse(r.stdout.trim().split("\n").pop());
}
// 1) no store configured: the server must say so, not pretend
const noStore = child(`const P=require("./lib/push");console.log(JSON.stringify({can:P.canStore(),persistent:P.persistent}))`,
  { PUSH_MEMORY_STORE: "", UPSTASH_REDIS_REST_URL: "", UPSTASH_REDIS_REST_TOKEN: "" });
ck(noStore.can === false && noStore.persistent === false, "no store configured -> canStore false");

// 2) Upstash REST: right commands, device list parsed, once() uses SET NX
const up = child(`
const calls=[]; const store={}; const seen={n:0};
global.fetch=async(u,o)=>{const cmd=JSON.parse(o.body); calls.push(cmd); const [c,...a]=cmd;
  if(c==="HSET"){store[a[0]+"|"+a[1]]=a[2];return new Response(JSON.stringify({result:1}))}
  if(c==="HGETALL"){const out=[];for(const k of Object.keys(store)){const [h,f]=k.split("|");if(h===a[0])out.push(f,store[k]);}return new Response(JSON.stringify({result:out}))}
  if(c==="HDEL"){delete store[a[0]+"|"+a[1]];return new Response(JSON.stringify({result:1}))}
  if(c==="SET"){seen.n++;return new Response(JSON.stringify({result: seen.n===1?"OK":null}))}
  return new Response(JSON.stringify({error:"unknown"}),{status:400}); };
const P=require("./lib/push");
(async()=>{ await P.add({endpoint:"https://a.example/1",keys:{p256dh:"x",auth:"y"}});
 const list=await P.all(); const o1=await P.once("k1"); const o2=await P.once("k1");
 await P.drop(list[0].id);
 console.log(JSON.stringify({cmds:calls.map(c=>c[0]),n:list.length,first:list[0].sub.endpoint,o1,o2,after:(await P.all()).length}));
})().catch(e=>{console.error(e.message);process.exit(1)});`,
  { UPSTASH_REDIS_REST_URL: "https://up.example", UPSTASH_REDIS_REST_TOKEN: "t", PUSH_MEMORY_STORE: "" });
ck(["HSET","HGETALL","SET","SET","HDEL"].every(c => up.cmds.includes(c)), "Upstash commands used: " + up.cmds.join(","));
ck(up.n === 1 && up.first === "https://a.example/1", "device list read back from HGETALL");
ck(up.o1 === true && up.o2 === false, "once() true then false");
ck(up.after === 0, "drop removes the device");

// 3) API validation + memory store path
process.env.PUSH_MEMORY_STORE = "1";
const P = require("../lib/push");
const handler = require("../api/push-subscribe");
const call = (method, body) => new Promise(r => {
  const res = { statusCode: 200, setHeader() {}, end(b) { r({ s: this.statusCode, b: JSON.parse(b) }); } };
  handler({ method, body }, res);
});
const good = { endpoint: "https://fcm.example/ok", keys: { p256dh: "BPk", auth: "aa" } };
(async () => {
  ck((await call("GET")).s === 405, "GET refused");
  ck((await call("POST", JSON.stringify({ endpoint: "http://x.example", keys: { p256dh: "a", auth: "b" } }))).s === 400, "non-https endpoint refused");
  ck((await call("POST", JSON.stringify({ endpoint: "https://x.example" }))).s === 400, "missing keys refused");
  ck((await call("POST", "not json")).s === 400, "bad JSON refused");
  ck((await call("POST", JSON.stringify(good))).s === 200, "valid subscription stored");
  await call("POST", JSON.stringify(good));
  ck((await P.all()).length === 1, "same device twice = one subscription");
  await P.add({ endpoint: "https://dead.example/x", keys: { p256dh: "a", auth: "b" } });
  P._setSender(async (sub) => {
    if (sub.endpoint.includes("dead")) { const e = new Error("gone"); e.statusCode = 410; throw e; }
  });
  const r = await P.sendAll({ title: "t", body: "b" });
  ck(r.total === 2 && r.sent === 1 && r.gone === 1, "sendAll counts sent and gone: " + JSON.stringify(r));
  ck((await P.all()).length === 1, "gone device removed");
  ck((await P.once("z")) === true && (await P.once("z")) === false, "memory once() fires once");
  console.log("ok", ok, "fail", fail.length);
  fail.forEach(f => console.log(" FAIL", f));
  process.exit(fail.length ? 1 : 0);
})();
