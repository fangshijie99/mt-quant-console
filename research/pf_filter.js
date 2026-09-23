// pf_filter.js — 联合回测：pf.js逻辑 + exec_filter外套（总量60%+双6R），不动bt.js/pf.js
// 研究用，非投资建议。对比基线（折算关无总顶）vs 过滤（60%+6R硬顶）
const { PREP, LIMIT } = require("./bt.js");
const F = require("./exec_filter.js");
function gateFn(g) {
  if (g === "ma200+slope") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
  return () => true;
}
function pf_run(keys, cfg, useFilter, fcap) {
  const G = gateFn(cfg.gate);
  const idx = PREP[keys[0]].d;
  const maps = keys.map(k => new Map(PREP[k].rows.map(r => [r.d, r])));
  const dpos = keys.map(k => new Map(PREP[k].d.map((d, i) => [d, i])));
  const RUNIT = 1e4;
  let cash = 1e6; const pos = {}; const trades = [], eq = [];
  const FC = Object.assign({ nomCap: 0.60, rCap: 6 }, fcap || {});
  for (let i = 0; i < idx.length; i++) {
    const d = idx[i];
    if (d < (cfg.start || "2014-06-03")) continue;
    if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
    const bars = keys.map((k, m) => maps[m].get(d));
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b) continue;
      const p = pos[k]; if (!p) continue;
      const st = p.stop; let ex = null, why = null;
      if (b.o <= st) { ex = b.o; why = "gap"; } else if (b.l <= st) { ex = st; why = "stop"; }
      if (ex != null) {
        const px = ex * (1 - cfg.slip), net = p.qty * px * (1 - cfg.fee); cash += net;
        trades.push({ k, d, r: (net - p.qty * p.entry * (1 + cfg.fee)) / (p.qty * p.dist), pnl: net - p.qty * p.entry * (1 + cfg.fee), why });
        delete pos[k];
      } else {
        const jc = dpos[m].get(d); p.hi = Math.max(p.hi, X.c[jc]);
        if (X.atr22[jc] != null) p.stop = Math.max(p.stop, p.hi - cfg.K * X.atr22[jc]);
      }
    }
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b || pos[k]) continue;
      const j = dpos[m].get(d) - 1; if (j < 260) continue;
      const hh = cfg.don === 55 ? X.hh55 : X.hh20;
      if (hh[j] == null || X.atr20[j] == null || X.c[j] < hh[j] || !G(X, j)) continue;
      const eqv = cash + Object.keys(pos).reduce((a, kk) => { const bb = maps[keys.indexOf(kk)].get(d); return a + pos[kk].qty * (bb ? bb.c : pos[kk].entry); }, 0);
      const dist = cfg.m * X.atr20[j];
      const z = cfg.zisuan === true ? "always" : cfg.zisuan;
      let sd = dist;
      const limNow = F.limitFor(k, b.d || d);
      if (z === "always" || (z === "cond" && dist / X.c[j] >= (cfg.condTh || 0.08))) sd = Math.max(sd, limNow * b.o);
      let qty = Math.floor((eqv * cfg.risk / sd) / 100) * 100;
      qty = Math.min(qty, Math.floor((eqv * cfg.cap / b.o) / 100) * 100);
      if (useFilter && qty >= 100) {
        const pros = [];
        for (const kk in pos) {
          const mm = keys.indexOf(kk), bb = maps[mm].get(d), pp = pos[kk];
          pros.push({ symbol: kk, qty: pp.qty, price: bb ? bb.c : pp.entry, stop: pp.stop, date: d });
        }
        pros.push({ symbol: k, qty, price: b.o, stop: b.o * (1 + cfg.slip) - dist, date: d });
        const dual = F.dualCaliber(pros, 1e6, RUNIT);
        const needNom = dual.expPct > FC.nomCap ? FC.nomCap / Math.max(dual.expPct, 1e-9) : 1;
        const needGap = dual.gapR > FC.rCap ? FC.rCap / Math.max(dual.gapR, 1e-9) : 1;
        const needStop = dual.stopR > FC.rCap ? FC.rCap / Math.max(dual.stopR, 1e-9) : 1;
        const sc = Math.min(needNom, needGap, needStop);
        if (sc < 1) qty = Math.floor(qty * sc / 100) * 100;
      }
      const entry = b.o * (1 + cfg.slip), cost = qty * entry * (1 + cfg.fee);
      if (qty >= 100 && cost <= cash) { cash -= cost; pos[k] = { qty, entry, dist, stop: entry - dist, hi: X.c[j + 1] }; }
    }
    let mv = 0, gapR = 0, stopR = 0;
    for (const kk in pos) {
      const m = keys.indexOf(kk), bb = maps[m].get(d), p = pos[kk], px = bb ? bb.c : p.entry;
      mv += p.qty * px;
      const lim = F.limitFor(kk, d);
      gapR += p.qty * px * lim / RUNIT; stopR += Math.max(0, p.qty * (px - p.stop)) / RUNIT;
    }
    eq.push({ d, v: cash + mv, exp: mv / (cash + mv), gapR, stopR });
  }
  return { trades, eq };
}
function stats(eq) {
  let pk = -1e18, dd = 0; for (const p of eq) { pk = Math.max(pk, p.v); dd = Math.min(dd, p.v / pk - 1); }
  const yrs = eq.length / 244, cagr = Math.pow(eq[eq.length - 1].v / eq[0].v, 244 / eq.length) - 1;
  const r = []; for (let i = 1; i < eq.length; i++) r.push(eq[i].v / eq[i - 1].v - 1);
  const mu = r.reduce((a, b) => a + b, 0) / r.length, sg = Math.sqrt(r.reduce((a, b) => a + (b - mu) ** 2, 0) / (r.length - 1));
  const R = eq.map(p => p.gapR).sort((a, b) => a - b);
  return { cagr, dd, yrs, vol: sg * Math.sqrt(244), sharpe: mu * 244 / (sg * Math.sqrt(244)), gapMax: R[R.length - 1], stopMax: Math.max(...eq.map(p => p.stopR)), gap6: eq.filter(p => p.gapR > 6).length / eq.length, stop6: eq.filter(p => p.stopR > 6).length / eq.length, expMax: Math.max(...eq.map(p => p.exp)) };
}
module.exports = { pf_run, stats };
if (require.main === module) {
  const { base } = require("./bt.js");
  const CFG = Object.assign({}, base, { cashRate: 0.010, start: "2014-06-03" });
  const keys = ["510300", "159915", "518880"];
  for (const [tag, filt, extra] of [["基线折算关", false, {}], ["过滤60%+6R", true, {}], ["过滤+常开折算", true, { zisuan: true }]]) {
    const cfg = Object.assign({}, CFG, extra);
    const r = pf_run(keys, cfg, filt, { nomCap: 0.60, rCap: 6 });
    const s = stats(r.eq);
    const R = r.trades.map(t => t.r), mean = R.reduce((a, b) => a + b, 0) / Math.max(1, R.length);
    const f2 = x => (x == null || isNaN(x) ? "-" : (+x).toFixed(2));
    console.log(`  ${tag.padEnd(10)} CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.dd * 100).toFixed(1)}% vol${(s.vol * 100).toFixed(1)}% Sh${f2(s.sharpe)} 笔${R.length} E${f2(mean)}R | 峰值名义${(s.expMax * 100).toFixed(0)}% 跌停峰${f2(s.gapMax)}R(>6R占${(s.gap6 * 100).toFixed(1)}%) 止损峰${f2(s.stopMax)}R(>6R占${(s.stop6 * 100).toFixed(1)}%)`);
  }
}
