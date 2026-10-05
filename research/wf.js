/* WF expanding 4 folds（只新增文件，不改现有）。
 * 拍板口径：
 * - expanding, 训练起点恒 2014-06-03；F1 IS~2018-12-31→OOS2019-01-01~2020-12-31；
 *   F2 IS~2020-12-31→OOS2021-01~2022-12-31；F3 IS~2022-12-31→OOS2023-01~2024-12-31；
 *   F4 IS~2024-12-31→OOS2025-01-01~2026-09-30（数据尾 2026-09-30，截尾标注）。
 * - 单标的层：symbols 510300/159915/510500/518880/511010；IS 内 K∈{2,3,4} 按 Sharpe 最大选进 OOS，
 *   tie-break 选 E(均值R)大者；冻 K=3 对照同步跑。基参 = bt.base + cashRate:0.01（与 report CFG 一致，
 *   回归锚 30笔/E0.481/CAGR~2.02% 即此口径；裸 base 无 cash 时 CAGR~1.03%，见回归节）。
 * - 跨界持仓按离场日归 OOS：单标的 OOS 指标取 OOS-only bt 独立跑（每 OOS 起点 100 万，可比），
 *   另用全窗 [TRAIN_START, OOS_END] 同 K 跑一次，只数 in<OOS_START && out>=OOS_START 的笔数作透明度披露
 *   （该笔 P&L 不进 IS 也不进 OOS-only 口径，数量级见 cross 列；组合层因 pf 无 end 参数，按全窗一次+切片，
 *   跨界笔天然按离场日 d 归入 OOS 切片）。
 * - 组合层：pf(["510300","159915","518880"], 同 CFG) 全窗一次；eq 按 OOS 日期切片（首值归一后 stats 重算，
 *   CAGR 分母按切片真实长度）；trades 按离场日 d 切分归属。
 * - 暖机：bt/pf 循环从 max(start,260) 起，训练起点 2014-06-03 天然满足（bt.js:69 / pf.js:53 j<260 跳过）。
 * - 证伪线：最差 OOS fold = 5 标的 OOS_sel 平均 E 最低者；取其 pooled（5 标的 OOS_sel trades 按 out 排序拼接）
 *   E≤0 或连亏>7（r<=0 连续计数）或平均 CAGR 与 B&H(510300 同窗 close-to-close) 反侧（符号相反）→ FALSIFIED。
 * - 回归锚：510300 全样本 base+ cash1%+start2014-06-03 复算 ≈30笔/E0.481R/CAGR~2.02%，打印 diff；real.json 缺失 fail-loud；
 *   退出码除崩溃/缺数据恒 0（不断言阈值，FAIL 只打印）。
 */
const fs = require("fs");
const path = require("path");
const DATA = __dirname + "/real.json";
if (!fs.existsSync(DATA)) throw new Error("[wf] 仓库数据缺失: " + DATA + " —— 拒绝静默降级，请先跑 research/update.js");
const { bt, summarize, base, PREP } = require("./bt.js");
const { pf, stats } = require("./pf.js");

const TRAIN_START = "2014-06-03";
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
const PF_KEYS = ["510300", "159915", "518880"];
const CFG0 = Object.assign({}, base, { cashRate: 0.01, start: TRAIN_START });
const FOLDS = [
  { f: "F1", isEnd: "2018-12-31", oos: ["2019-01-01", "2020-12-31"], trunc: false },
  { f: "F2", isEnd: "2020-12-31", oos: ["2021-01-01", "2022-12-31"], trunc: false },
  { f: "F3", isEnd: "2022-12-31", oos: ["2023-01-01", "2024-12-31"], trunc: false },
  { f: "F4", isEnd: "2024-12-31", oos: ["2025-01-01", "2026-09-30"], trunc: true },
];
const KS = [2, 3, 4];

function maxConsec(trades) {
  let mx = 0, cur = 0;
  for (const t of trades) { if (t.r <= 0) { cur++; if (cur > mx) mx = cur; } else cur = 0; }
  return mx;
}
function poolStats(trades) { // trades: [{r}] pooled mean/sd/t/win/payoff/maxConsec
  const R = trades.map(t => t.r);
  const n = R.length;
  const mean = n ? R.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(R.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  const win = n ? R.filter(x => x > 0).length / n : 0;
  const w = R.filter(x => x > 0), l = R.filter(x => x <= 0);
  const aw = w.length ? w.reduce((a, b) => a + b, 0) / w.length : 0;
  const al = l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0;
  return { n, mean, sd, t: mean / (sd / Math.sqrt(n || 1) || 1e-9), win, aw, al, payoff: aw / Math.abs(al || 1e-9), maxConsec: maxConsec(trades) };
}
function bhCAGR(sym, oosStart, oosEnd) { // close-to-close buy@oosStart收盘 hold至oosEnd收盘
  const X = PREP[sym];
  let i0 = X.d.findIndex(d => d >= oosStart);
  let i1 = -1;
  for (let i = X.n - 1; i >= 0; i--) if (X.d[i] <= oosEnd) { i1 = i; break; }
  if (i0 < 0 || i1 < 0 || i1 <= i0) return { cagr: null, n: 0 };
  const n = i1 - i0;
  return { cagr: Math.pow(X.c[i1] / X.c[i0], 244 / n) - 1, n, p0: X.c[i0], p1: X.c[i1] };
}
function selK(cands) { // cands:[{K,s}] 按Sharpe选，tie-break选E大；Sharpe 非有限（n=0简并Inf）视为 -Inf 不选中；全简并回退K=3
  const eff = s => (Number.isFinite(s.sharpe) ? s.sharpe : -Infinity);
  const arr = cands.slice().sort((a, b) => {
    const d = eff(b.s) - eff(a.s);
    if (Math.abs(d) > 1e-12) return d;
    return b.s.mean - a.s.mean;
  });
  const allDeg = cands.every(c => !Number.isFinite(c.s.sharpe));
  return { K: allDeg ? 3 : arr[0].K, fallback: allDeg, order: arr.map(c => c.K) };
}
const F2 = x => (x == null || !Number.isFinite(x) ? "-" : (+x).toFixed(2));
const F3 = x => (x == null || !Number.isFinite(x) ? (x === Infinity ? "Inf" : "-") : (+x).toFixed(3));

// ---------- 单标的层 ----------
const cells = []; // per sym per fold
for (const FL of FOLDS) {
  const [os, oe] = FL.oos;
  for (const sym of SYMS) {
    const cands = KS.map(K => {
      const r = bt(sym, Object.assign({}, CFG0, { K, start: TRAIN_START, end: FL.isEnd }));
      return { K, r, s: summarize(r), mc: maxConsec(r.trades) };
    });
    const { K: Ksel, fallback } = selK(cands);
    const isSel = cands.find(c => c.K === Ksel), isFro = cands.find(c => c.K === 3);
    const roS = bt(sym, Object.assign({}, CFG0, { K: Ksel, start: os, end: oe }));
    const roF = bt(sym, Object.assign({}, CFG0, { K: 3, start: os, end: oe }));
    const soS = summarize(roS), soF = summarize(roF);
    // 跨界诊断：全窗到 OOS_END 同K，数 in<os && out>=os
    const fullS = bt(sym, Object.assign({}, CFG0, { K: Ksel, start: TRAIN_START, end: oe })).trades;
    const fullF = bt(sym, Object.assign({}, CFG0, { K: 3, start: TRAIN_START, end: oe })).trades;
    const crossS = fullS.filter(t => t.in < os && t.out >= os).length;
    const crossF = fullF.filter(t => t.in < os && t.out >= os).length;
    cells.push({
      fold: FL.f, sym, Ksel, fallback, Kfro: 3,
      IS: Object.fromEntries(cands.map(c => [c.K, { n: c.s.n, E: +c.s.mean.toFixed(4), sharpe: c.s.sharpe, cagr: c.s.cagr, mc: c.mc }])),
      IS_sel: { n: isSel.s.n, E: isSel.s.mean, sharpe: isSel.s.sharpe, cagr: isSel.s.cagr },
      OOS_sel: { n: soS.n, E: soS.mean, sd: soS.sd, t: soS.t, win: soS.win, payoff: soS.payoff, cagr: soS.cagr, mdd: soS.mdd, vol: soS.vol, sharpe: soS.sharpe, mc: maxConsec(roS.trades) },
      OOS_fro: { n: soF.n, E: soF.mean, cagr: soF.cagr, sharpe: soF.sharpe, mc: maxConsec(roF.trades) },
      dE: soS.mean - soF.mean, dCAGRpp: (soS.cagr - soF.cagr) * 100,
      cross_sel: crossS, cross_fro: crossF,
      _oosTradesSel: roS.trades.map(t => ({ out: t.out, r: t.r })), // 仅内存拼接用
    });
  }
}
// per fold 聚合（5标的平均 + pooled 拼接）
const perFold = FOLDS.map(FL => {
  const cs = cells.filter(c => c.fold === FL.f);
  const avg = a => a.reduce((x, y) => x + y, 0) / a.length;
  const med = a => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const pooled = poolStats(cs.flatMap(c => c._oosTradesSel));
  const bh = bhCAGR("510300", FL.oos[0], FL.oos[1]);
  return {
    fold: FL.f, oos: FL.oos, trunc: FL.trunc,
    Ksel: Object.fromEntries(cs.map(c => [c.sym, c.Ksel])),
    avgE_sel: avg(cs.map(c => c.OOS_sel.E)), medE_sel: med(cs.map(c => c.OOS_sel.E)),
    avgE_fro: avg(cs.map(c => c.OOS_fro.E)), avgCAGR_sel: avg(cs.map(c => c.OOS_sel.cagr)),
    avgCAGR_fro: avg(cs.map(c => c.OOS_fro.E !== undefined ? c.OOS_fro.cagr : 0)),
    dE_avg: avg(cs.map(c => c.dE)), dCAGRpp_avg: avg(cs.map(c => c.dCAGRpp)),
    cross_tot_sel: cs.reduce((a, c) => a + c.cross_sel, 0), cross_tot_fro: cs.reduce((a, c) => a + c.cross_fro, 0),
    pooled, bh510300_cagr: bh.cagr,
  };
});
// 汇总
const allSelTrades = cells.flatMap(c => c._oosTradesSel);
const pooledAll = poolStats(allSelTrades);
const avgE_folds = perFold.map(p => p.avgE_sel);
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;
const med = a => { const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const worstFold = perFold.slice().sort((a, b) => a.avgE_sel - b.avgE_sel)[0];
const worstCells = cells.filter(c => c.fold === worstFold.fold);
const worstPooled = poolStats(worstCells.flatMap(c => c._oosTradesSel));
const worstAvgCAGR = mean(worstCells.map(c => c.OOS_sel.cagr));
const worstBH = bhCAGR("510300", worstFold.oos[0], worstFold.oos[1]);
const oppSide = worstBH.cagr != null && Math.sign(worstAvgCAGR) !== Math.sign(worstBH.cagr) && Math.abs(worstAvgCAGR) > 1e-9 && Math.abs(worstBH.cagr) > 1e-9;
const verdict = (worstPooled.mean <= 0 || worstPooled.maxConsec > 7 || oppSide) ? "FALSIFIED" : "NOT-FALSIFIED";

// ---------- 组合层：全窗一次 + 切片 ----------
const pfFull = pf(PF_KEYS, Object.assign({}, CFG0));
const pfFullStats = stats(pfFull.eq);
const pfFullE = pfFull.trades.length ? pfFull.trades.map(t => t.r).reduce((a, b) => a + b, 0) / pfFull.trades.length : 0;
const pfFolds = FOLDS.map(FL => {
  const [os, oe] = FL.oos;
  const seg = pfFull.eq.filter(p => p.d >= os && p.d <= oe);
  const norm = seg.map((p, i) => Object.assign({}, p, { v: p.v / seg[0].v * 1e6 }));
  const st = seg.length > 1 ? stats(norm) : null;
  const tr = pfFull.trades.filter(t => t.d >= os && t.d <= oe);
  const ps = poolStats(tr);
  return { fold: FL.f, oos: FL.oos, trunc: FL.trunc, eqLen: seg.length, stats: st, n: tr.length, E: ps.mean, mc: ps.maxConsec, win: ps.win };
});

// ---------- 回归锚 ----------
const regRes = bt("510300", Object.assign({}, base, { cashRate: 0.01, start: "2014-06-03" }));
const regS = summarize(regRes);
const ANCH = { n: 30, E: 0.481, CAGR: 0.0202 };
const regDiff = { dn: regS.n - ANCH.n, dE: regS.mean - ANCH.E, dCAGRpp: (regS.cagr - ANCH.CAGR) * 100 };
const regPass = Math.abs(regDiff.dn) <= 2 && Math.abs(regDiff.dE) <= 0.05 && Math.abs(regDiff.dCAGRpp) <= 0.5;
const dataLast = {};
for (const k of SYMS) dataLast[k] = PREP[k].d[PREP[k].n - 1];

// ---------- 落盘 ----------
const out = {
  meta: {
    train_start: TRAIN_START, symbols: SYMS, pf_keys: PF_KEYS, folds: FOLDS, Kset: KS,
    cfg: { don: CFG0.don, gate: CFG0.gate, m: CFG0.m, risk: CFG0.risk, cap: CFG0.cap, zisuan: CFG0.zisuan, fee: CFG0.fee, slip: CFG0.slip, cashRate: CFG0.cashRate, regimeExit: CFG0.regimeExit },
    select_rule: "IS内K∈{2,3,4}按Sharpe最大选进OOS，tie-break(|ΔSh|<1e-12)选E大者；Sharpe非有限(n=0简并)视为-Inf，全简并回退K=3",
    attribution: "单标的OOS为OOS-only独立跑(起点100万)；cross列=全窗同K下in<OOS_START&&out>=OOS_START笔数(该笔P&L不进任一口径，仅披露)；组合层为全窗一次+eq切片(首值归一)stats重算、trades按离场日d归属",
    warmup: "bt/pf循环从max(start,260)起，训练起点2014-06-03天然满足",
    data_last: dataLast,
  },
  regression: { recomputed: { n: regS.n, E: regS.mean, CAGR: regS.cagr, sharpe: regS.sharpe }, anchor: ANCH, diff: regDiff, pass: regPass },
  single_cells: cells.map(c => { const { _oosTradesSel, ...rest } = c; return rest; }),
  per_fold: perFold,
  summary_single: {
    OOS_avgE_mean: mean(avgE_folds), OOS_avgE_median: med(avgE_folds),
    worst_fold: worstFold.fold, worst_avgE: worstFold.avgE_sel,
    pooled_all_OOS_sel: pooledAll,
    note_CAGR: "CAGR不可跨独立账户拼接；pooled仅拼接trades重算n/E/sd/t/win/payoff/连亏，CAGR汇总用各cell均值/中位",
    meanCAGR_cells: mean(cells.map(c => c.OOS_sel.cagr)), medCAGR_cells: med(cells.map(c => c.OOS_sel.cagr)),
  },
  portfolio: {
    full: { eqLen: pfFull.eq.length, n: pfFull.trades.length, E: pfFullE, stats: pfFullStats },
    per_fold: pfFolds,
  },
  falsification: {
    worst_fold: worstFold.fold, oos: worstFold.oos,
    pooled_E: worstPooled.mean, pooled_n: worstPooled.n, pooled_maxConsec: worstPooled.maxConsec,
    avgCAGR_sel: worstAvgCAGR, bh510300_cagr: worstBH.cagr, opposite_side: oppSide,
    rule: "worst fold(5标的OOS_sel平均E最低) pooled E≤0 或连亏>7 或平均CAGR与B&H反侧 → FALSIFIED",
    verdict,
  },
};
fs.mkdirSync(path.join(__dirname, "..", "output"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "..", "output", "wf_exp.json"), JSON.stringify(out, null, 1), "utf8");

// ---------- 控制台一张表 ----------
console.log("=== WF expanding 4 folds | IS:2014-06-03~isEnd→OOS | base Don55+ma200+slope m2 risk1% cap40% cash1% | K∈{2,3,4}IS-Sharpe选/FROZEN K=3 ===");
console.log("fold OOS(sym)          Ksel IS_Sh(2/3/4)→pick   OOS_sel[n E Sh CAGR% mc]      OOS_fro[n E CAGR%]   dE    dCAGRpp crossS/F");
for (const c of cells) {
  const is = c.IS;
  const L = `${c.fold} ${c.sym}${FOLDS.find(f => f.f === c.fold).trunc ? "*" : " "}`;
  console.log(
    L.padEnd(22) + String(c.Ksel).padStart(2) + (c.fallback ? "(fb)" : "    ") +
    ` ${F3(is[2].sharpe)}/${F3(is[3].sharpe)}/${F3(is[4].sharpe)}` +
    `  S[${String(c.OOS_sel.n).padStart(2)} ${F3(c.OOS_sel.E).padStart(6)} ${F2(c.OOS_sel.sharpe).padStart(6)} ${(c.OOS_sel.cagr * 100).toFixed(2).padStart(6)} ${String(c.OOS_sel.mc).padStart(2)}]` +
    `  F[${String(c.OOS_fro.n).padStart(2)} ${F3(c.OOS_fro.E).padStart(6)} ${(c.OOS_fro.cagr * 100).toFixed(2).padStart(6)}]` +
    ` ${F3(c.dE).padStart(6)} ${c.dCAGRpp.toFixed(2).padStart(7)} ${c.cross_sel}/${c.cross_fro}`
  );
}
console.log("--- fold聚合(5标的平均; pool=5标的OOS_sel拼接; BH=510300同窗B&H) ---");
for (const p of perFold) {
  console.log(`${p.fold} ${p.oos[0]}~${p.oos[1]}${p.trunc ? "(截尾)" : ""} Ksel[${SYMS.map(s => p.Ksel[s]).join("")}] avgE_S=${F3(p.avgE_sel)} medE_S=${F3(p.medE_sel)} avgE_F=${F3(p.avgE_fro)} dE=${F3(p.dE_avg)} dCAGRpp=${p.dCAGRpp_avg.toFixed(2)} cross=${p.cross_tot_sel}/${p.cross_tot_fro} | pool[n${p.pooled.n} E${F3(p.pooled.mean)} mc${p.pooled.maxConsec}] avgCAGR_S ${(p.avgCAGR_sel * 100).toFixed(2)}% BH ${(p.bh510300_cagr * 100).toFixed(2)}%`);
}
console.log("--- 组合层 pf[510300,159915,518880]全窗一次+切片(K=3同CFG; eq首值归一stats重算; trades按离场日d) ---");
console.log(`FULL eq${pfFull.eq.length} n${pfFull.trades.length} E${F3(pfFullE)} CAGR${(pfFullStats.cagr * 100).toFixed(2)}% DD${(pfFullStats.dd * 100).toFixed(1)}% Sh${F2(pfFullStats.sharpe)}`);
for (const p of pfFolds) {
  console.log(`${p.fold} ${p.oos[0]}~${p.oos[1]}${FOLDS.find(f => f.f === p.fold).trunc ? "(截尾)" : ""} eqLen${p.eqLen} CAGR${(p.stats.cagr * 100).toFixed(2)}% DD${(p.stats.dd * 100).toFixed(1)}% Sh${F2(p.stats.sharpe)} | trades n${p.n} E${F3(p.E)} mc${p.mc} win${(p.win * 100).toFixed(0)}%`);
}
console.log("--- 汇总 ---");
console.log(`单标的 OOS(20cells pooled_sel): n${pooledAll.n} E${F3(pooledAll.mean)} sd${F2(pooledAll.sd)} t${F2(pooledAll.t)} win${(pooledAll.win * 100).toFixed(0)}% payoff${F2(pooledAll.payoff)} mc${pooledAll.maxConsec} | fold平均E 均值${F3(mean(avgE_folds))} 中位${F3(med(avgE_folds))} 最差${worstFold.fold}(${F3(worstFold.avgE_sel)})`);
console.log(`证伪线: 最差fold=${worstFold.fold} pooledE=${F3(worstPooled.mean)}(n${worstPooled.n}) mc=${worstPooled.maxConsec} avgCAGR=${(worstAvgCAGR * 100).toFixed(2)}% vs BH510300=${(worstBH.cagr * 100).toFixed(2)}% 反侧=${oppSide ? "Y" : "N"} => ${verdict}`);
console.log(`回归锚: 510300全样本(base+cash1%,2014-06-03~) n=${regS.n} E=${regS.mean.toFixed(4)}R CAGR=${(regS.cagr * 100).toFixed(3)}% | 锚 n=30 E=0.481 CAGR=2.02% | diff dn=${regDiff.dn} dE=${regDiff.dE.toFixed(4)} dCAGRpp=${regDiff.dCAGRpp.toFixed(3)} => ${regPass ? "REG-PASS" : "REG-FAIL"}`);
console.log(`落盘 output/wf_exp.json | * =F4 OOS截尾至数据尾${dataLast["510300"]} | 退出码恒0(崩溃/缺数据除外)`);
