/* 组合引擎（从 bt4 抽出供 report 复用）：多标的共享资金、逐日双口径在险
 * ⚠ 复用警告(2026-09-24实证): gate仅ma200+slope有效, 其他值静默无闸门; don仅55/20有意义(其他静默落hh20);
 * regimeExit/bt式end参数此处忽略(静默); trades无entry/dist/qty/in/out字段(对账需重放)。与bt行为差异见上, 勿当drop-in。 */
const { PREP } = require("./bt.js");
const COSTS = require("./costs.js");
function gateFn(g) {
  if (g === "ma200+slope") return (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
  return () => true;
}
function pf(keys, cfg) {
  const G = gateFn(cfg.gate);
  const idx = PREP[keys[0]].d;
  const maps = keys.map(k => new Map(PREP[k].rows.map(r => [r.d, r])));
  const dpos = keys.map(k => new Map(PREP[k].d.map((d, i) => [d, i])));
  let cash = 1e6; const pos = {}; const trades = [], eq = [];
  // P-3 机械降档(默认关): cfg.degrade={tiers:[{dd:-0.06,mult:0.5},{dd:-0.08,mult:0.25}],recoverDays:20}
  // 口径=组合净值回撤(shared-1M)。latch取最深; 连续recoverDays天无新增触发→tier清零并rebase peak(防flap)。
  // dg=null时数学恒等(零diff)。单标的宇宙见bt.js。
  const dg = cfg.degrade || null;
  let dgPeak = -1e18, dgTier = 0, dgClean = 0, dgPrevV = null;
  // P-4 相关性约束闸(默认关): cfg.corrGate={pairs,wins,tiers,recoverDays,hysteresis}
  // 口径=滚动Pearson(日收益r=c[i]/c[i-1]-1, 复权close, 与build_perf同口径), corrMax=max各对。
  // latch取最深; 连续recoverDays天回落到 topCorr-hysteresis 下才清零(防flap, topCorr=当前tier阈值)。
  // 新开仓资金乘数=tierMult(degrade)×corrMult连乘, dist/R不动。cg=null时数学恒等(零diff)。
  // 另算60日corrMax仅存eq打印, 不进闸。信号时点j=d-1收盘已知, 无前视(与G(X,j)同拍)。
  const cg = cfg.corrGate || null;
  let cgTier = 0, cgClean = 0;
  const cgPairs = cg ? (cg.pairs || []) : [];
  const cgWinG = cg ? ((cg.wins && cg.wins[0]) || 120) : 120;
  const cgHyst = cg ? (cg.hysteresis != null ? cg.hysteresis : 0.05) : 0.05;
  const cgRec = cg ? (cg.recoverDays || 20) : 20;
  const cgIdx = {};
  if (cg) { for (const s of new Set(cgPairs.flat())) { if (!PREP[s]) throw new Error("[pf] corrGate sym缺失: " + s); cgIdx[s] = new Map(PREP[s].d.map((dd, ii) => [dd, ii])); } }
  function pearson(a, b) {
    const n = a.length; let ma = 0, mb = 0;
    for (let k = 0; k < n; k++) { ma += a[k]; mb += b[k]; }
    ma /= n; mb /= n;
    let sab = 0, saa = 0, sbb = 0;
    for (let k = 0; k < n; k++) { const da = a[k] - ma, db = b[k] - mb; sab += da * db; saa += da * da; sbb += db * db; }
    if (!(saa > 0) || !(sbb > 0)) return 0;
    return sab / Math.sqrt(saa * sbb);
  }
  function corrMaxWin(win, pi) {
    const j = pi - 1;
    if (j < 0 || j - win + 1 < 0) return null;
    let mx = null;
    for (const pr of cgPairs) {
      const a = pr[0], b = pr[1], Xa = PREP[a], Xb = PREP[b];
      if (!Xa || !Xb) continue;
      const aa = [], bb = []; let ok = true;
      for (let k = j - win + 1; k <= j; k++) {
        const dd = idx[k];
        const ia = cgIdx[a].get(dd), ib = cgIdx[b].get(dd);
        if (ia == null || ib == null || ia < 1 || ib < 1) { ok = false; break; }
        const ca0 = Xa.c[ia - 1], ca1 = Xa.c[ia], cb0 = Xb.c[ib - 1], cb1 = Xb.c[ib];
        if (!ca0 || !ca1 || !cb0 || !cb1) { ok = false; break; }
        const ra = ca1 / ca0 - 1, rb = cb1 / cb0 - 1;
        if (!isFinite(ra) || !isFinite(rb)) { ok = false; break; }
        aa.push(ra); bb.push(rb);
      }
      if (!ok) continue;
      const c = pearson(aa, bb);
      if (!isFinite(c)) continue;
      if (mx == null || c > mx) mx = c;
    }
    return mx;
  }
  // 熊市停车场(默认关): cfg.parkBond={sym:"511010",partRate:0.05,volWin:20}
  // 语义=闲置现金中 min(闲置额, 近volWin日均量×partRate×现价[cPrev防未来]) 按债券日收益计息, 剩余按原cashRate;
  // dist/R/仓位逻辑不动。pb=null时走原cashRate行(数学恒等, 零diff)。511010系T+0(见costs.js T0)故按日收益idealized, 往返费忽略。
  const pb = cfg.parkBond || null;
  let pbPrep = null, pbDpos = null;
  if (pb) { pbPrep = PREP[pb.sym]; if (!pbPrep) throw new Error("[pf] parkBond sym缺失: " + pb.sym); pbDpos = new Map(pbPrep.d.map((d, i) => [d, i])); }
  for (let i = 0; i < idx.length; i++) {
    const d = idx[i];
    if (d < (cfg.start || "2014-06-03")) continue;
    let parkNotional = 0;
    if (!pb) {
      if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
    }
    const bars = keys.map((k, m) => maps[m].get(d));
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b) continue;
      const p = pos[k]; if (!p) continue;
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
    let tierMult = 1, corrMult = 1, cgCorr = null, cgCorr60 = null;
    if (dg && dgPrevV != null) {
      if (dgPrevV > dgPeak) dgPeak = dgPrevV;
      const hit = dg.tiers.filter(t => dgPrevV / dgPeak - 1 <= t.dd).length;
      // 恢复/rebase 只在已latch(tier>0)时计数(否则缓跌拖低peak致tier永哑火, 见bt.js同位注释)。
      if (hit > 0) { dgTier = Math.max(dgTier, hit); dgClean = 0; }
      else if (dgTier > 0 && ++dgClean >= (dg.recoverDays || 20)) { dgTier = 0; dgPeak = dgPrevV; dgClean = 0; }
      tierMult = dgTier === 0 ? 1 : dg.tiers[dgTier - 1].mult;
    }
    if (cg) {
      cgCorr = corrMaxWin(cgWinG, i);
      cgCorr60 = corrMaxWin(60, i);
      const hit = (cgCorr != null) ? cg.tiers.filter(t => cgCorr >= t.corr).length : 0;
      if (hit > 0) { cgTier = Math.max(cgTier, hit); cgClean = 0; }
      else if (cgTier > 0) {
        const topCorr = cg.tiers[cgTier - 1].corr, rel = topCorr - cgHyst;
        if (cgCorr != null && cgCorr < rel) { if (++cgClean >= cgRec) { cgTier = 0; cgClean = 0; } }
        else cgClean = 0;
      }
      corrMult = cgTier === 0 ? 1 : cg.tiers[cgTier - 1].mult;
    }
    for (let m = 0; m < keys.length; m++) {
      const k = keys[m], X = PREP[k], b = bars[m]; if (!b || pos[k]) continue;
      const j = dpos[m].get(d) - 1; if (j < 260) continue;
      const lkE = COSTS.locked(b.o, b.h, b.l, X.c[j], COSTS.limitFor(k, d));
      const hh = cfg.don === 55 ? X.hh55 : X.hh20;
      if (hh[j] == null || X.atr20[j] == null || X.c[j] < hh[j] || !G(X, j) || lkE.up) continue;
      const eqv = cash + Object.keys(pos).reduce((a, kk) => { const bb = maps[keys.indexOf(kk)].get(d); return a + pos[kk].qty * (bb ? bb.c : pos[kk].entry); }, 0);
      const teqv = eqv * tierMult * corrMult;             // P-3+P-4: 降档与相关闸连乘只缩新开仓资金, dist/R口径不动
      const dist = cfg.m * X.atr20[j];
      const z = cfg.zisuan === true ? "always" : cfg.zisuan;
      let sd = dist;
      if (z === "always" || (z === "cond" && dist / X.c[j] >= (cfg.condTh || 0.08))) sd = Math.max(sd, COSTS.limitFor(k, d) * b.o);
      let qty = Math.floor((teqv * cfg.risk / sd) / 100) * 100;
      qty = Math.min(qty, Math.floor((teqv * cfg.cap / b.o) / 100) * 100);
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
    // O1(2026-10-06): park计息挪至循环底(当日bars/trades处理完、eq.push前; cNow/cPrev收盘已知, 无前视)
    if (pb) {
      let bRet = 0, cap = 0;
      const bi = pbDpos.get(d);
      if (bi != null && bi >= 1) {
        const cPrev = pbPrep.c[bi - 1], cNow = pbPrep.c[bi];
        if (cPrev && cNow) bRet = cNow / cPrev - 1;
        const w = pb.volWin || 20, pr = pb.partRate != null ? pb.partRate : 0.05;
        let vsum = 0, vcnt = 0;
        for (let kk = bi - w; kk < bi; kk++) if (kk >= 0) { const rr = pbPrep.rows[kk]; if (rr && rr.v != null) { vsum += rr.v; vcnt++; } }
        const adv = vcnt ? vsum / vcnt : 0;
        cap = adv * pr * cPrev;
        if (!(cap >= 0)) cap = 0;
      }
      parkNotional = Math.min(cash, cap);
      const cr = cfg.cashRate ? cfg.cashRate / 244 : 0;
      cash = parkNotional * (1 + bRet) + (cash - parkNotional) * (1 + cr);
    }
    let mv = 0, gapR = 0, stopR = 0;
    for (const kk in pos) {
      const m = keys.indexOf(kk), bb = maps[m].get(d), p = pos[kk], px = bb ? bb.c : p.entry;
      mv += p.qty * px; gapR += p.qty * px * COSTS.limitFor(kk, d) / 1e6 * 100; stopR += Math.max(0, p.qty * (px - p.stop)) / 1e6 * 100;
    }
    const _nav = cash + mv; // B4双写(2026-09-27, 用户圈先观察): 当刻净值口径并行，原固定分母不动
    let gapR_nav = 0, stopR_nav = 0;
    for (const kk in pos) {
      const m = keys.indexOf(kk), bb = maps[m].get(d), p = pos[kk], px = bb ? bb.c : p.entry;
      gapR_nav += p.qty * px * COSTS.limitFor(kk, d) / _nav * 100; stopR_nav += Math.max(0, p.qty * (px - p.stop)) / _nav * 100;
    }
    eq.push({ d, v: _nav, exp: mv / _nav, gapR, stopR, gapR_nav: +gapR_nav.toFixed(3), stopR_nav: +stopR_nav.toFixed(3) });
    if (dg) eq[eq.length - 1].tier = dgTier;
    if (cg) { eq[eq.length - 1].corrMax = cgCorr == null ? null : +cgCorr.toFixed(4); eq[eq.length - 1].corrTier = cgTier; eq[eq.length - 1].corr60 = cgCorr60 == null ? null : +cgCorr60.toFixed(4); }
    if (pb) eq[eq.length - 1].park_notional = +parkNotional.toFixed(2);
    dgPrevV = cash + mv;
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
module.exports = { pf, stats };
