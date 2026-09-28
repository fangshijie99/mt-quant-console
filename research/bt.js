/* 真实数据回测：信号只用 t 及以前；成交在 t+1 开盘；跳空穿越止损按开盘价成交（真实滑点）
   数据源：腾讯 ifzq 日线 2013-01-04 ~ 2026-09-22（real.json，由 fetch.js 分页抓取） */
const fs = require("fs");
const COSTS = require("./costs.js");
// C2 修复（2026-09-23）：此前是 [__dirname+"/real.json", "C:/Users/outlo/AppData/Local/Temp/mtq-real/real.json"].find(existsSync)
// —— Temp 那份在盘上真实存在，于是「仓库数据缺失」会静默改用一份临时副本、零警告（跑到哪份数据上都不自知）。
// 现在只认仓库内 real.json，缺失即 fail-loud（要刷新跑 research/update.js）。
const DATA = __dirname + "/real.json";
if (!fs.existsSync(DATA)) throw new Error("[bt] 仓库数据缺失: " + DATA + " —— 拒绝静默降级到临时副本，请先跑 research/update.js");
const S = JSON.parse(fs.readFileSync(DATA, "utf8"));
const RAW = {
  "510300": S.sh510300_qfq,  // STEP7b三统：与全仓一致用qfq（2015毛刺见drift，after表对）
  "159915": S.sz159915_qfq,
  "510500": S.sh510500_qfq,
  "518880": S.sh518880_qfq,
  "511010": S.sh511010_qfq,
};
const LIMIT = COSTS.LIMIT;

function prep(rows) {
  const n = rows.length;
  const c = rows.map(r => r.c), o = rows.map(r => r.o), h = rows.map(r => r.h), l = rows.map(r => r.l);
  const tr = rows.map((r, i) => i ? Math.max(r.h - r.l, Math.abs(r.h - c[i - 1]), Math.abs(r.l - c[i - 1])) : r.h - r.l);
  const sma = (a, k) => a.map((_, i) => { if (i < k - 1) return null; let s = 0; for (let j = i - k + 1; j <= i; j++) s += a[j]; return s / k; });
  const atr = (k) => {
    const out = new Array(n).fill(null); let a = 0;
    for (let i = 1; i <= k; i++) a += tr[i];
    if (n > k) { a /= k; out[k] = a; }
    for (let i = k + 1; i < n; i++) { if (out[i - 1] == null) continue; out[i] = (out[i - 1] * (k - 1) + tr[i]) / k; }
    return out;
  };
  const ma200 = sma(c, 200), atr20 = atr(20), atr22 = atr(22);
  const rollMax = (arr, k) => arr.map((_, i) => { if (i < k) return null; let m = -1e18; for (let j = i - k; j <= i - 1; j++) m = Math.max(m, arr[j]); return m; });
  const hhMap = {}; for (const k of [20, 28, 40, 55, 70, 82, 250]) hhMap[k] = rollMax(h, k);
  return {
    rows, n, d: rows.map(r => r.d), o, c, h, l, atr20, atr22, ma200, hhMap,
    slope200: ma200.map((v, i) => (v == null || ma200[i - 20] == null) ? null : v - ma200[i - 20]),
    mom20: c.map((v, i) => i < 20 ? null : v / c[i - 20] - 1),
    hh55: hhMap[55], hh20: hhMap[20], hh250: hhMap[250],
  };
}
const PREP = {}; for (const k in RAW) PREP[k] = prep(RAW[k]);

function gateFn(g) {
  if (g === "none") return () => true;
  if (g === "ma200") return (X, i) => X.ma200[i] != null && X.c[i] > X.ma200[i];
  if (g === "ma200+slope") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
  if (g === "ma200+slope+mom20") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.mom20[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0 && X.mom20[i] > 0;
  if (g === "mom20only") return (X, i) => X.mom20[i] != null && X.mom20[i] > 0;
  if (g === "ma200+mom20") return (X, i) => X.ma200[i] != null && X.mom20[i] != null && X.c[i] > X.ma200[i] && X.mom20[i] > 0;
  throw new Error("gate " + g);
}

function bt(key, cfg) {
  const X = PREP[key], gate = gateFn(cfg.gate);
  const hh = X.hhMap[cfg.don] || (cfg.don === 55 ? X.hh55 : cfg.don === 20 ? X.hh20 : X.hh250);
  const fee = cfg.fee, slip = cfg.slip;
  let cash = 1e6, pos = null;
  const trades = [], eq = [];
  const start = X.d.findIndex(d => d >= (cfg.start || "2014-01-02"));
  if (start < 0) return { trades: [], eq: [] }; // 越界start：无数据可跑，禁静默全跑(与pf一致)
  const ei = cfg.end ? X.d.findIndex(d => d > cfg.end) : -1;
  const stop0 = ei < 0 ? X.n : ei;
  // P-3 机械降档(默认关): cfg.degrade={tiers:[{dd:-0.06,mult:0.5},{dd:-0.08,mult:0.25}],recoverDays:20}
  // 口径=本账户净值回撤(单标的宇宙; 组合宇宙见pf.js)。latch取最深档; 连续recoverDays天无新增触发→tier清零
  // 并以当前净值为新peak(防flap: 全程峰值不rebase会在恢复次日立刻重触发)。dg=null时数学恒等(零diff)。
  const dg = cfg.degrade || null;
  let dgPeak = -1e18, dgTier = 0, dgClean = 0, dgPrevV = null;
  for (let i = Math.max(start, 260); i < stop0; i++) {
    if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
    const closePos = (exitAt, why) => {
      const st0 = pos.stop;
      const px = exitAt * (1 - slip);
      const net = pos.qty * px * (1 - fee); cash += net;
      const pnl = net - pos.qty * pos.entry * (1 + fee);
      trades.push({
        in: pos.di, out: X.d[i], entry: pos.entry, exit: px, qty: pos.qty, dist: pos.dist, why,
        r: pnl / (pos.qty * pos.dist), days: i - pos.i0, gapSlip: why === "gap" ? (st0 / X.o[i] - 1) : 0,
      });
      pos = null;
    };
    if (pos) {
      const st = pos.stop;
      const lk = COSTS.locked(X.o[i], X.h[i], X.l[i], X.c[i - 1], COSTS.limitFor(key, X.d[i]));
      if (!lk.down) {
        if (X.o[i] <= st) closePos(X.o[i], "gap");
        else if (cfg.regimeExit && pos.gateOff) closePos(X.o[i], "gate");
        else if (X.l[i] <= st) { // B2切主A(2026-09-28, 用户圈次日价): 默认次日开盘成交(T+1可成交); base/min保留备选
          let px = st; const nx = (i + 1 < X.n) ? X.o[i + 1] : null;
          const isT0 = COSTS.T0.indexOf(key) >= 0; // T+0品种当日可卖，不适用B2
          const _mode = cfg.stopFill || "nextopen";
          if (!isT0 && _mode === "nextopen" && nx != null) px = nx;
          else if (!isT0 && _mode === "min" && nx != null) px = Math.min(st, nx);
          closePos(px, "stop"); }
      }
      if (pos) {
        pos.hi = Math.max(pos.hi, X.c[i]);
        if (X.atr22[i] != null) pos.stop = Math.max(pos.stop, pos.hi - cfg.K * X.atr22[i]);
        pos.gateOff = !gate(X, i);
      }
    }
    const j = i - 1;
    let tierMult = 1;
    if (dg && dgPrevV != null) {
      if (dgPrevV > dgPeak) dgPeak = dgPrevV;
      const hit = dg.tiers.filter(t => dgPrevV / dgPeak - 1 <= t.dd).length;
      // 注意: 恢复/rebase 只在已latch(tier>0)时计数 —— tier==0 时 peak 永不 rebase(全程峰值),
      // 否则横盘缓跌会把 peak 一路拖低, 深坑相对新 peak 变浅, tier 永不点火(2026-09-24 实测抓到此 Bug)。
      if (hit > 0) { dgTier = Math.max(dgTier, hit); dgClean = 0; }
      else if (dgTier > 0 && ++dgClean >= (dg.recoverDays || 20)) { dgTier = 0; dgPeak = dgPrevV; dgClean = 0; }
      tierMult = dgTier === 0 ? 1 : dg.tiers[dgTier - 1].mult;
    }
    const t0sym = COSTS.T0.indexOf(key) >= 0;
    const limD = COSTS.limitFor(key, X.d[i]);
    const lkE = COSTS.locked(X.o[i], X.h[i], X.l[i], X.c[i - 1], limD);
    if (!pos && !lkE.up && hh[j] != null && X.atr20[j] != null && X.c[j] >= hh[j] && gate(X, j)) {
      const eqv = cash, dist = cfg.m * X.atr20[j];
      const teqv = eqv * tierMult;                           // P-3: 降档只缩新开仓资金, dist/R口径不动
      const z = cfg.zisuan === true ? "always" : cfg.zisuan;
      let sd = dist;                                     // sizing 用的风险距离
      if (z === "always" || (z === "cond" && dist / X.c[j] >= (cfg.condTh || 0.08))) sd = Math.max(sd, limD * X.o[i]);
      let qty = Math.floor((teqv * cfg.risk / sd) / 100) * 100;
      qty = Math.min(qty, Math.floor((teqv * cfg.cap / X.o[i]) / 100) * 100);
      const entry = X.o[i] * (1 + slip), cost = qty * entry * (1 + fee);
      if (qty >= 100 && cost <= cash) {
        cash -= cost;
        pos = { qty, entry, dist, stop: entry - dist, hi: X.c[i], i0: i, di: X.d[i], atr0: X.atr20[j], gateOff: false };
        if (t0sym && !lkE.down) {  // T+0：同日可出（锁死则持有）
          if (X.o[i] <= pos.stop) closePos(X.o[i], "gap");
          else if (X.l[i] <= pos.stop) closePos(pos.stop, "stop");
        }
      }
    }
    const v = cash + (pos ? pos.qty * X.c[i] : 0);
    const ev = { d: X.d[i], v, exp: pos ? pos.qty * X.c[i] / v : 0 };
    if (dg) ev.tier = dgTier;
    eq.push(ev); dgPrevV = v;
  }
  return { trades, eq };
}

function summarize(res) {
  const t = res.trades, R = t.map(x => x.r);
  const mean = R.reduce((a, b) => a + b, 0) / (R.length || 1);
  const sd = R.length > 1 ? Math.sqrt(R.reduce((a, b) => a + (b - mean) ** 2, 0) / (R.length - 1)) : 0;
  const win = R.filter(x => x > 0), loss = R.filter(x => x <= 0);
  const aw = win.reduce((a, b) => a + b, 0) / (win.length || 1), al = loss.reduce((a, b) => a + b, 0) / (loss.length || 1);
  const e = res.eq, tot = e[e.length - 1].v / e[0].v - 1, yrs = e.length / 244;
  let peak = -1e18, mdd = 0; for (const p of e) { peak = Math.max(peak, p.v); mdd = Math.min(mdd, p.v / peak - 1); }
  const dr = []; for (let i = 1; i < e.length; i++) dr.push(e[i].v / e[i - 1].v - 1);
  const mu = dr.reduce((a, b) => a + b, 0) / dr.length, sg = Math.sqrt(dr.reduce((a, b) => a + (b - mu) ** 2, 0) / (dr.length - 1));
  const se = sd / Math.sqrt(R.length || 1);
  return {
    n: t.length, yrs, perYr: t.length / yrs, win: win.length / (t.length || 1), aw, al, payoff: aw / Math.abs(al || 1e-9),
    mean, sd, t: mean / (se || 1e-9), n1: Math.pow(sd / (mean || 1e-9), 2), cagr: Math.pow(1 + tot, 1 / yrs) - 1, mdd,
    vol: sg * Math.sqrt(244), sharpe: mu * 244 / (sg * Math.sqrt(244)), tot,
    avgExp: e.reduce((a, p) => a + p.exp, 0) / e.length, maxExp: Math.max(0, ...e.map(p => p.exp)),
    hold: t.reduce((a, b) => a + b.days, 0) / (t.length || 1),
    gap: t.filter(x => x.why === "gap").length, worstR: R.length ? Math.min(...R) : 0, bestR: R.length ? Math.max(...R) : 0,
    gapWorst: Math.max(0, ...t.filter(x => x.why === "gap").map(x => x.gapSlip)),
  };
}
const f = (x, d) => (x == null || isNaN(x) ? "-" : (+x).toFixed(d == null ? 2 : d));
function row(label, s) {
  return label.padEnd(30) + " 笔" + String(s.n).padStart(3) + " " + f(s.perYr, 1).padStart(4) + "/年 胜率" + (s.win * 100).toFixed(0).padStart(3) + "% 盈亏比" + f(s.payoff, 2).padStart(5) +
    " E=" + f(s.mean, 3).padStart(6) + "R sd=" + f(s.sd, 2) + " t=" + f(s.t, 2) + " n1σ=" + f(s.n1, 0).padStart(5) +
    " | CAGR" + (s.cagr * 100).toFixed(2).padStart(7) + "% DD" + (s.mdd * 100).toFixed(1).padStart(6) + "% vol" + (s.vol * 100).toFixed(1).padStart(5) + "% Sh=" + f(s.sharpe, 2) +
    " 敞口" + (s.avgExp * 100).toFixed(0).padStart(3) + "%/" + (s.maxExp * 100).toFixed(0).padStart(3) + " 持" + f(s.hold, 0) + "d 跳空" + s.gap + "(" + f(s.gapWorst * 100, 1) + "%) 极值" + f(s.worstR, 1) + "/" + f(s.bestR, 1) + "R";
}
const base = { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40, zisuan: false, fee: COSTS.FEE, slip: COSTS.SLIP, regimeExit: false, start: "2014-01-02" };
module.exports = { bt, summarize, base, row, f, PREP, RAW, LIMIT, S };

if (require.main === module) {
  console.log("=== 1. Donchian 窗口 x 闸门（510300，2014-01~2026-09，名义上限40%）===");
  for (const don of [55, 20, 250]) for (const g of ["none", "mom20only", "ma200", "ma200+slope", "ma200+mom20", "ma200+slope+mom20"]) {
    if (don === 250 && g !== "ma200+slope") continue;
    console.log(row("Don" + don + " " + g, summarize(bt("510300", Object.assign({}, base, { don, gate: g })))));
  }
  console.log("\n=== 2. 出场尺度稳健性（Don55 ma200+slope）===");
  for (const m of [1, 1.5, 2, 3, 4]) for (const K of [2, 3, 4]) {
    const s = summarize(bt("510300", Object.assign({}, base, { m, K })));
    console.log("  m=" + m + " K=" + K + ": 笔" + s.n + " E=" + f(s.mean, 3) + "R t=" + f(s.t, 2) + " CAGR=" + (s.cagr * 100).toFixed(2) + "% DD=" + (s.mdd * 100).toFixed(1) + "% Sh=" + f(s.sharpe, 2) + " 敞口" + (s.avgExp * 100).toFixed(0) + "% 跳空" + s.gap + " 最差" + f(s.worstR, 1) + "R");
  }
  console.log("\n=== 3. 仓位口径对比 ===");
  const vc = [
    [{ cap: 0.40 }, "名义40%上限(ATR手数)"], [{ cap: 0.40, zisuan: true }, "40%上限+跌停折算常开"],
    [{ cap: 1.00 }, "无名义上限(纯ATR手数)"], [{ cap: 0.30 }, "名义30%上限"],
    [{ cap: 1.00, zisuan: true }, "折算常开·无名义上限"], [{ risk: 0.005, cap: 0.40 }, "单笔0.5%风险"],
    [{ risk: 0.02, cap: 0.40 }, "单笔2%风险"], [{ regimeExit: true, cap: 0.40 }, "40%+闸门失效离场"],
  ];
  for (const [v, nm] of vc) console.log(row(nm, summarize(bt("510300", Object.assign({}, base, v)))));
  console.log("\n=== 4. 费用敏感性（单边滑点）===");
  for (const sl of [0, 0.0005, 0.001, 0.002]) { const s = summarize(bt("510300", Object.assign({}, base, { slip: sl }))); console.log("  " + (sl * 100).toFixed(2) + "%: 笔" + s.n + " E=" + f(s.mean, 3) + "R CAGR=" + (s.cagr * 100).toFixed(2) + "% DD=" + (s.mdd * 100).toFixed(1) + "%"); }
  console.log("\n=== 5. 分窗口 ===");
  for (const w of [["2014-01-02", null], ["2016-01-04", "2020-12-31"], ["2021-01-04", null], ["2024-01-02", null]]) {
    console.log(row(w[0] + "~" + (w[1] || "今"), summarize(bt("510300", Object.assign({}, base, { start: w[0], end: w[1] })))));
  }
  console.log("\n=== 6. 多标的（各自独立跑，同参数）===");
  for (const k of ["510300", "159915", "510500", "518880", "511010"]) console.log(row(k, summarize(bt(k, Object.assign({}, base, { start: "2014-06-03" })))));
}
