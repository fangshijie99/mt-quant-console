// M1-W3.3/4 v3: 用 bt.js 的 base 完整参数 (含 start/cashRate/fee/slip) 做回填
const fs = require("fs"), path = require("path");
const btmod = require("./bt.js");
const bt = btmod.bt, base = btmod.base;
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const events = [];
let sigN = 0;
for (const sym of SYMS) {
  const CFG = Object.assign({}, base, { cashRate: 0.010, start: "2014-06-03" });
  const res = bt.bt(sym, CFG);
  const k = real[sym + "_qfq"] || real[sym + "_raw"];
  for (const t of res.trades) {
    sigN++;
    const sig = "SIG-BF-" + sym + "-" + String(sigN).padStart(4, "0");
    const buyDate = k[t.in] ? k[t.in].d : null;
    if (!buyDate) continue;
    const symTag = sym.length === 6 && sym.startsWith("1") ? sym.slice(0, 2) + "." + sym.slice(2) : sym.slice(0, 2) + "." + sym.slice(2);
    events.push({ ts: buyDate + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "buy", qty: t.qty, price: t.entry,
      fee: +(t.qty * t.entry * 0.00005).toFixed(2), signal_id: sig });
    events.push({ ts: t.out + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "sell", qty: t.qty, price: t.exit,
      fee: +(t.qty * t.exit * 0.00005).toFixed(2), signal_id: sig });
  }
}
events.sort((a, b) => a.ts < b.ts ? -1 : 1);
fs.writeFileSync(path.join(__dirname, "fills_backfill.jsonl"), events.map(e => JSON.stringify(e)).join("\n"));
console.log("backfill done: " + events.length + " events (" + events.filter(e => e.type === "fill" && e.side === "buy").length + " buys)");
