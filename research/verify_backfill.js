// verify_backfill.js — fills_backfill.jsonl 独立再生成比对(只读,不写repo)
// 原理: 用 bt.js 重新跑 5 标的 base CFG, 独立重建期望事件, 与账本逐事件比对(ts/side/symbol/qty/price/fee)
// 与 audit_fills 的区别: audit 验"账本内部一致性", 本脚本验"账本 == 引擎重算"(抓生成器漂移/手工改账)
// 用法: node research/verify_backfill.js (exit 0 = 332/332 exact一致)
const fs = require("fs"), path = require("path");
const btmod = require("./bt.js");
const COSTS = require("./costs.js"); // 微缺口单源化(2026-09-27): 费率读单源, 不再手写字面量
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
const FEE = COSTS.FEE; // 与 trades_to_fills.js 同源(两处同改→一处同源)
const want = [];
for (const sym of SYMS) {
  const CFG = Object.assign({}, btmod.base, { cashRate: 0.010, start: "2014-06-03" });
  const res = btmod.bt(sym, CFG);
  for (const t of res.trades) {
    const symTag = sym.startsWith("1") ? sym + ".SZ" : sym + ".SH";
    want.push({ ts: t.in + "T15:05:00+08:00", side: "buy", symbol: symTag, qty: t.qty, price: t.entry, fee: +(t.qty * t.entry * FEE).toFixed(2) });
    want.push({ ts: t.out + "T15:05:00+08:00", side: "sell", symbol: symTag, qty: t.qty, price: t.exit, fee: +(t.qty * t.exit * FEE).toFixed(2) });
  }
}
want.sort((a, b) => a.ts < b.ts ? -1 : 1);
const got = fs.readFileSync(path.join(__dirname, "fills_backfill.jsonl"), "utf8")
  .split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
got.sort((a, b) => a.ts < b.ts ? -1 : 1);
let bad = 0;
if (want.length !== got.length) { console.log("FAIL count: want=" + want.length + " got=" + got.length); process.exit(1); }
for (let i = 0; i < want.length; i++) {
  const w = want[i], g = got[i];
  const same = w.ts === g.ts && w.side === g.side && w.symbol === g.symbol && w.qty === g.qty &&
    Math.abs(w.price - g.price) < 1e-9 && Math.abs(w.fee - (g.fee || 0)) < 1e-9;
  if (!same) { bad++; if (bad <= 5) console.log("DIFF", i, JSON.stringify(w), "VS", JSON.stringify({ ts: g.ts, side: g.side, symbol: g.symbol, qty: g.qty, price: g.price, fee: g.fee })); }
}
console.log(bad === 0 ? "BACKFILL-EXACT-MATCH n=" + want.length : "BACKFILL-MISMATCH bad=" + bad);
process.exit(bad === 0 ? 0 : 1);
