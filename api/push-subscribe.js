// Saves one browser's push subscription. It stores only the subscription object (no secrets).
const { send, readBody } = require("../lib/send");
const P = require("../lib/push");
module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 405, { error: "ใช้ POST" });
  let s;
  try { s = JSON.parse(await readBody(req)); } catch (e) { return send(res, 400, { error: "ข้อมูลไม่ถูกต้อง" }); }
  const ep = s && s.endpoint, k = (s && s.keys) || {};
  if (typeof ep !== "string" || ep.length > 2048 || ep.indexOf("https://") !== 0) return send(res, 400, { error: "endpoint ไม่ถูกต้อง" });
  if (typeof k.p256dh !== "string" || typeof k.auth !== "string" || k.p256dh.length > 200 || k.auth.length > 100)
    return send(res, 400, { error: "keys ไม่ถูกต้อง" });
  try {
    const r = await P.add({ endpoint: ep, keys: { p256dh: k.p256dh, auth: k.auth } });
    if (!r.ok) return send(res, 503, { error: r.error });
    send(res, 200, { ok: true, persistent: P.persistent });
  } catch (e) { send(res, 502, { error: "บันทึกไม่สำเร็จ ลองใหม่อีกครั้ง" }); }
};
