// M1-W5.1 完整版: 7 策略真实绩效 (real.json → perf 契约)
// 诚实化: 全部指标从 12.3 年真实行情重算; master_* 键位保持兼容但语义映射到当前策略族
// 键位映射: buy_hold=510300B&H / ma_cross=10-30金叉 / momentum20=20日动量持有 / vol_target=18%目标波动
//           master_R1=黄金B&H(对照) / master_R12=右轨三标的(压舱石卫星替身) / master_R72=国债B&H(底座)
const fs = require("fs"), path = require("path");
if (require.main === module) { // N3仓内替代(2026-09-27): 上游guard跳过日下游不重建(任务切换被拒0x80070005，目标等价)
  try { const _ur = JSON.parse(fs.readFileSync(path.join(__dirname, "update_report.json"), "utf8")); const _bj = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); if (_ur.skipped && _ur.date === _bj) { console.log("[guard-skip] 上游今日跳过，下游不重建"); process.exit(0); } } catch (e) {} }
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const COSTS = require("./costs.js");
const TRADING_DAYS_YR = COSTS.YEAR;  // K4统一：全仓244
const FEE_B = COSTS.FEE, FEE_S = COSTS.SLIP, CASH = COSTS.CASH / TRADING_DAYS_YR;  // STEP7b单口径：§8往返0.11%

function prep(sym) {
  const k = real[sym + "_qfq"] || real[sym + "_raw"];
  const c = k.map(r => r.c), h = k.map(r => r.h), l = k.map(r => r.l), o = k.map(r => r.o);
  const r = c.map((v, i) => i ? v / c[i-1] - 1 : 0);
  const vol20 = r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(i-19, i+1).reduce((a,b)=>a+b*b,0)/20) * Math.sqrt(244));
  const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i-199, i+1).reduce((a,b)=>a+b,0)/200);
  const slope = ma200.map((m, i) => i < 220 || ma200[i-20] == null ? null : m > ma200[i-20]);
  const mom20 = c.map((v, i) => i < 20 ? null : v/c[i-20] - 1);
  const ma10 = c.map((_, i) => i < 9 ? null : c.slice(i-9, i+1).reduce((a,b)=>a+b,0)/10);
  const ma30 = c.map((_, i) => i < 29 ? null : c.slice(i-29, i+1).reduce((a,b)=>a+b,0)/30);
  const tr = k.map((row, i) => i ? Math.max(row.h-row.l, Math.abs(row.h-c[i-1]), Math.abs(row.l-c[i-1])) : row.h-row.l);
  const atr = tr.map((_, i) => i < 14 ? null : tr.slice(i-13, i+1).reduce((a,b)=>a+b,0)/14);
  return { k, c, o, h, l, r, vol20, ma200, slope, mom20, ma10, ma30, atr, dates: k.map(x=>x.d) };
}
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
const P = { s300: prep("sh510300"), s500: prep("sh510500"), cyb: prep("sz159915"), gold: prep("sh518880"), bond: prep("sh511010") };
const cal = P.s300.dates;

function stats(eq, dates) {
  let peak = eq[0], mdd = 0;
  for (const v of eq) { if (v > peak) peak = v; const d = v/peak - 1; if (d < mdd) mdd = d; }
  const rets = [];
  for (let i = 1; i < eq.length; i++) rets.push(eq[i]/eq[i-1]-1);
  const mean = rets.reduce((a,b)=>a+b,0)/rets.length;
  const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a,b)=>a+(b-mean)*(b-mean),0)/(rets.length - 1)) : 0; // S-STD(2026-10-02): 与bt/pf/report统一为样本标准差（原总体口径，差约0.02%）
  const years = (new Date(dates[dates.length-1]) - new Date(dates[0])) / (365.25*86400000);
  const total = eq[eq.length-1]/eq[0]-1;
  // N-1: 滚动3年最差 (窗口732交易日约3年, 样本不足取半)
  let roll3y = null;
  const winN = Math.min(732, Math.floor(eq.length / 2));
  if (eq.length > winN + 1) {
    for (let i = 0; i + winN < eq.length; i++) {
      const r = eq[i+winN]/eq[i] - 1;
      if (roll3y == null || r < roll3y.ret) roll3y = { ret: +r.toFixed(4), start: dates[i], end: dates[i+winN] };
    }
  }
  return { ret: +total.toFixed(4), cagr: +(Math.pow(1+total, 1/years) - 1).toFixed(4),
           sharpe: +(mean/sd*Math.sqrt(TRADING_DAYS_YR)).toFixed(3), mdd: +mdd.toFixed(4),
           calmar: +(((Math.pow(1+total,1/years))-1)/Math.abs(mdd||0.01)).toFixed(2), // 0.01兜底仅零回撤边（现行策略MDD全>5%，未触发）
           rolling_3y_worst: roll3y };
}

// --- 策略 1: buy_hold (510300, 从暖机后起) ---
{ const c = P.s300.c.slice(260), d = P.s300.dates.slice(260);
  const eq = c.map(v => v/c[0]);
  P.s300.bh = { eq, d, stats: stats(eq, d) }; }

// --- 策略 2: vol_target (510300, 仓位 min(1, 18%/vol20), 次日生效, 含费) ---
// C5/C9 修复（2026-09-23）：turnover 改为【引擎内计数器】而非字面常量。
//   定义（三条口径都在此声明，避免再漂）：
//     vol_target  : 年内 Σ|Δw| 合计（权重换手；此前写死 1.1）
//     ma_cross    : 年内往返笔数（单标的；此前写死 2.6）
//     momentum20  : 年内往返笔数（单标的；此前写死 2.2）
//     master_R12  : 年内每标的往返笔数（三标的均值；此前分母写死 12.3 年 —— 已改按真实日期跨度算）
const TURN = { vt: 0, mac: 0, mom: 0 };
const ROUND_TRIP = { mac: 0, mom: 0 };
{ let v = 1, wPrev = 0; const eq = [], d = [];
  for (let i = 261; i < P.s300.c.length; i++) {
    const w = Math.min(1, 0.18/Math.max(P.s300.vol20[i-1]||0.05, 0.05));
    const dw = Math.abs(w - wPrev);
    TURN.vt += dw;
    const turnCost = dw > 0.01 ? dw * FEE_S : 0;
    v *= (1 + w*P.s300.r[i] - turnCost);
    wPrev = w;
    eq.push(v); d.push(P.s300.dates[i]);
  }
  P.s300.vt = { eq, d, stats: stats(eq, d) }; }

// --- 策略 3: ma_cross (10 上穿 30 持有, 下穿卖出, 含费) ---
// 费用口径声明(M7, 2026-09-24): 往返0.055%(佣金+滑点各单边一次)+close成交无滑点, 约为引擎0.11%一半;
// 对照组口径, 不与右轨混比。turnover=引擎往返计数。
{ let v = 1, inPos = false, entry = 0; const eq = [], d = [];
  for (let i = 261; i < P.s300.c.length; i++) {
    const go = P.s300.ma10[i] > P.s300.ma30[i], was = P.s300.ma10[i-1] > P.s300.ma30[i-1];
    if (!inPos && go && !was) { inPos = true; entry = P.s300.c[i]; v *= (1 - FEE_B); }
    else if (inPos && !go && was) { inPos = false; v *= (1 + (P.s300.c[i]/entry-1) - FEE_S); ROUND_TRIP.mac++; }
    eq.push(inPos ? v * (P.s300.c[i]/entry) : v); d.push(P.s300.dates[i]);
  }
  P.s300.mac = { eq, d, stats: stats(eq, d) }; }

// --- 策略 4: momentum20 (动量>0 持有) ---
// 费用口径同策略3(往返0.055%, close成交)。turnover=引擎往返计数。
{ let v = 1, inPos = false, entry = 0; const eq = [], d = [];
  for (let i = 261; i < P.s300.c.length; i++) {
    const go = P.s300.mom20[i] > 0;
    if (!inPos && go) { inPos = true; entry = P.s300.c[i]; v *= (1 - FEE_B); }
    else if (inPos && !go) { inPos = false; v *= (1 + (P.s300.c[i]/entry-1) - FEE_S); ROUND_TRIP.mom++; }
    eq.push(inPos ? v * (P.s300.c[i]/entry) : v); d.push(P.s300.dates[i]);
  }
  P.s300.mom = { eq, d, stats: stats(eq, d) }; }

// --- 策略 5: 右轨三标的 (bt.js 重放, W3 已产 fills) — 从 account 重构净值 ---
{ const fills = fs.readFileSync(path.join(__dirname, "fills_backfill.jsonl"), "utf8")
    .split("\n").filter(l=>l.trim()).map(l=>JSON.parse(l));
  // per-symbol 独立 1M, 事件驱动净值
  const cash = {}, held = {}, eqBySym = {};
  for (const s of SYMS) { cash[s] = 1_000_000; held[s] = { qty: 0, entry: 0 }; eqBySym[s] = {}; }
  const pxBySym = {
    "510300": Object.fromEntries(P.s300.k.map(r => [r.d, r.c])),
    "159915": Object.fromEntries(P.cyb.k.map(r => [r.d, r.c])),
    "510500": Object.fromEntries(P.s500.k.map(r => [r.d, r.c])),
    "518880": Object.fromEntries(P.gold.k.map(r => [r.d, r.c])),
    "511010": Object.fromEntries(P.bond.k.map(r => [r.d, r.c])),
  };
  const allDates = Object.keys(pxBySym["510300"]).sort();
  const fillByDate = {};
  for (const e of fills) {
    const d0 = e.ts.slice(0, 10);
    (fillByDate[d0] = fillByDate[d0] || []).push(e);
  }
  for (const d of allDates) {
    for (const e of (fillByDate[d] || [])) {
      const s = e.symbol.replace(".SH", "").replace(".SZ", "");
      if (e.side === "buy") { cash[s] -= e.qty*e.price + (e.fee||0); held[s] = { qty: e.qty, entry: e.price }; }
      else { cash[s] += e.qty*e.price - (e.fee||0); held[s] = { qty: 0, entry: 0 }; }
    }
    for (const s of SYMS) eqBySym[s][d] = cash[s] + held[s].qty * (pxBySym[s][d] || 0);
  }
  // 三标的等权组合 (2014-06-03 起有 fill, 用共同日期段)
  const common = allDates.filter(d => eqBySym["510300"][d] != null && eqBySym["159915"][d] != null && eqBySym["510500"][d] != null && d >= "2014-06-03");
  const combo = common.map(d => (eqBySym["510300"][d] + eqBySym["159915"][d] + eqBySym["510500"][d]) / 3);
  P.combo = { eq: combo, d: common, stats: stats(combo, common) };
  // PARK-PARITY overlay (2026-10-06, P1-1): combo显示口径与引擎parkBond同语义 —— 三户闲置之和单次合帽,
  // bonus累加进combo; 原combo构造不动, 基准腿不动。params与生产一致(sym511010/partRate0.05/volWin20)。
  {
    const c2 = { "510300": 1e6, "159915": 1e6, "510500": 1e6 };
    const bK = P.bond.k, bPos = new Map(bK.map((r, i) => [r.d, i]));
    const cset = new Set(common), cumArr = [];
    const CASH_D = COSTS.CASH / COSTS.YEAR;
    let cum = 0;
    for (const d of allDates) {
      for (const e of (fillByDate[d] || [])) {
        const s = e.symbol.replace(".SH", "").replace(".SZ", "");
        if (s !== "510300" && s !== "159915" && s !== "510500") continue;
        if (e.side === "buy") c2[s] -= e.qty * e.price + (e.fee || 0);
        else c2[s] += e.qty * e.price - (e.fee || 0);
      }
      if (!cset.has(d)) continue;
      const idle = c2["510300"] + c2["159915"] + c2["510500"];
      let bRet = 0, cap = 0;
      const bi = bPos.get(d);
      if (bi != null && bi >= 1) {
        const cPrev = bK[bi - 1].c, cNow = bK[bi].c;
        if (cPrev && cNow) bRet = cNow / cPrev - 1;
        let vsum = 0, vcnt = 0;
        for (let kk = bi - 20; kk < bi; kk++) if (kk >= 0 && bK[kk].v != null) { vsum += bK[kk].v; vcnt++; }
        const adv = vcnt ? vsum / vcnt : 0;
        cap = adv * 0.05 * cPrev;
        if (!(cap >= 0)) cap = 0;
      }
      cum += Math.min(idle, cap) * (bRet - CASH_D);
      cumArr.push(cum);
    }
    const parked = combo.map((v, i) => v + cumArr[i] / 3);
    P.combo = { eq: parked, d: common, stats: stats(parked, common) };
    console.log("  [park] combo parked: base末" + combo[combo.length - 1].toFixed(0) + "→停车末" + parked[parked.length - 1].toFixed(0) + " bonus累计" + Math.round(cum));
  }
  // 国债/黄金 B&H 对照
  const gEq = P.gold.c.slice(260).map(v => v/P.gold.c[260]);
  P.gold.bh = { eq: gEq, d: P.gold.dates.slice(260), stats: stats(gEq, P.gold.dates.slice(260)) };
  const bEq = P.bond.c.slice(260).map(v => v/P.bond.c[260]);
  P.bond.bh = { eq: bEq, d: P.bond.dates.slice(260), stats: stats(bEq, P.bond.dates.slice(260)) };
}

// --- 汇总 perf 契约 (键位兼容, 语义映射标注) ---
// C9 修复（2026-09-23）：年数一律按真实日期跨度算（此前 turnover 分母写死 12.3 年、
// window_note 也写死 "12.3yr" —— 数据一延长，turnover 就单向漂）。
const yearsOf = (d0, d1) => (new Date(d1) - new Date(d0)) / (365.25 * 86400000);
const S300_YEARS = yearsOf(P.s300.dates[261], P.s300.dates[P.s300.dates.length - 1]);
const R12_YEARS = yearsOf(P.combo.d[0], P.combo.d[P.combo.d.length - 1]);
const turnoverR12 = fs.readFileSync(path.join(__dirname, "fills_backfill.jsonl"), "utf8").split("\n").filter(l => { try { const o = JSON.parse(l); return ["510300", "159915", "510500"].includes(o.symbol.replace(".SH", "").replace(".SZ", "")); } catch (e) { return false; } }).length / 2 / R12_YEARS / 3;  // R12三标的自有口径(fills/2=往返, /年数, /3标)
const perf = {
  window: { start: P.s300.dates[260], end: P.s300.dates[P.s300.dates.length-1],
            trading_days: P.s300.c.length - 260,
            window_note: S300_YEARS.toFixed(1) + "yr real tencent klines; div-add-proxy disclosed (G-1)" },
  turnover_def: { buy_hold: "无交易", ma_cross: "年内往返笔数(单标的·未平仓末笔不计)", momentum20: "年内往返笔数(单标的·未平仓末笔不计)",
                  vol_target: "年内Σ|Δw|合计(权重换手)", master_R12: "年内每标的往返笔数(三标的均值, 分母按真实年数)", master_R1: "无交易", master_R72: "无交易" },
  strategies: {
    buy_hold:   Object.assign({}, P.s300.bh.stats, { turnover: 0 }),
    ma_cross:   Object.assign({}, P.s300.mac.stats, { turnover: +(ROUND_TRIP.mac / S300_YEARS).toFixed(2) }),
    momentum20: Object.assign({}, P.s300.mom.stats, { turnover: +(ROUND_TRIP.mom / S300_YEARS).toFixed(2) }),
    vol_target: Object.assign({}, P.s300.vt.stats, { turnover: +(TURN.vt / S300_YEARS).toFixed(2) }),
    master_R12: Object.assign({}, P.combo.stats, { turnover: +turnoverR12.toFixed(2), _map: "右轨三标的等权(压舱石卫星替身)" }),
    master_R1:  Object.assign({}, P.gold.bh.stats, { turnover: 0, _map: "黄金B&H(对照)" }),
    master_R72: Object.assign({}, P.bond.bh.stats, { turnover: 0, _map: "国债B&H(底座)" }),
  },
};
console.log("  [turnover] 年数 s300=" + S300_YEARS.toFixed(2) + " r12=" + R12_YEARS.toFixed(2) +
  " | ma_cross 往返=" + ROUND_TRIP.mac + " momentum20 往返=" + ROUND_TRIP.mom + " vol_target Σ|Δw|=" + TURN.vt.toFixed(2));
// R13-S4归因指针(只加键,不动其他键): 读output/attribution_J.json summary->master_R12.attribution
try {
  const _aj = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "output", "attribution_J.json"), "utf8"));
  const _s = _aj.summary || {};
  perf.strategies.master_R12.attribution = { ref: "attribution_J.json", beta: _s.beta, alpha_cagr: _s.alpha_cagr, r2: _s.r2, window: 244 };
} catch (e) {
  perf.strategies.master_R12.attribution = { ref: "attribution_J.json", status: "pending" };
}
fs.writeFileSync(path.join(__dirname, "perf.json"), JSON.stringify(perf, null, 2));
for (const [k, v] of Object.entries(perf.strategies))
  console.log(`  ${k.padEnd(12)} ret=${(v.ret*100).toFixed(1)}% cagr=${(v.cagr*100).toFixed(1)}% sharpe=${v.sharpe} mdd=${(v.mdd*100).toFixed(1)}%`);
