// M1-W3.3/4 v6 (FINAL): bt.js trades → fills.jsonl
// v6 关键修正: t.in / t.out 都是日期字符串 (验证于 node -e), 直接用
// 之前 v3-v5 的 0 events 是因为 btmod.bt() 被写成 btmod.bt 再 .bt() 的解构错误链 + 日期索引绕路
const fs = require("fs"), path = require("path");
const btmod = require("./bt.js");
const COSTS = require("./costs.js"); // 单源化(C4同款): 费率不再手写0.00005
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
// R9-A13 (2026-09-27): 参与度打标 part_pct = 名义/(当日成交额), 只标不改(旧字段逐字节一致)
const REAL = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const BM = {};
for (const k in REAL) BM[k] = new Map(REAL[k].map(r => [r.d, r]));
const skey = s => (s.startsWith("1") ? "sz" : "sh") + s;
function partPct(sym, date, qty) {
  const b = (BM[skey(sym) + "_qfq"] || BM[skey(sym) + "_raw"] || new Map()).get(date);
  if (!b || !b.v) return null;
  return +(qty / (b.v * 100)).toFixed(4);
}
const events = [];
let sigN = 0;
for (const sym of SYMS) {
  const CFG = Object.assign({}, btmod.base, { cashRate: 0.010, start: "2014-06-03" });
  const res = btmod.bt(sym, CFG);
  console.log("  " + sym + ": " + res.trades.length + " 笔");
  for (const t of res.trades) {
    sigN++;
    const sig = "SIG-BF-" + sym + "-" + String(sigN).padStart(4, "0");
    const symTag = sym.startsWith("1") ? sym + ".SZ" : sym + ".SH";
    events.push({ ts: t.in + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "buy", qty: t.qty, price: t.entry,
      fee: +(t.qty * t.entry * COSTS.FEE).toFixed(2), signal_id: sig,
      part_pct: partPct(sym, t.in, t.qty) });
    events.push({ ts: t.out + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "sell", qty: t.qty, price: t.exit,
      fee: +(t.qty * t.exit * COSTS.FEE).toFixed(2), signal_id: sig,
      part_pct: partPct(sym, t.out, t.qty) });
  }
}
events.sort((a, b) => a.ts < b.ts ? -1 : 1);
fs.writeFileSync(path.join(__dirname, "fills_backfill.jsonl"), events.map(e => JSON.stringify(e)).join("\n"));
console.log("backfill done: " + events.length + " events (" + events.filter(e => e.type === "fill" && e.side === "buy").length + " buys)");


