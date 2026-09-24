// M1-W3.3/4 v6 (FINAL): bt.js trades → fills.jsonl
// v6 关键修正: t.in / t.out 都是日期字符串 (验证于 node -e), 直接用
// 之前 v3-v5 的 0 events 是因为 btmod.bt() 被写成 btmod.bt 再 .bt() 的解构错误链 + 日期索引绕路
const fs = require("fs"), path = require("path");
const btmod = require("./bt.js");
const COSTS = require("./costs.js"); // 单源化(C4同款): 费率不再手写0.00005
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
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
      fee: +(t.qty * t.entry * COSTS.FEE).toFixed(2), signal_id: sig });
    events.push({ ts: t.out + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "sell", qty: t.qty, price: t.exit,
      fee: +(t.qty * t.exit * COSTS.FEE).toFixed(2), signal_id: sig });
  }
}
events.sort((a, b) => a.ts < b.ts ? -1 : 1);
fs.writeFileSync(path.join(__dirname, "fills_backfill.jsonl"), events.map(e => JSON.stringify(e)).join("\n"));
console.log("backfill done: " + events.length + " events (" + events.filter(e => e.type === "fill" && e.side === "buy").length + " buys)");


