import csv, json, time
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
SYD = ZoneInfo("Australia/Sydney")
bars = {}   # bar START (UTC epoch s) -> (o,h,l,c)
for r in csv.DictReader(open("raw/xau15_all.csv")):
    t = datetime.strptime(r["datetime"], "%Y-%m-%d %H:%M:%S").replace(tzinfo=SYD).astimezone(timezone.utc)
    bars[int(t.timestamp())] = tuple(float(r[k]) for k in ("open","high","low","close"))

def utc(s): return int(datetime.strptime(s, "%Y-%m-%d %H:%M").replace(tzinfo=timezone.utc).timestamp())
def close_ending(t):   # price at instant t = close of the bar that ENDS at t
    for k in (0, 900, -900):   # tolerate one missing bar
        b = bars.get(t - 900 + k)
        if b: return b[3]
    return None
def px(T):
    out = {"pre": close_ending(T), "p15": close_ending(T+900), "p60": close_ending(T+3600), "p240": close_ending(T+14400)}
    b0 = bars.get(T)
    out["rng15"] = round((b0[1]-b0[2])/b0[0]*100, 3) if b0 else None
    if b0: out["hi15"], out["lo15"] = b0[1], b0[2]
    return {k: (round(v,2) if isinstance(v,float) and k!="rng15" else v) for k,v in out.items()}

N="nowflation.com"; V="vectorialdata.com"; CN="CNBC"; INV="Investing.com"; MT="Metatrader calendar"
R = []
def add(ev, name, when, unit, dp, actual, forecast, previous=None, fcSrc="", conf="web", note="", actTxt="", fcTxt=""):
    T = utc(when)
    R.append(dict(id=f"{ev}-{when[:10]}", ev=ev, name=name, tMs=T*1000, unit=unit, dp=dp, actual=actual, forecast=forecast,
                  previous=previous, fcSrc=fcSrc, conf=conf, note=note, actTxt=actTxt, fcTxt=fcTxt, px=px(T)))

# --- NFP (K) ---
add("nfp","NFP (ก.ค.)","2026-08-07 12:30","K",0,-23,80,None,"nowflation.com (actual: Benzinga)","web","ไม่พบแหล่งหลักของรอบนี้ — ใช้ตัวเลขจากเว็บรวบรวม 2 แห่ง ควรตรวจซ้ำ")
add("nfp","NFP (ส.ค.)","2026-09-04 12:30","K",0,162,55,None,"vectorialdata.com · bitcoinethereumnews.com (ช่วง 53–56K)","web","ต่อมาปรับลงเป็น 133K (hrstak.com)")
add("nfp","NFP (ก.ย.)","2026-10-02 12:30","K",0,29,84,None,"CNBC (Dow Jones) · nowflation ให้ 90K","web","ค่าคาดการณ์ต่างกันตามแหล่ง 84–90K")
add("nfp","NFP (ต.ค.)","2026-11-06 13:30","K",0,165,62,None,"CNBC · verifiedinvesting (ช่วง 59–65K)","web","ประกาศ 13:30 UTC เพราะสหรัฐหมดเวลาออมแสงแล้ว")
# --- Unemployment ---
add("unem","อัตราว่างงาน (ก.ค.)","2026-08-07 12:30","%",1,4.1,None,None,"","none","ไม่พบค่าคาดการณ์ของรอบนี้")
add("unem","อัตราว่างงาน (ส.ค.)","2026-09-04 12:30","%",1,4.1,4.1,None,"vectorialdata.com","web","")
add("unem","อัตราว่างงาน (ก.ย.)","2026-10-02 12:30","%",1,4.2,4.1,4.1,"CNBC (Dow Jones)","web","")
add("unem","อัตราว่างงาน (ต.ค.)","2026-11-06 13:30","%",1,4.1,4.2,4.2,"CNBC","web","")
# --- CPI m/m ---
add("cpi","CPI m/m (ส.ค.)","2026-09-11 12:30","% MoM",1,0.4,0.4,0.1,"Investing.com","web","")
add("cpi","CPI m/m (ก.ย.)","2026-10-14 12:30","% MoM",1,0.6,0.6,0.4,"Investing.com","web","")
add("cpi","CPI m/m (ต.ค.)","2026-11-10 13:30","% MoM",1,0.4,0.3,0.6,"Investing.com · Metatrader ให้ 0.5","conflict","ค่าคาดสองแหล่งไม่ตรงกัน (0.3 vs 0.5) · Core CPI ออก 0.3 สูงกว่าคาด 0.2")
# --- Core PCE ---
add("pce","Core PCE m/m (ก.ย.)","2026-10-29 12:30","% MoM",1,0.3,0.3,0.3,"Investing.com · bit-stat","web","กราฟทองแทบไม่ขยับตอนประกาศ (ตรงกับค่าตามคาด)")
add("pce","Core PCE y/y (ต.ค.)","2026-11-25 13:30","% YoY",1,3.3,3.2,None,"Investing.com (y/y เท่านั้น ไม่พบค่าคาด m/m ที่เชื่อถือได้)","web","สัปดาห์ก่อนวันขอบคุณพระเจ้า สภาพคล่องบาง")
# --- FOMC (expected policy change in pp = market-implied probability x 25bp) ---
add("fomc","FOMC (ก.ค.)","2026-07-29 18:00","pp",2,0.0,0.08,None,"CME FedWatch ผ่าน CNBC (โอกาสขึ้นดอกเบี้ย ~1 ใน 3)","market","คงดอกเบี้ย 3.50–3.75% มติ 9–3 (3 เสียงขอขึ้น)",
    "คงดอกเบี้ย (9–3)","ตลาดให้โอกาสขึ้น ~33%")
add("fomc","FOMC (ก.ย.)","2026-09-16 18:00","pp",2,0.25,0.15,None,"CME FedWatch (โอกาสขึ้น ~57–66% ก่อนประชุม)","market","ขึ้น 25bp เป็น 3.75–4.00% เอกฉันท์ · วันที่ประชุมแต่ละแหล่งเขียน 15–16 / 16–17 ก.ย. แต่ราคากระโดดที่ 18:00 UTC วันที่ 16",
    "ขึ้น 0.25pp","ตลาดให้โอกาสขึ้น ~60%")
add("fomc","FOMC (ต.ค.)","2026-10-28 18:00","pp",2,0.0,0.02,None,"CME FedWatch ผ่าน CNBC (โอกาสขึ้น <10%)","market","คงดอกเบี้ย · Hammack กับ Cook ขอขึ้น 25bp",
    "คงดอกเบี้ย","ตลาดให้โอกาสขึ้น <10%")

doc = dict(
  fetchedAt=int(time.time()*1000),
  source="รวบรวมโดย Claude: ค่าจริง/ค่าคาดการณ์จากเว็บ (ระบุแหล่งในแต่ละรอบ) · ราคาทอง XAU/USD 15 นาทีจาก Twelve Data",
  priceNote="เวลาแท่งราคาของ Twelve Data เป็นเวลาซิดนีย์ ถูกแปลงเป็น UTC แล้ว · ก่อน = ราคาปิดแท่งที่จบตรงเวลาประกาศ · +15 น./+60 น./+4 ชม. = ราคาปิด ณ เวลานั้น",
  caveat="ค่าคาดการณ์ย้อนหลังหามาจากการค้นเว็บ ไม่ใช่ฟีดทางการ ต่างแหล่งอาจต่างกัน · FOMC ใช้โอกาสขึ้นดอกเบี้ยที่ตลาดให้ ไม่ใช่ consensus ตัวเลข",
  rounds=R)
json.dump(doc, open("snap/releases.json","w"), ensure_ascii=False, separators=(",",":"))
print(len(R), "rounds,", len(json.dumps(doc,ensure_ascii=False)), "bytes")
for r in R:
    p=r["px"]
    if p["pre"] is None or p["p15"] is None: print(r["id"],"MISSING",p); continue
    m15=(p["p15"]/p["pre"]-1)*100; m60=(p["p60"]/p["pre"]-1)*100 if p["p60"] else float('nan'); m240=(p["p240"]/p["pre"]-1)*100 if p["p240"] else float('nan')
    print(f'{r["id"]:18} pre {p["pre"]:8.2f} 15m {m15:+.2f}% 60m {m60:+.2f}% 4h {m240:+.2f}% rng15 {p["rng15"]}')
