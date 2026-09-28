// yacangshi_backtest.js — 压舱石影子回放(历史档案用,非实盘)
// 规则镜像 yacangshi_signal.js: 周五在池开仓, 下周一开盘成交; 止损/破MA200收盘触发, 下一交易日开盘离场
// 差异声明(诚实): T+1下离场最早为买入后第2个交易日开盘; 未建模涨跌停锁死/limit(信号卡亦无); 现金按house惯例1%/年计息
// 用法: node research/yacangshi_backtest.js
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const DIST_F = process.env.MTQ_DIST_FLOOR ? parseFloat(process.env.MTQ_DIST_FLOOR) : COSTS.DIST_FLOOR; // 敏感性扫描覆盖, 默认单源值
const { summarize } = require("./bt.js");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const K = real["sh510300_qfq"];
const C = K.map(r => r.c), O = K.map(r => r.o);
const MA = (a, n) => a.map((_, i) => i < n - 1 ? null : a.slice(i - n + 1, i + 1).reduce((x, y) => x + y, 0) / n);
const ma200 = MA(C, 200);
const slope = ma200.map((v, i) => (v == null || ma200[i - 20] == null) ? null : v > ma200[i - 20]);
const rr = C.map((v, i) => i ? v / C[i - 1] - 1 : 0);
const vol20 = rr.map((_, i) => i < 20 ? null : Math.sqrt(rr.slice(Math.max(0, i - 19), i + 1).reduce((a, b) => a + b * b, 0) / Math.min(i, 20)) * Math.sqrt(244));
const atr14 = COSTS.wilderATR(K.map(r => r.h), K.map(r => r.l), C, 14);
const fee = COSTS.FEE, slip = COSTS.SLIP;
const isFri = d => new Date(d + "T12:00:00").getDay() === 5;
const NAV = 1000000;
let cash = NAV;
let peakV = -1e18, peakD = "", maxDD = 0, troughD = "";
const trades = [], eq = [];
// 逐日真实序列（供 bundle 的 position_w / risk_halt；纯派生，非编造）
const series = [];
const RUNIT = 10000;      // 与 build_execution.js 同口径：NAV 1e6 × 1%
const LIMIT_510300 = 0.10; // 510300 跌停带宽
let pos = null;
for (let i = 260; i < C.length; i++) {
  if (cash > 0) cash *= (1 + 0.01 / 244);
  const d = K[i].d;
  if (pos) {
    const stopHit = C[i] <= pos.stop, maBreak = ma200[i] != null && C[i] < ma200[i];
    if ((stopHit || maBreak) && i + 1 < C.length) {
      const px = O[i + 1] * (1 - slip), net = pos.qty * px * (1 - fee);
      cash += net;
      const pnl = net - pos.qty * pos.entry * (1 + fee);
      trades.push({ in: pos.di, out: K[i + 1].d, entry: pos.entry, exit: px, qty: pos.qty,
        dist: pos.dist, why: stopHit && maBreak ? "stop+ma" : stopHit ? "stop" : "ma",
        r: pnl / (pos.qty * pos.dist), days: i + 1 - pos.i0 });
      pos = null;
    }
  }
  if (!pos && isFri(d) && ma200[i] != null && slope[i] != null && C[i] > ma200[i] && slope[i] && i + 1 < C.length) {
    const dist = Math.max(2 * atr14[i], DIST_F * C[i]); // 注(2026-09-28 用户圈加注维持): 回放研究用途保留地板口径, 与引擎对照时声明
    const w = Math.min(0.30, 0.18 / Math.max(vol20[i], 0.05));
    const entry = O[i + 1] * (1 + slip);
    let qty = Math.floor((cash * w / entry) / 100) * 100;
    const cost = qty * entry * (1 + fee);
    if (qty >= 100 && cost <= cash) {
      cash -= cost;
      pos = { qty, entry, dist, stop: entry - dist, di: K[i + 1].d, i0: i + 1, w };
    }
  }
  const v = cash + (pos ? pos.qty * C[i] : 0);
  eq.push({ d, v });
  // 逐日目标权重 + 双口径在险（真实持仓派生）
  const gapR = pos ? (pos.qty * C[i] * LIMIT_510300) / RUNIT : 0;
  const stopR = pos ? Math.max(0, pos.qty * (C[i] - pos.stop)) / RUNIT : 0;
  series.push({ d, w: pos ? pos.w : 0, gapR: +gapR.toFixed(2), stopR: +stopR.toFixed(2) });
  if (v > peakV) { peakV = v; peakD = d; }
  if (v / peakV - 1 < maxDD) { maxDD = v / peakV - 1; troughD = d; }
}
const s = summarize({ trades, eq });
const f = (x, n) => (x == null || isNaN(x) ? "-" : (+x).toFixed(n == null ? 2 : n));
// 仅在作为主脚本运行时打印；被 build_bundle_real require 时保持安静（不污染构建日志）
if (require.main === module) {
  console.log("yacangshi510300 n=" + s.n + " E=" + f(s.mean, 3) + "R CAGR=" + (s.cagr * 100).toFixed(2) + "% DD=" + (s.mdd * 100).toFixed(1) + "%(" + peakD + "->" + troughD + ") vol=" + (s.vol * 100).toFixed(1) + "% Sh=" + f(s.sharpe, 2) + " | win=" + (s.win * 100).toFixed(0) + "% payoff=" + f(s.payoff, 2) + " worst=" + f(s.worstR, 2) + "R best=" + f(s.bestR, 2) + "R hold=" + f(s.hold, 0) + "d");
  if (trades.length) { const t0 = trades[0]; console.log("first: in=" + t0.in + " entry=" + t0.entry + " qty=" + t0.qty + " stop=" + (t0.entry - t0.dist).toFixed(3) + " out=" + t0.out + " exit=" + f(t0.exit, 3) + " why=" + t0.why + " R=" + f(t0.r, 2)); }
}
module.exports = { isFri, series, eq, trades };
