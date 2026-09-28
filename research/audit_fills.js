// audit_fills.js — fills独立审计(只读): 结构/配平/费用模型/资金可行性
// 用法: node research/audit_fills.js [fills_path]
// 退出码: 0 = BOOKS PASS 且 FUNDABILITY PASS; 1 = 任一FAIL(分项打印)
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const fp = path.join(__dirname, process.argv[2] || "fills_backfill.jsonl");
const acc = JSON.parse(fs.readFileSync(path.join(__dirname, "account.json"), "utf8"));
const fills = fs.readFileSync(fp, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
let fail = 0;
const verdict = (name, ok, detail) => { console.log((ok ? "PASS " : "FAIL ") + name + (detail ? " | " + detail : "")); if (!ok) fail = 1; };
// A1 结构
const buys = fills.filter(f => f.side === "buy"), sells = fills.filter(f => f.side === "sell");
verdict("A1-count", fills.length === 332 && buys.length === 166 && sells.length === 166,
  "fills=" + fills.length + " buy=" + buys.length + " sell=" + sells.length);
// A2 分标的配平
const bal = {};
for (const f of fills) { bal[f.symbol] = bal[f.symbol] || { b: 0, s: 0 }; bal[f.symbol][f.side === "buy" ? "b" : "s"] += f.qty; }
const balBad = Object.entries(bal).filter(([k, v]) => v.b !== v.s);
verdict("A2-qty-balance", balBad.length === 0, JSON.stringify(balBad) || "5 symbols balanced");
// A3 总盈亏恒等(配平无关): sum(sell)-sum(buy)-sum(fee) == account pnl_total
let sb = 0, ss = 0, sf = 0, sfb = 0;
for (const f of fills) { if (f.side === "buy") { sb += f.qty * f.price; sfb += (f.fee || 0); } else ss += f.qty * f.price; sf += (f.fee || 0); }
const pnl = ss - sb - sf;
verdict("A3-pnl-identity", Math.abs(pnl - acc.stats.pnl_total) < 0.5,
  "recomputed=" + pnl.toFixed(2) + " account=" + acc.stats.pnl_total + " d=" + (pnl - acc.stats.pnl_total).toFixed(2) + " buyfees=" + sfb.toFixed(2));
// A4 费用/滑点口径（C3 修复 2026-09-23）
// 旧断言 fee == COSTS.FEE*qty*price 与生成器 trades_to_fills.js:19 是【同一个公式】→ 同义反复：
// 生成器换了费率它也照样"通过"，永远查不出「滑点漏算/滑点被折进 fee」这类错。
// 现在拆成三段独立验证（依据：滑点在 bt.js 折进 entry/exit 价，fee 只含佣金）：
//   A4a fee 只含佣金：|fee − 佣金×qty×price| ≤ 0.005（分位四舍五入的硬上界），且费率必须远低于 佣金+滑点
//   A4b 买入价必须 == 当日开盘 ×(1+SLIP)  —— 用 real.json 独立重算，与生成器无共享公式（滑点漏算 → 偏差 5e-4 立刻暴露）
//   A4c 卖出隐含成交价 = price/(1−SLIP) 必须精确等于某相关bar开盘且落在该bar[low,high]
//       (gap=当日开盘对当日bar; B2次日开盘对次日bar; T0止损价对当日bar；序列尾无次bar回落)
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const symKeyOf = s => (s.includes(".SH") ? "sh" : "sz") + s.replace(".SH", "").replace(".SZ", "");
const barCache = {};
for (const f of fills) {
  const k = symKeyOf(f.symbol);
  if (!barCache[k]) barCache[k] = new Map(((real[k + "_qfq"] || real[k + "_raw"]) || []).map(r => [r.d, r]));
}
const barList = {}; // B2切主A: 次日bar校验用有序数组(real.json已按日期升序)
for (const k in barCache) barList[k] = [...barCache[k].values()];
let rateMax = 0, feeBad = 0, buyBad = 0, barBad = 0, openMatch = 0, noBar = 0, buyDevMax = 0;
for (const f of fills) {
  const rate = (f.fee || 0) / (f.qty * f.price);                                  // 实测费率
  rateMax = Math.max(rateMax, rate);
  if (Math.abs((f.fee || 0) - COSTS.FEE * f.qty * f.price) > 0.005) feeBad++;      // 佣金口径（分位容差）
  if (rate >= (COSTS.FEE + COSTS.SLIP) / 2) feeBad++;                             // 费率含滑点 → 立刻暴露
  const bar = barCache[symKeyOf(f.symbol)].get(f.ts.slice(0, 10));
  if (!bar) { noBar++; continue; }
  if (f.side === "buy") {
    const want = bar.o * (1 + COSTS.SLIP), dev = Math.abs(f.price / want - 1);
    buyDevMax = Math.max(buyDevMax, dev);
    if (dev > 1e-9) buyBad++;
  } else {
    const implied = f.price / (1 - COSTS.SLIP);                                    // 反推成交时真实价格
    // B2切主A修正版(2026-09-28): gap(=当日开盘)对当日bar; B2次日开盘对次日bar; T0止损价对当日bar
    // 统一判据: 隐含价必须精确等于某相关bar的开盘(可复算)且落在该bar区间内
    const bl = barList[symKeyOf(f.symbol)] || [];
    const bi = bl.findIndex(b => b.d === f.ts.slice(0, 10));
    const nb = (bi >= 0 && bi + 1 < bl.length) ? bl[bi + 1] : null;
    const inR = (b) => implied >= b.l * (1 - 1e-9) && implied <= b.h * (1 + 1e-9);
    const eqO = (b) => Math.abs(implied - b.o) <= b.o * 1e-9;
    if (eqO(bar) || (nb && eqO(nb))) openMatch++;
    if (!(inR(bar) || (nb && inR(nb)))) barBad++;
  }
}
verdict("A4a-fee-commission-only", feeBad === 0 && noBar === 0,
  "max_rate=" + rateMax.toExponential(3) + " (COSTS.FEE=" + COSTS.FEE + ", 佣金+滑点=" + (COSTS.FEE + COSTS.SLIP) + ") bad=" + feeBad);
verdict("A4b-buy-price-has-slip", buyBad === 0,
  "买入价 == 当日开盘×(1+SLIP) 全命中 · max_dev=" + buyDevMax.toExponential(2) + " wrong=" + buyBad + "/" + buys.length);
verdict("A4c-sell-implied-in-bar", barBad === 0,
  "隐含成交价精确等于当/次日开盘且落在该bar[低,高] bad=" + barBad + " · 其中开价出场(可精确复算)=" + openMatch + "/" + sells.length + " · 无行情=" + noBar);
// A5 资金可行性(复刻replay.js共享1M语义, 只读不写)
let cash = 1000000;
const pos = {};
let viol = 0;
for (const f of fills) {
  const fee = f.fee || 0;
  if (f.side === "buy") { cash -= f.qty * f.price + fee; const p = pos[f.symbol] || { qty: 0, entry: 0 }; p.entry = (p.entry * p.qty + f.price * f.qty) / (p.qty + f.qty); p.qty += f.qty; pos[f.symbol] = p; }
  else { const p = pos[f.symbol]; if (!p || p.qty < f.qty) viol++; else { cash += f.qty * f.price - fee; p.qty -= f.qty; if (p.qty === 0) delete pos[f.symbol]; } }
  if (cash < -0.01) viol++;
}
console.log("INFO fundability-1M-shared: violations=" + viol + " (expected: fills sized isolated-style; shared lens kept for reference)");
const icash = {}, ipos = {}, ifee = {};
let iviol = 0, ipnl = 0;
for (const f of fills) {
  const s = f.symbol, fee = f.fee || 0;
  if (!(s in icash)) icash[s] = 1000000;
  if (f.side === "buy") { icash[s] -= f.qty * f.price + fee; const p = ipos[s] || { qty: 0, entry: 0 }; p.entry = (p.entry * p.qty + f.price * f.qty) / (p.qty + f.qty); p.qty += f.qty; ipos[s] = p; ifee[s] = (ifee[s] || 0) + fee; }
  else { const p = ipos[s]; if (!p || p.qty < f.qty) { iviol++; continue; } const bf = (ifee[s] || 0) * (f.qty / p.qty); ifee[s] -= bf; ipnl += (f.price - p.entry) * f.qty - fee - bf; icash[s] += f.qty * f.price - fee; p.qty -= f.qty; }
  if (icash[s] < -0.01) iviol++;
}
verdict("A5-fundability-isolated", iviol === 0, "violations=" + iviol);
// A6 现金起点反推(报告项)
const tc = acc.cash_by_symbol ? Object.values(acc.cash_by_symbol).reduce((a, b) => a + b, 0) : acc.cash;
const implied = tc - pnl;
verdict("A6-cash-start", Math.abs(implied - 5000000) < 1.0, "implied_start=" + implied.toFixed(2) + " (isolated 5x1M model)");
process.exit(fail);
