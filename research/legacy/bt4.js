/* ⚠ legacy：§8 实测档案的复现脚本（非生产链、无调用者）。移入 legacy/ 只为整理主目录，保留可复算性。
   注：bt4 抽出的 pf.js 已被 report.js 复用，故 pf.js 留在 research/ 原位。
   第四轮：block bootstrap 置信区间 / 标的选择偏差 / 任意3年窗口 / 20笔块 / 尾部压力 */
const B = require("../bt.js");
const COSTS = require("../costs.js");
const { base, f, PREP, RAW, LIMIT } = B;
function gateFn(g) {
  if (g === "ma200+slope") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
  return () => true;
}
/* 与 bt3 相同的组合引擎，返回逐笔 + 逐日净值 */
function pf(keys, cfg) {
  const G = gateFn(cfg.gate);
  const idx = PREP[keys[0]].d;
  const maps = keys.map(k => new Map(PREP[k].rows.map(r => [r.d, r])));
  const dpos = keys.map(k => new Map(PREP[k].d.map((d, i) => [d, i])));
  let cash = 1e6; const pos = {}; const trades = [], eq = [];
  for (let i = 0; i < idx.length; i++) {
    const d = idx[i];
    if (d < (cfg.start || "2014-06-03")) continue;
    if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
    const bars = keys.map((k, m) => maps[m].get(d));
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b) continue;
      const p = pos[k];
      if (!p) continue;
      const st = p.stop; let ex = null, why = null;
      const lk = COSTS.locked(b.o, b.h, b.l, X.c[dpos[m].get(d) - 1], COSTS.limitFor(k, d));
      if (b.o <= st) { ex = b.o; why = "gap"; } else if (b.l <= st) { ex = st; why = "stop"; }
      if (ex != null && !lk.down) {
        const px = ex * (1 - cfg.slip), net = p.qty * px * (1 - cfg.fee); cash += net;
        trades.push({ k, d, r: (net - p.qty * p.entry * (1 + cfg.fee)) / (p.qty * p.dist), pnl: net - p.qty * p.entry * (1 + cfg.fee), why });
        delete pos[k];
      }
      if (pos[k]) {
        const jc = dpos[m].get(d); p.hi = Math.max(p.hi, X.c[jc]);
        if (X.atr22[jc] != null) p.stop = Math.max(p.stop, p.hi - cfg.K * X.atr22[jc]);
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
        cash -= cost; pos[k] = { qty, entry, dist, stop: entry - dist, hi: X.c[j + 1] };
        if (COSTS.T0.indexOf(k) >= 0 && !lkE.down) {  // T+0：同日可出
          const st2 = pos[k].stop; let ex2 = null, why2 = null;
          if (b.o <= st2) { ex2 = b.o; why2 = "gap"; } else if (b.l <= st2) { ex2 = st2; why2 = "stop"; }
          if (ex2 != null) { const px2 = ex2 * (1 - cfg.slip), net2 = pos[k].qty * px2 * (1 - cfg.fee); cash += net2; trades.push({ k, d, r: (net2 - pos[k].qty * pos[k].entry * (1 + cfg.fee)) / (pos[k].qty * pos[k].dist), pnl: net2 - pos[k].qty * pos[k].entry * (1 + cfg.fee), why: why2 }); delete pos[k]; }
        }
      }
    }
    let mv = 0, gapR = 0, stopR = 0;
    for (const kk in pos) {
      const m = keys.indexOf(kk), bb = maps[m].get(d), p = pos[kk], px = bb ? bb.c : p.entry;
      mv += p.qty * px; gapR += p.qty * px * COSTS.limitFor(kk, d) / 1e6 * 100; stopR += Math.max(0, p.qty * (px - p.stop)) / 1e6 * 100;
    }
    eq.push({ d, v: cash + mv, exp: mv / (cash + mv), gapR, stopR });
  }
  return { trades, eq };
}
function stats(eq) {
  let pk = -1e18, dd = 0; for (const p of eq) { pk = Math.max(pk, p.v); dd = Math.min(dd, p.v / pk - 1); }
  const yrs = eq.length / 244, cagr = Math.pow(eq[eq.length - 1].v / eq[0].v, 1 / yrs) - 1;
  return { cagr, dd, yrs, tot: eq[eq.length - 1].v / eq[0].v - 1 };
}
const rng = (seed) => { let x = seed >>> 0; return () => { x ^= x << 13; x >>>= 0; x ^= x >> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; }; };
function boot(R, B2 = 20000, blk = 5) {
  const r = rng(12345), n = R.length, out = [];
  for (let b = 0; b < B2; b++) { let s = 0, c = 0; for (let k = 0; k < n; k += blk) { const st = Math.floor(r() * (n - blk + 1)); for (let j = st; j < st + blk && j < n; j++) { s += R[j]; c++; } } out.push(s / c); }
  out.sort((a, b) => a - b);
  const q = p => out[Math.floor(p * (out.length - 1))];
  const mean = R.reduce((a, b) => a + b, 0) / n;
  return { mean, p5: q(.05), p25: q(.25), p50: q(.5), p75: q(.75), p95: q(.95), below0: out.filter(x => x <= 0).length / out.length };
}
const SETS = [["510300 单标的", ["510300"]], ["510300+159915", ["510300", "159915"]],
["A股三标的(510300+159915+510500)", ["510300", "159915", "510500"]],
["标尺三标的(300+创业+黄金)", ["510300", "159915", "518880"]],
["黄金单标的", ["518880"]]];
console.log("=== 1. 逐笔期望 R + 移动区块自助法 90% 置信区间（blk=5 笔，2万次）===");
const runs = {};
for (const [nm, ks] of SETS) {
  const r = pf(ks, Object.assign({}, base, { cashRate: 0.010, start: "2014-06-03" })); runs[nm] = r;
  const R = r.trades.map(t => t.r), s = stats(r.eq);
  if (R.length < 10) { console.log(`  ${nm}: 样本太少(${R.length})`); continue; }
  const bb = boot(R);
  console.log(`  ${nm.padEnd(30)} n=${String(R.length).padStart(3)} E=${f(bb.mean, 3)}R  90%CI[${f(bb.p5, 2)}, ${f(bb.p95, 2)}]  中位${f(bb.p50, 2)}R  P(E<=0)=${(bb.below0 * 100).toFixed(1)}%  | CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.dd * 100).toFixed(1)}%`);
}
console.log("\n=== 2. 标的选择偏差：三标的盈亏来自哪个标的（毛盈亏，元，期初100万）===");
for (const nm of ["标尺三标的(300+创业+黄金)", "A股三标的(510300+159915+510500)"]) {
  const byK = {}; runs[nm].trades.forEach(t => byK[t.k] = (byK[t.k] || 0) + t.pnl);
  const totv = Object.values(byK).reduce((a, b) => a + b, 0);
  console.log(`  ${nm}: 合计${Math.round(totv).toLocaleString()}元  ${Object.entries(byK).map(([k, v]) => k + " " + Math.round(v).toLocaleString() + "(" + (v / totv * 100).toFixed(0) + "%)").join("  ")}`);
}
console.log("\n=== 3. 任意 3 年 / 5 年滚动窗口最差情形（真实，含 2015/2018/2022）===");
for (const nm of ["510300 单标的", "标尺三标的(300+创业+黄金)"]) {
  const eq = runs[nm].eq;
  for (const [w, lbl] of [[732, "3年"], [1220, "5年"]]) {
    let mn = 1e9, mx = -1e9, worstDD = 0, neg = 0, n = 0;
    for (let i = 0; i + w < eq.length; i += 5) {
      n++;
      const a = eq[i].v, b = eq[i + w].v; const yrs = w / 244, g = Math.pow(b / a, 1 / yrs) - 1;
      mn = Math.min(mn, g); mx = Math.max(mx, g); if (g < 0) neg++;
      let pk = -1e18; for (let j = i; j <= i + w; j++) { pk = Math.max(pk, eq[j].v); worstDD = Math.min(worstDD, eq[j].v / pk - 1); }
    }
    console.log(`  ${nm.padEnd(28)} 滚动${lbl}: 最差年化${(mn * 100).toFixed(2).padStart(6)}% 最好${(mx * 100).toFixed(2).padStart(6)}% 为负窗口${(neg / n * 100).toFixed(0)}% 窗内最差DD${(worstDD * 100).toFixed(1)}% (窗口数${n})`);
  }
}
console.log("\n=== 4. 尾部压力：真实最差单日/5日 与 合成'三标的同时跌停' ===");
for (const nm of ["510300 单标的", "标尺三标的(300+创业+黄金)"]) {
  const eq = runs[nm].eq; let w1 = 0, w5 = 0, w1d = "";
  for (let i = 1; i < eq.length; i++) { const r = eq[i].v / eq[i - 1].v - 1; if (r < w1) { w1 = r; w1d = eq[i].d; } if (i >= 5) { const r5 = eq[i].v / eq[i - 5].v - 1; if (r5 < w5) w5 = r5; } }
  const gmax = Math.max(...eq.map(p => p.gapR)), smax = Math.max(...eq.map(p => p.stopR));
  const viol6 = eq.filter(p => p.gapR > 6).length, viol6s = eq.filter(p => p.stopR > 6).length;
  console.log(`  ${nm.padEnd(28)} 真实最差单日${(w1 * 100).toFixed(2)}%(${w1d}) 最差5日${(w5 * 100).toFixed(2)}% | 跌停口径在险峰值${f(gmax,1)}R（>6R 占${(viol6 / eq.length * 100).toFixed(1)}%天数）止损口径峰值${f(smax,1)}R（>6R 占${(viol6s / eq.length * 100).toFixed(1)}%）`);
}
console.log("\n=== 5. 20 笔一块：块期望分布与最长连亏（标尺三标的）===");
{
  const T = runs["标尺三标的(300+创业+黄金)"].trades, R = T.map(t => t.r);
  const blocks = []; for (let i = 0; i + 20 <= R.length; i += 10) blocks.push(R.slice(i, i + 20).reduce((a, b) => a + b, 0) / 20);
  blocks.sort((a, b) => a - b);
  let streak = 0, mx = 0; for (const r of R) { streak = r <= 0 ? streak + 1 : 0; mx = Math.max(mx, streak); }
  console.log(`  块数${blocks.length} 块期望中位${f(blocks[Math.floor(blocks.length / 2)], 2)}R 最差块${f(blocks[0], 2)}R 最好块${f(blocks[blocks.length - 1], 2)}R 亏损块占比${(blocks.filter(x => x < 0).length / blocks.length * 100).toFixed(0)}% | 历史最长连亏${mx}笔 | 20笔累计最差${f(blocks[0] * 20, 1)}R`);
}
console.log("\n=== 6. 频率真相：各集合年均平仓笔数（裁决 6笔/年 vs 14笔/24周）===");
for (const [nm, ks] of SETS) {
  const r = runs[nm] || pf(ks, Object.assign({}, base, { cashRate: 0.010 }));
  const yrs = r.eq.length / 244;
  console.log(`  ${nm.padEnd(30)} ${r.trades.length}笔 / ${yrs.toFixed(1)}年 = ${(r.trades.length / yrs).toFixed(1)} 笔/年 → 24周期望 ${Math.round(r.trades.length / yrs * 0.46)} 笔`);
}
