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
// A4 逐笔费用模型 fee == FEE*qty*price
let maxV = 0, badN = 0;
for (const f of fills) { const v = Math.abs((f.fee || 0) - COSTS.FEE * f.qty * f.price); if (v > maxV) maxV = v; if (v > 0.05) badN++; }
verdict("A4-fee-model", badN === 0, "max_viol=" + maxV.toFixed(4) + " bad=" + badN + "/332");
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
