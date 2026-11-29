// LINE webhook, used once to learn the group ID: type "id" in the group and the bot replies with it.
const crypto = require("crypto");
const { send } = require("../lib/send");

function rawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; req.on("data", c => chunks.push(c)); req.on("end", () => resolve(Buffer.concat(chunks))); req.on("error", reject);
  });
}
module.exports = async (req, res) => {
  if (req.method !== "POST") return send(res, 200, { ok: true });
  const secret = process.env.LINE_CHANNEL_SECRET, token = process.env.LINE_CHANNEL_ACCESS_TOKEN;
  if (!secret || !token) return send(res, 503, { error: "LINE env not set" });
  const body = await rawBody(req);
  const sig = crypto.createHmac("sha256", secret).update(body).digest("base64");
  const got = String(req.headers["x-line-signature"] || "");
  if (sig.length !== got.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(got))) return send(res, 401, { error: "bad signature" });
  let data; try { data = JSON.parse(body.toString("utf8")); } catch (e) { return send(res, 400, { error: "bad json" }); }
  for (const ev of data.events || []) {
    if (ev.type !== "message" || !ev.message || ev.message.type !== "text" || !ev.replyToken) continue;
    if (String(ev.message.text).trim().toLowerCase() !== "id") continue;
    const s = ev.source || {};
    const id = s.groupId || s.roomId || s.userId || "(ไม่พบ ID)";
    const kind = s.groupId ? "Group ID" : s.roomId ? "Room ID" : "User ID";
    await fetch("https://api.line.me/v2/bot/message/reply", { method: "POST",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + token },
      body: JSON.stringify({ replyToken: ev.replyToken, messages: [{ type: "text", text: kind + ":\n" + id + "\n\nนำค่านี้ไปใส่ LINE_TO บน Vercel" }] }) });
  }
  send(res, 200, { ok: true });
};
