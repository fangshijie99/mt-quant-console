/* ⚠ legacy：§8 实测档案的复现脚本（非生产链、无调用者）。移入 legacy/ 只为整理主目录，保留可复算性。
   第三轮：组合层（共享账户）+ 跌停口径在险 + 风险/敞口旋钮扫描 + 去重叠显著性复检 */
const B = require("../bt.js");
const COSTS = require("../costs.js");
const { base, summarize, f, PREP, RAW, LIMIT } = B;

function gateFn(g) {
  if (g === "ma200+slope") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
  return () => true;
}
/* 组合回测：多标的共享权益，每标的最多 1 仓，每仓 1R；跌停口径在险逐日记录 */
function pf(keys, cfg) {
  const G = gateFn(cfg.gate);
  const idx = PREP[keys[0]].d;
  const maps = keys.map(k => new Map(PREP[k].rows.map(r => [r.d, r])));
  const dpos = keys.map(k => new Map(PREP[k].d.map((d, i) => [d, i])));
  let cash = 1e6; const pos = {}; const trades = [], eq = [];
  let gapRviol = 0, stopRmax = 0, gapRmax = 0, timeIn = 0, days = 0;
  for (let i = 0; i < idx.length; i++) {
    const d = idx[i];
    if (d < (cfg.start || "2014-06-03")) continue;
    if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
    const bars = keys.map((k, m) => maps[m].get(d));
    days++;
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b) continue;
      const p = pos[k];
      if (p) {
        const j = dpos[m].get(d) - 1, st = p.stop;
        let ex = null, why = null;
        const lk = COSTS.locked(b.o, b.h, b.l, X.c[j], COSTS.limitFor(k, d));
        if (b.o <= st) { ex = b.o; why = "gap"; } else if (b.l <= st) { ex = st; why = "stop"; }
        if (ex != null && !lk.down) {
          const px = ex * (1 - cfg.slip), net = p.qty * px * (1 - cfg.fee); cash += net;
          trades.push({ k, r: (net - p.qty * p.entry * (1 + cfg.fee)) / (p.qty * p.dist), why, days: j - p.i0 });
          delete pos[k];
        }
        if (pos[k]) {
          const jc = dpos[m].get(d);
          p.hi = Math.max(p.hi, X.c[jc]);
          if (X.atr22[jc] != null) p.stop = Math.max(p.stop, p.hi - cfg.K * X.atr22[jc]);
        }
      }
    }
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b || pos[k]) continue;
      const j = dpos[m].get(d) - 1; if (j < 260) continue;
      const lkE = COSTS.locked(b.o, b.h, b.l, X.c[j], COSTS.limitFor(k, d));
      const hh = cfg.don === 55 ? X.hh55 : X.hh20;
      if (hh[j] == null || X.atr20[j] == null || X.c[j] < hh[j] || !G(X, j) || lkE.up) continue;
      const eqv = cash + Object.keys(pos).reduce((a, kk) => { const bb = maps[keys.indexOf(kk)].get(d); return a + pos[kk].qty * (bb ? bb.c : pos[kk].entry); }, 0);
      const dist = cfg.m * X.atr20[j];
      const z = cfg.zisuan === true ? "always" : cfg.zisuan;
      let sd = dist;
      if (z === "always" || (z === "cond" && dist / X.c[j] >= (cfg.condTh || 0.08))) sd = Math.max(sd, COSTS.limitFor(k, d) * b.o);
      let qty = Math.floor((eqv * cfg.risk / sd) / 100) * 100;
      qty = Math.min(qty, Math.floor((eqv * cfg.cap / b.o) / 100) * 100);
      const entry = b.o * (1 + cfg.slip), cost = qty * entry * (1 + cfg.fee);
      if (qty >= 100 && cost <= cash) {
        cash -= cost; pos[k] = { qty, entry, dist, stop: entry - dist, hi: X.c[j + 1], i0: j + 1 };
        if (COSTS.T0.indexOf(k) >= 0 && !lkE.down) {  // T+0：同日可出（days记0日）
          const st2 = pos[k].stop; let ex2 = null, why2 = null;
          if (b.o <= st2) { ex2 = b.o; why2 = "gap"; } else if (b.l <= st2) { ex2 = st2; why2 = "stop"; }
          if (ex2 != null) { const px2 = ex2 * (1 - cfg.slip), net2 = pos[k].qty * px2 * (1 - cfg.fee); cash += net2; trades.push({ k, r: (net2 - pos[k].qty * pos[k].entry * (1 + cfg.fee)) / (pos[k].qty * pos[k].dist), why: why2, days: 0 }); delete pos[k]; }
        }
      }
    }
    let mv = 0, stopR = 0, gapR = 0;
    for (const kk in pos) {
      const m = keys.indexOf(kk), bb = maps[m].get(d), p = pos[kk];
      const px = bb ? bb.c : p.entry;
      mv += p.qty * px;
      stopR += Math.max(0, p.qty * (px - p.stop)) / 1e6 * 100;
      gapR += p.qty * px * COSTS.limitFor(kk, d) / 1e6 * 100;
    }
    const v = cash + mv;
    if (gapR > 6) gapRviol++;
    stopRmax = Math.max(stopRmax, stopR); gapRmax = Math.max(gapRmax, gapR);
    if (mv > 0) timeIn++;
    eq.push({ d, v, exp: mv / v, gapR, stopR });
  }
  const e = eq, dr = [];
  for (let i = 1; i < e.length; i++) dr.push(e[i].v / e[i - 1].v - 1);
  let pk = -1e18, dd = 0; for (const p of e) { pk = Math.max(pk, p.v); dd = Math.min(dd, p.v / pk - 1); }
  const yrs = e.length / 244, tot = e[e.length - 1].v / e[0].v - 1, cagr = Math.pow(1 + tot, 1 / yrs) - 1;
  const mu = dr.reduce((a, b) => a + b, 0) / dr.length, sd2 = Math.sqrt(dr.reduce((a, b) => a + (b - mu) ** 2, 0) / (dr.length - 1));
  const R = trades.map(t => t.r), mR = R.reduce((a, b) => a + b, 0) / (R.length || 1);
  const sR = Math.sqrt(R.reduce((a, b) => a + (b - mR) ** 2, 0) / (R.length - 1));
  return { cagr, dd, vol: sd2 * Math.sqrt(244), sh: (cagr - 0.015) / (sd2 * Math.sqrt(244)), n: trades.length, perYr: trades.length / yrs,
    E: mR, sd: sR, t: mR / (sR / Math.sqrt(R.length)), win: R.filter(x => x > 0).length / R.length,
    avgExp: e.reduce((a, p) => a + p.exp, 0) / e.length, maxExp: Math.max(...e.map(p => p.exp)),
    gapRmax, stopRmax, gapRviol, days, timeIn: timeIn / days, worst: Math.min(...R), tot };
}
function prRow(nm, s) {
  return `  ${nm.padEnd(34)} 笔${String(s.n).padStart(3)} ${f(s.perYr, 1)}%/年 CAGR${(s.cagr * 100).toFixed(2).padStart(7)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% vol${(s.vol * 100).toFixed(1).padStart(5)}% Sh${f(s.sh, 2).padStart(6)} | E=${f(s.E, 3)}R t=${f(s.t, 2)} 胜率${(s.win * 100).toFixed(0)}% 最差${f(s.worst, 1)}R | 平均敞口${(s.avgExp * 100).toFixed(1)}% 峰值${(s.maxExp * 100).toFixed(0)}% 在场${(s.timeIn * 100).toFixed(0)}% 跌停口径峰值在险${f(s.gapRmax, 1)}R 止损口径${f(s.stopRmax, 1)}R 破6R天数${s.gapRviol}`;
}
console.log("=== 1. 组合层（共享账户，每仓 1R=1%净值，Don55 + ma200&slope，名义40%上限）===");
const combos = [["510300 单标的", ["510300"]], ["510300+159915", ["510300", "159915"]], ["510300+518880", ["510300", "518880"]],
["510300+159915+518880（标尺三标的）", ["510300", "159915", "518880"]], ["四标的 +510500", ["510300", "159915", "518880", "510500"]]];
for (const [nm, ks] of combos) {
  for (const cr of [0, 0.010]) {
    const s = pf(ks, Object.assign({}, base, { cashRate: cr }));
    console.log(prRow(nm + (cr ? " [现金1%]" : " [现金0]"), s));
  }
}
console.log("\n=== 2. 真正决定收益的旋钮：单笔风险 x 名义上限（三标的组合，现金1%）===");
const KS = ["510300", "159915", "518880"];
for (const risk of [0.01, 0.015, 0.02, 0.03]) for (const cap of [0.40, 0.60, 0.80]) {
  const s = pf(KS, Object.assign({}, base, { risk, cap, cashRate: 0.010 }));
  console.log(`  单笔${(risk * 100).toFixed(1)}% 上限${(cap * 100).toFixed(0)}%: CAGR${(s.cagr * 100).toFixed(2).padStart(6)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% Sh${f(s.sh, 2)} 峰值敞口${(s.maxExp * 100).toFixed(0)}% 跌停在险${f(s.gapRmax, 1)}R 破6R天数${s.gapRviol}/${s.days} 最差${f(s.worst, 1)}R`);
}
console.log("\n=== 3. 折算 × 组合 ===");
for (const [nm, v] of [["不折算", {}], ["条件2ATR>=8%", { zisuan: "cond", condTh: 0.08 }], ["条件2ATR>=5%", { zisuan: "cond", condTh: 0.05 }], ["常开", { zisuan: "always" }]]) {
  const s = pf(KS, Object.assign({}, base, v, { cashRate: 0.010 }));
  console.log(`  ${nm.padEnd(16)} CAGR${(s.cagr * 100).toFixed(2).padStart(6)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% Sh${f(s.sh, 2)} 平均敞口${(s.avgExp * 100).toFixed(1)}% 跌停口径峰值在险${f(s.gapRmax, 1)}R`);
}
console.log("\n=== 4. 去重叠显著性复检（前向20日：改用非重叠取样）===");
const X = PREP["510300"];
function blockTest(cond, step) {
  const a = []; for (let i = 260; i < X.n - 20; i += step) if (cond(i)) a.push(X.c[i + 20] / X.c[i] - 1);
  const mu = a.reduce((x, y) => x + y, 0) / a.length, sd = Math.sqrt(a.reduce((x, y) => x + (y - mu) ** 2, 0) / (a.length - 1));
  return { n: a.length, mean: mu * 100, t: mu / (sd / Math.sqrt(a.length)) };
}
for (const step of [1, 5, 20]) {
  const a = blockTest(i => X.hh55[i] != null && X.c[i] >= X.hh55[i], step);
  const b = blockTest(i => X.mom20[i] > 0, step);
  const c = blockTest(i => X.c[i] > X.ma200[i], step);
  console.log(`  取样步长${String(step).padStart(2)}: Don55突破 n=${String(a.n).padStart(3)} 均${a.mean.toFixed(3).padStart(6)}% t=${a.t.toFixed(2)} | 20日动量>0 n=${String(b.n).padStart(3)} ${b.mean.toFixed(3).padStart(6)}% t=${b.t.toFixed(2)} | >MA200 n=${String(c.n).padStart(3)} ${c.mean.toFixed(3).padStart(6)}% t=${c.t.toFixed(2)}`);
}
console.log("\n=== 5. 与'同波动档'基准对比（真实日频）===");
{
  const s = pf(KS, Object.assign({}, base, { cashRate: 0.010 }));
  console.log(`  标尺三标的交易层: CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.dd * 100).toFixed(1)}% vol${(s.vol * 100).toFixed(1)}%`);
  console.log("  （对照 bt2 第 5 节：25%仓位宽基B&H CAGR 2.99% / DD -12.4% / vol 5.5%；30%国债+70%现金 CAGR≈2.1% / DD≈-1.5%）");
}
