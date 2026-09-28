// M1-W7: 稳浪影子引擎 — 每日算稳浪信号 + 影子净值 (不执行, 影子台账)
// 稳浪 v2.3 简化执行语义: 3确认入场 / X-1(X-2')出场 / vol_target 仓位
const fs = require("fs"), path = require("path");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const COSTS = require("./costs.js");
const FEE_B = COSTS.FEE, SLIP_S = COSTS.SLIP, FEE_S = COSTS.FEE;
// R1修正(2026-09-24实证): 旧 FEE_S=COSTS.SLIP 把滑点冒充手续费(卖端佣金10倍)且买端漏滑点，
// 净差约0.005pp/往返；现买佣金FEE_B/买滑点SLIP_S/卖滑点SLIP_S/卖佣金FEE_S与bt口径一致。
const DIST_F = process.env.MTQ_DIST_FLOOR ? parseFloat(process.env.MTQ_DIST_FLOOR) : COSTS.DIST_FLOOR; // 敏感性扫描覆盖, 默认单源值
const k = real["sh510300_qfq"];
const c = k.map(r => r.c), o = k.map(r => r.o), h = k.map(r => r.h), l = k.map(r => r.l);
const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i-199, i+1).reduce((a,b)=>a+b,0)/200);
const slope = ma200.map((m, i) => i < 220 || ma200[i-20] == null ? null : m > ma200[i-20]);
const mom20 = c.map((v, i) => i < 20 ? null : v/c[i-20] - 1);
const r = c.map((v, i) => i ? v/c[i-1] - 1 : 0);
const vol20 = r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(Math.max(0,i-19), i+1).reduce((a,b)=>a+b*b,0)/Math.min(i,20)) * Math.sqrt(244));
const tr = k.map((row, i) => i ? Math.max(row.h-row.l, Math.abs(row.h-c[i-1]), Math.abs(row.l-c[i-1])) : row.h-row.l);
const atr = tr.map((_, i) => i < 14 ? null : tr.slice(i-13, i+1).reduce((a,b)=>a+b,0)/14);
let cash = 1_000_000, qty = 0, entry = 0, stop = 0;
let shadowEvents = 0;
const eq = {};
const FD = "2026-09-22";
let fwdEvents = 0;
for (let i = 260; i < c.length; i++) {
  if (qty > 0) {
    let px = null;
    if (o[i] <= stop) px = o[i] * (1 - SLIP_S);
    else if (l[i] <= stop) px = stop * (1 - SLIP_S);
    // R1c修正: MA破位用收盘信号只能下根开盘成交(t+1, 与bt惯例一致); 旧代码用当日开盘=前视(偏置+9.5pp实测)
    else if ((c[i] < ma200[i] || mom20[i] < -0.05) && i + 1 < c.length) px = o[i + 1] * (1 - SLIP_S);
    if (px != null) { cash += qty * px * (1 - FEE_S); qty = 0; shadowEvents++; if (k[i].d >= FD) fwdEvents++; }
  } else {
    const gateOK = c[i] > ma200[i] && slope[i] === true && mom20[i] > 0;
    if (gateOK && i < c.length - 1) {
      const stopDist = Math.max(2 * atr[i], DIST_F * c[i]); // 注(2026-09-28 用户圈加注维持): 影子研究用途保留地板口径, 与引擎对照时声明
      const w = Math.min(0.40, 0.18 / Math.max(vol20[i] || 0.05, 0.05), 0.01 / (stopDist / c[i]));
      const epx = o[i + 1] * (1 + SLIP_S);   // R1a修正: 买入价含滑点(旧漏0.05%), 与bt entry=o*(1+slip)同口径
      qty = Math.floor((w * cash) / (epx * (1 + FEE_B)) / 100) * 100;
      if (qty >= 100) { cash -= qty * epx * (1 + FEE_B); entry = epx; stop = entry - stopDist; shadowEvents++; if (k[i].d >= FD) fwdEvents++; }
      else qty = 0;
    }
  }
  eq[k[i].d] = cash + qty * c[i];
}
const eqs = Object.values(eq);
const fkeys = Object.keys(eq).filter(d => d >= FD);
const fvals = fkeys.map(d => eq[d]);
let fpeak = -1e18, fmdd = 0;
for (const v of fvals) { fpeak = Math.max(fpeak, v); fmdd = Math.min(fmdd, v / fpeak - 1); }
const out = { strategy: "wenlang_v23_shadow", started: k[260].d, events: shadowEvents,
  nav_last: +eqs[eqs.length - 1].toFixed(2), total_return: +(eqs[eqs.length-1]/1e6 - 1).toFixed(4),
  eq_days: eqs.length, forward_started: FD, forward_days: fvals.length, forward_events: fwdEvents, forward_return: fvals.length ? +(fvals[fvals.length - 1] / fvals[0] - 1).toFixed(4) : 0, forward_mdd: +fmdd.toFixed(4), note: "影子台账 · 不执行 · M2 供议会对照" };
fs.writeFileSync(path.join(__dirname, "shadow_wenlang.json"), JSON.stringify(out, null, 2));
console.log("[shadow] events=" + shadowEvents + " return=" + (out.total_return*100).toFixed(2) + "% (12.3yr shadow)");
