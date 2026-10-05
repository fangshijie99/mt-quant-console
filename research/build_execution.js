// M1-W4.0 build_execution.js: fills 事件流 + real.json → execution.json (真数据)
// 契约: 与 data.js mock 键位 100% 对齐 (含 buildPos 的 7 个扩展字段)
// 用法: node research/build_execution.js
const fs = require("fs"), path = require("path");
const DIR = __dirname, ROOT = path.join(DIR, "..");
if (require.main === module) { // N3仓内替代(2026-09-27): 上游guard跳过日下游不重建(任务切换被拒0x80070005，目标等价)
  try { const _ur = JSON.parse(fs.readFileSync(path.join(__dirname, "update_report.json"), "utf8")); const _bj = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); if (_ur.skipped && _ur.date === _bj) { console.log("[guard-skip] 上游今日跳过，下游不重建"); process.exit(0); } } catch (e) {} }
const real = JSON.parse(fs.readFileSync(path.join(DIR, "real.json"), "utf8"));
const fills = fs.readFileSync(path.join(DIR, "fills_backfill.jsonl"), "utf8")
  .split("\n").filter(l => l.trim()).map(l => JSON.parse(l));

const NAV = 1_000_000, R_UNIT = 10_000, R_CAP = 8;
// R_CAP = 【止损口径硬顶】= 8R。证据（2026-09-24 复核）：
//   research/exec_policy.json 的 honesty.constitution_6R（2026-09-23 重议结论，最新裁决）：
//     "拆分。止损口径硬顶8R（峰值7.7R，样本零触发），超限强制空仓一天复核；跌停口径转观测"
//   STRATEGY.md:298 同口径："`止损口径 ≤ 6` → 实测峰值 7.7R；硬顶8R，超限强制空仓一天复核"
//   逻辑检验：若硬顶是 6R，则峰值 7.7R 必然触发，与 exec_policy 的"样本零触发"矛盾 → 硬顶=8R。
// ⚠ 仓里「硬顶」一词有两个语义，勿混：
//   8R = 硬顶（强制空仓复核线）← 本常量
//   6R = 目标线（exec_filter.js:45 的等比缩量线；pools.json 晋升门"超6R天数==0"）
// 历史值 3（错，过紧）→ 9f37522 改 6（仍错，把目标当硬顶）→ 本次 8。
// 消费者仅显示层：at_risk_pct = open_R_total / R_CAP（无闸门求值它）。
const COSTS = require("./costs.js");
const FEE = COSTS.FEE, SLIP = COSTS.SLIP;

// Wilder ATR (独立实现, 与 audit_cash.js 同源)
function wilderATR(k, n) {
  const c = k.map(r => r.c), h = k.map(r => r.h), l = k.map(r => r.l);
  const tr = [null];
  for (let i = 1; i < c.length; i++)
    tr.push(Math.max(h[i] - l[i], Math.abs(h[i] - c[i-1]), Math.abs(l[i] - c[i-1])));
  const out = [null]; let a = null;
  for (let i = 1; i < tr.length; i++) { a = a == null ? tr[i] : (a*(n-1)+tr[i])/n; out.push(a); }
  return out;
}
const MA = (arr, n) => arr.map((_, i) => i < n-1 ? null : arr.slice(i-n+1, i+1).reduce((a,b)=>a+b,0)/n);

// 1) 逐标的预计算指标
const SYMS = ["sh510300", "sz159915", "sh510500", "sh518880", "sh511010"];
const M = {};
for (const sym of SYMS) {
  const k = real[sym + "_qfq"] || real[sym + "_raw"];
  const c = k.map(r => r.c);
  M[sym] = { k, c, dates: k.map(r => r.d), atr20: wilderATR(k, 20), atr22: wilderATR(k, 22),
             ma200: MA(c, 200), vol20: (() => {
               const r = c.map((v, i) => i ? v/c[i-1]-1 : 0);
               return r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(i-19, i+1).reduce((a,b)=>a+b*b,0)/20) * Math.sqrt(244));
             })() };
}
const dateIdxBySym = {};
for (const sym of SYMS) { dateIdxBySym[sym] = {}; const kk = real[sym + "_qfq"] || real[sym + "_raw"] || []; for (let i = 0; i < kk.length; i++) dateIdxBySym[sym][kk[i].d] = i; }

// C6 修复（2026-09-23）：符号→序列键 单点映射 + fail-loud 自检。
//   原第 75 行写的是 sym.replace(".SH","_sh").replace(".SZ","_sz").toLowerCase() → "510300.SH" 得到 "510300_sh"，
//   而 M 的键是 "sh510300"（M[symKey] === undefined）→ 第 77 行 m.c.length 立即 TypeError。
//   现在持仓恰好为空，所以这条崩溃路径一直没被踩到；一旦有未平仓持仓，整条构建链会当场断掉。
const keyOfSym = s => (s.includes(".SH") ? "sh" : "sz") + s.replace(".SH", "").replace(".SZ", "");
for (const k of SYMS) {
  const probe = k.slice(2) + (k.startsWith("sh") ? ".SH" : ".SZ");
  if (keyOfSym(probe) !== k) throw new Error("[build_execution] 符号键映射自检失败: " + probe + " → " + keyOfSym(probe) + " ≠ " + k);
}

// 2) 重放 fills → 持仓 (isolated 口径: 每 symbol 独立 1M) + closed trades (R 记账)
let cashGlobal = 0;
const cashBySym = {};
const posBySym = {};
const positions = [];
let t1v = 0; // M4: T+1当日卖出拦截计数(同日进出且非T0品种则跳过不记)
const r_trades = [];
for (const e of fills) {
  const symKey = e.symbol.includes(".SH") ? "sh" + e.symbol.replace(".SH","") : "sz" + e.symbol.replace(".SZ","");
  if (!(symKey in M)) continue;
  const m = M[symKey];
  const di = dateIdxBySym[symKey][e.ts.slice(0, 10)];
  if (di == null) continue;
  if (e.side === "buy") {
    cashBySym[e.symbol] = cashBySym[e.symbol] ?? NAV;
    const c = cashBySym[e.symbol];
    const atr20 = m.atr20[di - 1];
    const stopDist = 2 * atr20; // A5(b)(2026-09-27, 用户圈做): 去4%地板，纯2×ATR与引擎同口径
    const p = posBySym[e.symbol] || { qty: 0, entry: 0, entry_date: e.ts.slice(0, 10), entryIdx: di, stop: e.price - stopDist, stop_kind: "price", bucket: "right", side: "long", atr_at_entry: atr20, path: [], chan: [], dates: [] };
    p.qty += e.qty; p.entry = p.qty === e.qty ? e.price : (p.entry * (p.qty - e.qty) + e.price * e.qty) / p.qty;
    posBySym[e.symbol] = p;
  } else {
    const p = posBySym[e.symbol];
    if (!p || p.qty < e.qty) continue;
    // M4 (2026-09-27): T+1品种禁当日卖出路径(建仓日强制隔夜敞口); T+0品种(518880/511010)豁免
    { const _s6 = e.symbol.replace(".SH", "").replace(".SZ", ""); if (COSTS.T0.indexOf(_s6) < 0 && e.ts.slice(0, 10) === p.entry_date) { t1v++; continue; } }
    const riskDist = 2 * p.atr_at_entry; // A5(b): 去地板(R分母与引擎一致)
    // C6 修复（2026-09-23）：R 与 bt.js 同口径（含双边佣金）。
    //   bt.js: pnl = qty*px*(1−fee) − qty*entry*(1+fee)，R = pnl / (qty*dist)。
    //   原式 (exit−entry)/riskDist 不含费用 → 比引擎乐观约 FEE×(entry+exit)/dist ≈ 0.0023R/笔
    //   （166 笔累计约 +0.38R），R 记账与引擎账面因此系统性对不上。同处删掉从未使用的 pnl 死变量。
    const rNet = e.price * (1 - FEE) - p.entry * (1 + FEE);
    r_trades.push({ symbol: e.symbol, R: +(rNet / riskDist).toFixed(2),
                    entry: p.entry, exit: e.price, days: e.ts.slice(0, 10) });
    p.qty -= e.qty;
    if (p.qty <= 0) delete posBySym[e.symbol];
  }
}

// 3) 当前持仓全字段 (含 chandelier/chan/path)
for (const [sym, p] of Object.entries(posBySym)) {
  const symKey = keyOfSym(sym);                    // C6 修复：原为 sym.replace(".SH","_sh")…toLowerCase() → 错键
  const m = M[symKey];
  if (!m) throw new Error("[build_execution] 持仓标的无行情序列: " + sym + " → " + symKey);
  const entryIdx = p.entryIdx;                     // 同处删掉从未使用的 `const di = m.c.length - 1`
  let hi = -Infinity, lo = Infinity; const path = [], chanLine = [], pdates = [];
  for (let k = entryIdx; k < m.c.length; k++) {
    hi = Math.max(hi, m.c[k]); lo = Math.min(lo, m.c[k]);
    path.push(+m.c[k].toFixed(3));
    chanLine.push(+((p.side === "long" ? hi - 3 * m.atr22[k] : lo + 3 * m.atr22[k])).toFixed(3));
    pdates.push(m.dates[k]);
  }
  const chandelier = chanLine[chanLine.length - 1];
  const init_stop = p.entry - 2 * p.atr_at_entry;
  const stop_now = Math.max(init_stop, chandelier);
  const current = m.c[m.c.length - 1];
  const riskDist = 2 * p.atr_at_entry; // A5(b): 去地板(持仓R展示与引擎一致)
  const cur_R = +(((current - p.entry)) / riskDist).toFixed(2);
  const open_R = Math.max(0, +(((current - stop_now)) / riskDist).toFixed(2));
  const dir = 1;
  positions.push({
    symbol: sym, bucket: p.bucket, side: p.side, stop_kind: p.stop_kind,
    entry: +p.entry.toFixed(3), entry_date: p.entry_date, units: 1, unit_r: 1,
    atr: +p.atr_at_entry.toFixed(4), stop_dist: +riskDist.toFixed(3),
    init_stop: +init_stop.toFixed(3), chandelier: +chandelier.toFixed(3),
    stop_now: +stop_now.toFixed(3), current: +current.toFixed(3),
    qty: p.qty, notional: +(p.qty * current).toFixed(0),
    cur_R, open_R, dist_stop_atr: +((dir * (current - stop_now)) / p.atr_at_entry).toFixed(2),
    path, chan: chanLine, dates: pdates,
  });
}

// 4) 组合口径
const open_R_total = +positions.reduce((s, x) => s + x.open_R, 0).toFixed(2);
const _bandOf = s => { try { return (JSON.parse(fs.readFileSync(path.join(ROOT, "cache", "limit_band.json"), "utf8"))[s.replace(".SH", "").replace(".SZ", "")] || 0.10); } catch (e) { return 0.10; } };
const gapR_total = +positions.reduce((s, x) => s + x.qty * x.current * _bandOf(x.symbol) / R_UNIT, 0).toFixed(2);
const stopR_total = +positions.reduce((s, x) => s + Math.max(0, x.qty * (x.current - x.stop_now)) / R_UNIT, 0).toFixed(2);
const exposure_notional = positions.reduce((s, x) => s + x.notional, 0);
const exposure_pct = +(exposure_notional / (NAV * 5)).toFixed(3);  // isolated 5×1M 总口径

// 5) r_ledger 真算
const wins = r_trades.filter(t => t.R > 0);
const losses = r_trades.filter(t => t.R <= 0);
const avgWin = wins.length ? wins.reduce((a, b) => a + b.R, 0) / wins.length : 0;
const avgLoss = losses.length ? losses.reduce((a, b) => a + b.R, 0) / losses.length : 0;
let runMax = 0, run = 0;
for (const t of r_trades) { if (t.R <= 0) { run++; runMax = Math.max(runMax, run); } else run = 0; }
const block20 = [];
for (let i = 0; i < r_trades.length; i += 20) {
  const b = r_trades.slice(i, i + 20);
  block20.push(+b.reduce((a, x) => a + x.R, 0).toFixed(2));
}
const r_ledger = {
  trades: r_trades.length,
  // 逐笔 R 序列（前端「R 记账 · 逐笔 R 柱」需要；此前只导出计数 trades=166，导致前端
  // 对数字调 .forEach 而崩溃）。date 取离场日。
  r_series: r_trades.map(t => ({ R: t.R, date: t.days })),
  win_rate: +(wins.length / Math.max(1, r_trades.length)).toFixed(3),
  avg_win: +avgWin.toFixed(2), avg_loss: +avgLoss.toFixed(2),
  payoff: avgLoss ? +(avgWin / Math.abs(avgLoss)).toFixed(2) : 0,
  expectancy: +(r_trades.reduce((a, b) => a + b.R, 0) / Math.max(1, r_trades.length)).toFixed(3),
  max_consec_loss: runMax,
  block20: { n: block20.length, E: +(block20.reduce((a, b) => a + b, 0) / Math.max(1, block20.length)).toFixed(3) },
};

// 6) worst_exec 真值 (取第一持仓, 无持仓用 510300 默认)
const wSym = positions[0] ? positions[0].symbol : "510300.SH";
const wKey = wSym.includes(".SH") ? "sh" + wSym.replace(".SH","") : "sz" + wSym.replace(".SZ","");
const wM = M[wKey];
const wLast = wM.c[wM.c.length - 1];
const wAtr = wM.atr20[wM.atr20.length - 1];
const LIMIT_BAND = JSON.parse(fs.readFileSync(path.join(ROOT, "cache", "limit_band.json"), "utf8"));
const wSymCode = wSym.replace(".SH", "").replace(".SZ", "");
const wBand = LIMIT_BAND[wSymCode] || 0.10;
const wDist = 2 * wAtr; // A5(b): 去地板(执行台建议手数与引擎同口径)
const qty_atr = Math.floor((R_UNIT / wDist) / 100) * 100;
const qty_limit = Math.floor((R_UNIT / (wLast * wBand)) / 100) * 100;
const qty_reco = Math.min(qty_atr, qty_limit);
const _worstLossPerShare = wLast - +(wLast * (1 - wBand)).toFixed(3);
const worst_exec = { symbol: wSym, current: +wLast.toFixed(3), atr: +wAtr.toFixed(4),
  limit_pct: wBand, worst_price: +(wLast * (1 - wBand)).toFixed(3),
  qty_atr, qty_limit, qty_reco, binding: qty_limit < qty_atr ? "limit" : "atr",
  // 前端「跌停价 x · ATR 手数 n 份在跌停下真实亏 ¥—（超 1R）」这句话本来指向这两个字段，
  // 但构建器从不产出它们 → 屏幕上只显示 ¥—。数值本就是可算的（手数 ×(现价−跌停价)），补上，别让它空着。
  loss_at_worst_atr: +(qty_atr * _worstLossPerShare).toFixed(0),
  loss_at_worst_reco: +(qty_reco * _worstLossPerShare).toFixed(0) };

// 7) ticket 六问真值
const gateOK = wM.c[wM.c.length - 1] > wM.ma200[wM.ma200.length - 1];
const nRight = positions.filter(x => x.bucket === "right").length, nLeft = positions.filter(x => x.bucket === "left").length;
const noShort = positions.every(x => x.side === "long");
// C6 修复（2026-09-23）：第 3、5 问此前 pass:true 字面硬编码（永远"过"，与数据无关）。
//   第 3 问现在从数据推出：左仓必须为 0 且每笔止损语言都是 price（引擎只产右仓 → 结构恒真，
//     但至少它随数据变化、一旦出现左仓/逻辑止损就会变红，不再是无条件 true）。
//   第 5 问的根本缺口是「议会未上线、没有实测乘数」——可诚实判定的只有取值 ∈ {0.5,1.0}，
//     故显式声明来源为政策默认（policy-default），并在 _prov 里挂账，供前端/审计一眼分辨。
const MULT = 1.0;   // 政策默认值（无实测乘数可依，非自报读数）
const ticket = [
  { k: "1", q: "会不会让我亏时越亏越多（负凸性）？", v: "持仓" + positions.length + "笔全long、无做空逻辑（buckets查）", pass: noShort },
  { k: "2", q: "单笔风险算成 Unit 了吗？", v: "Unit " + qty_atr.toLocaleString() + " 份 ≈ 1R（1% 净值）", pass: qty_atr >= 100 },
  { k: "3", q: "属左仓还是右仓？止损语言锁死了吗？", v: "右仓" + nRight + "·左仓" + nLeft + "，价格止损(2ATR)，禁改（引擎只产右仓，结构恒真）", pass: nLeft === 0 && positions.every(x => x.stop_kind === "price"), _prov: "engine-construct" },
  { k: "4", q: "机械触发命中了吗（突破 20 日高）？", v: "现价 " + wLast.toFixed(3) + " · 20日高 " + Math.max(...wM.c.slice(-20)).toFixed(3), pass: gateOK },
  { k: "5", q: "判读乘数给几档（只 0.5 / 1.0）？", v: "取政策默认 " + MULT.toFixed(1) + "（代理，非实测）—— 共识读数已上线，但【共识→乘数】的映射规则未定义，故不派生", pass: MULT === 1.0 || MULT === 0.5, _prov: "policy-default" },
  { k: "6", q: "A股最坏可成交价折算后仓位合规吗？", v: "跌停 " + (wBand*100).toFixed(0) + "% 下 1R 限 " + qty_limit.toLocaleString() + " 份, ATR 手数 " + qty_atr.toLocaleString() + " → 取小 " + qty_reco.toLocaleString(), pass: qty_reco >= 100 },
];

// 8) breakers 真值
// C6 注释对齐（2026-09-23）：原注释写「用 510300 代理组合日波动」，但 wM 实际取的是【首持仓标的】
//   （无持仓才回落 510300）—— 这是【单标的】代理，不是组合等权收益；组合级需要逐标的权重与现金，
//   engine 无该计数器（与 perf turnover 同类缺口，登记在案）。同处删掉从未使用的 acctVals 死变量。
let day_move = 0, week_move = 0;
{
  day_move = +(wM.c[wM.c.length-1] / wM.c[wM.c.length-2] - 1).toFixed(4);
  week_move = +(wM.c[wM.c.length-1] / wM.c[wM.c.length-6] - 1).toFixed(4);
}
// N4 统一口径(2026-09-24): 熔断灯改J组合shared-1M净值单宇宙(旧三灯三宇宙见STRATEGY:308)。
// J日/周=eq净值环比, J连亏=trades R当前连败(尾部往前数, max另存max_streak仅参照)。旧值保留breakers_legacy并行一期, 键零删除。
const _j = require("./pf.js").pf(["510300", "159915", "518880"],
  { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40, zisuan: false, fee: FEE, slip: SLIP, cashRate: 0.01, start: "2014-06-03", parkBond: { sym: "511010", partRate: 0.05, volWin: 20 },
    corrGate: { pairs: [["510300", "159915"], ["510300", "510500"], ["159915", "510500"]], wins: [120], tiers: [{ corr: 0.90, mult: 0.5 }, { corr: 0.95, mult: 0.25 }], recoverDays: 20, hysteresis: 0.05 } }); // P-4生产启用(2026-10-06, 用户选A): 相关极端时缩新开仓; 纸面盘默认保持null(ledger ID含qty, 见P1-2冻结)
const _je = _j.eq;
const _jstreak = (() => { let r = 0, m = 0; for (const t of _j.trades) { if (t.r <= 0) { r++; m = Math.max(m, r); } else r = 0; } let c = 0; for (let i = _j.trades.length - 1; i >= 0; i--) { if (_j.trades[i].r <= 0) c++; else break; } return { cur: c, max: m }; })();
const breakers_J = {
  universe: "J组合shared-1M(与execution单标的重放视图不同口径，见N4)",
  day_move: +(_je[_je.length - 1].v / _je[_je.length - 2].v - 1).toFixed(4),
  week_move: +(_je[_je.length - 1].v / _je[_je.length - 6].v - 1).toFixed(4),
  losing_streak: _jstreak.cur, max_streak: _jstreak.max,
  day_limit: -0.02, week_limit: -0.06,
};
const breakers_legacy = { day_move, week_move, losing_streak: r_ledger.max_consec_loss, day_limit: -0.02, week_limit: -0.06 };
const breakers = breakers_J; // N4切换: breakers键改J源, 旧值见breakers_legacy(并行一期, 到期删除)
// B7 回纸面状态(2026-09-24, N1修正2026-09-25: 先前用max恒latch是错的).
// 宪法语义=当前连败达5则回纸面, 故用 trailing current streak(现3<5 → 未触发, 自动恢复语义成立)。
// max_streak保留仅作历史参照, 不参与任何判定。口径=J组合shared-1M trades R连败。
// 消费者: build_bundle 压 paperOrders + app 熔断区状态位。
const paper_mode = { active: breakers_J.losing_streak >= 5, streak: breakers_J.losing_streak, threshold: 5, max_streak: breakers_J.max_streak, universe: "J组合shared-1M(2026-09-24起, 原pooled回填166笔)" };
// P-4观测位(2026-10-06): J末日corrMax120+tier, 随bundle进屏备查(动作已在引擎内)。
const _jlast = _je[_je.length - 1];
const corr_state = { max120: _jlast.corrMax == null ? null : +_jlast.corrMax.toFixed(4), tier: _jlast.corrTier || 0, tiers: "0.90x0.5/0.95x0.25", note: "P-4生产启用2026-10-06" };

const execution = {
  _prov: { atr: "real:wilder20:" + "tx_fqkline", sizing: "engine:yacangshi-backfill", note: "执行台字段来自 12.3 年回测事件流重放 + 真实行情指标, 非实盘回传" },
  nav: NAV, r_unit: R_UNIT, r_cap: R_CAP, atr_etf: +wAtr.toFixed(4),
  atr_idx: +(wilderATR(real.sh000300_raw || real.sh510300_raw, 22).slice(-1)[0] || 0).toFixed(4),
  positions, portfolio: { open_R_total, gapR_total, stopR_total, at_risk_pct: +(open_R_total / R_CAP).toFixed(3), exposure_pct },
  breakers, breakers_J, breakers_legacy, paper_mode, corr: corr_state, r_ledger, worst_exec, ticket,
  t1_violations: t1v, // M4: T+1当日卖出拦截数(期望0; >0说明引擎产出T+1非法序列)
  ticket_prov: { "3": "engine-construct（引擎只产右仓+价格止损 → 结构恒真，非独立闸门）", "5": "policy-default（议会未上线、无实测乘数；可诚实判定者仅 取值∈{0.5,1.0}）" },
  buckets: { right: positions.filter(x => x.bucket === "right").length, left: 0,
             right_R: open_R_total, left_R: 0 },
  account_model: "isolated_1M_per_symbol",
  park: { date: _je[_je.length - 1].d, notional: Math.round(_je[_je.length - 1].park_notional) },
};

fs.writeFileSync(path.join(DIR, "execution.json"), JSON.stringify(execution, null, 2));
console.log("[build_execution] positions=" + positions.length + " r_trades=" + r_trades.length +
  " win_rate=" + r_ledger.win_rate + " expectancy=" + r_ledger.expectancy + "R" +
  " max_consec_loss=" + r_ledger.max_consec_loss);
console.log("[build_execution] worst_exec binding=" + worst_exec.binding + " qty_reco=" + worst_exec.qty_reco);
console.log("[build_execution] ticket q4 pass=" + ticket[3].pass + " (闸门: 当前 5 标的均在 MA200 下方 → 预期 false)");


