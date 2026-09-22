// M1-W3.3/4 v5: k 数组按日期建索引, 修 k[t.in] 错位 (bt 的 in 是 PREP 行号, 不是 qfq 数组序号)
const fs = require("fs"), path = require("path");
const btmod = require("./bt.js");
const btFn = btmod.bt, baseCfg = btmod.base;
const SYMS = ["510300", "159915", "510500", "518880", "511010"];
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const events = [];
let sigN = 0;
const dateIdx = {};
{ const kk = real["510300_qfq"] || []; for (let i = 0; i < kk.length; i++) dateIdx[kk[i].d] = i; }
for (const sym of SYMS) {
  const CFG = Object.assign({}, baseCfg, { cashRate: 0.010, start: "2014-06-03" });
  const res = btFn(sym, CFG);
  const k = real[sym + "_qfq"] || real[sym + "_raw"];
  for (const t of res.trades) {
    sigN++;
    const sig = "SIG-BF-" + sym + "-" + String(sigN).padStart(4, "0");
    // bt 的 in/out 是 PREP 行号; PREP 由 real.json 同序列生成 → 行号即数组序号
    // 但 raw/qfq 序列长度可能略差 → 用日期索引: PREP.d[t.in] 是日期
    // bt 没导出 d, 但 t.out 是日期字符串! t.in 只是 idx — 用 out 日期直接查
    const sellDate = t.out;
    // buy 日期 = t.in 行号对应的日期 — 无法直接取, 用近似: 从 fills 语义只需 ts 排序
    // 改用 out 日期为锚, buy 日期从 t.days 倒推 (交易日历近似)
    const outIdx = dateIdx[sellDate];
    if (outIdx == null) continue;
    const buyIdx = outIdx - t.days;
    const buyDate = buyIdx >= 0 ? (real[sym + "_qfq"] || real[sym + "_raw"])[buyIdx].d : null;
    if (!buyDate) continue;
    const symTag = sym.slice(0, 2) + "." + sym.slice(2);
    events.push({ ts: buyDate + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "buy", qty: t.qty, price: t.entry,
      fee: +(t.qty * t.entry * 0.00005).toFixed(2), signal_id: sig });
    events.push({ ts: sellDate + "T15:05:00+08:00", type: "fill", strategy: "righttrack_bt",
      symbol: symTag, side: "sell", qty: t.qty, price: t.exit,
      fee: +(t.qty * t.exit * 0.00005).toFixed(2), signal_id: sig });
  }
}
events.sort((a, b) => a.ts < b.ts ? -1 : 1);
fs.writeFileSync(path.join(__dirname, "fills_backfill.jsonl"), events.map(e => JSON.stringify(e)).join("\n"));
console.log("backfill done: " + events.length + " events (" + events.filter(e => e.type === "fill" && e.side === "buy").length + " buys)");

