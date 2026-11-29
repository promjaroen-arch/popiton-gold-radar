/* Phone notifications (Web Push). Only on the Vercel site; claude.ai previews have no server to send from. */
(function () {
  "use strict";
  var PUB = "BNux6l_48DhA9Kh34v_cwkrupZiG0dO2ODdFZnBuBaidSo_DNaE1jEaCcV70UgaO-1WyC0XAtnu_gm4EH2gtRvw";
  var btn = document.getElementById("push-btn");
  if (!btn) return;
  var host = location.hostname;
  if (!(/\.vercel\.app$/.test(host) || host === "localhost")) return;
  var ua = navigator.userAgent || "";
  var isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  var standalone = (window.matchMedia && matchMedia("(display-mode: standalone)").matches) || navigator.standalone === true;
  var supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  if (!supported && !(isIOS && !standalone)) return;   // nothing to offer on this device
  btn.hidden = false;

  function b64(s) {
    var p = "=".repeat((4 - s.length % 4) % 4), raw = atob((s + p).replace(/-/g, "+").replace(/_/g, "/"));
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  function refresh() {
    if (!supported) { btn.textContent = "แจ้งเตือนมือถือ"; return; }
    navigator.serviceWorker.getRegistration("/").then(function (reg) {
      return reg ? reg.pushManager.getSubscription() : null;
    }).then(function (sub) {
      btn.textContent = sub ? "แจ้งเตือนมือถือ: เปิดอยู่" : "เปิดแจ้งเตือนมือถือ";
    }, function () { btn.textContent = "เปิดแจ้งเตือนมือถือ"; });
  }
  function say(t, back) { btn.textContent = t; if (back !== false) setTimeout(refresh, 6000); }

  btn.addEventListener("click", function () {
    if (isIOS && !standalone) { say("iPhone: กดแชร์ แล้วเลือก \"เพิ่มไปยังหน้าจอโฮม\" จากนั้นเปิดจากไอคอนนั้น", false); return; }
    if (!supported) { say("เบราว์เซอร์นี้ยังไม่รองรับการแจ้งเตือน"); return; }
    Notification.requestPermission().then(function (perm) {
      if (perm !== "granted") { say("ยังไม่ได้อนุญาตการแจ้งเตือนในเบราว์เซอร์"); return; }
      return navigator.serviceWorker.register("/sw.js", { scope: "/" }).then(function () {
        return navigator.serviceWorker.ready;
      }).then(function (reg) {
        return reg.pushManager.getSubscription().then(function (sub) {
          return sub || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(PUB) });
        });
      }).then(function (sub) {
        return fetch("/api/push-subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) })
          .then(function (r) {
            return r.json().catch(function () { return {}; }).then(function (j) {
              if (!r.ok) { say(j.error || "บันทึกการแจ้งเตือนไม่สำเร็จ"); return; }
              say("เปิดแจ้งเตือนมือถือแล้ว");
            });
          });
      });
    }).catch(function (e) {
      say("เปิดไม่สำเร็จ: " + (e && e.message ? String(e.message).slice(0, 60) : "ลองใหม่อีกครั้ง"));
    });
  });
  refresh();
})();
