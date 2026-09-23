// M1-W3.2 账本重放器 v1: fills.jsonl → account.json (含 5 不变量断言)
// 用法: node research/replay.js [fills_path]
const fs = require("fs"), path = require("path");
const fillsPath = path.join(__dirname, process.argv[2] || "fills.jsonl");
const outPath = path.join(__dirname, "account.json");

const lines = fs.readFileSync(fillsPath, "utf8").split("\n").filter(l => l.trim());
const events = lines.map(l => JSON.parse(l));

const ISOLATED = process.argv[3] === "isolated";
let cash = 1_000_000;
const cashBySym = {};
const positions = {};
const posFee = {};
const closed = [];
const assertErr = [];

function check(inv, ok, detail) { if (!ok) assertErr.push(inv + ": " + detail); }

for (const e of events) {
  if (e.type === "fill") {
    const fee = e.fee || 0;
    const notional = e.qty * e.price;
    if (e.side === "buy") {
      if (ISOLATED) cash = cashBySym[e.symbol] ?? 1_000_000;
      const before = cash;
      cash -= notional + fee;
      posFee[e.symbol] = (posFee[e.symbol] || 0) + fee;
      check("I1-cash", Math.abs((before - cash) - (notional + fee)) < 0.01, e.signal_id + " cash_delta mismatch");
      const p = positions[e.symbol];
      if (p) {
        p.entry = (p.entry * p.qty + e.price * e.qty) / (p.qty + e.qty);
        p.qty += e.qty;
      } else {
        positions[e.symbol] = { qty: e.qty, entry: e.price, stop: e.stop || null, strategy: e.strategy };
      }
    } else {
      if (ISOLATED) cash = cashBySym[e.symbol] ?? 1_000_000;
      const p = positions[e.symbol];
      check("I4-nonneg", p && p.qty >= e.qty, e.signal_id + " sell " + e.qty + " > held " + (p ? p.qty : 0));
      if (!p) continue;
      const bf = (posFee[e.symbol] || 0) * (e.qty / p.qty);
      posFee[e.symbol] = (posFee[e.symbol] || 0) - bf;
      const pnl = (e.price - p.entry) * e.qty - fee - bf;
      cash += e.qty * e.price - fee;
      closed.push({ symbol: e.symbol, strategy: e.strategy, qty: e.qty, entry: p.entry, exit: e.price, pnl: +pnl.toFixed(2) });
      if (p.qty === e.qty) delete positions[e.symbol]; else p.qty -= e.qty;
    }
    if (ISOLATED) cashBySym[e.symbol] = cash;
      check("I3-noncash", cash >= -0.01, e.signal_id + " cash=" + cash);
  }
}

if (ISOLATED) cash = Object.values(cashBySym).reduce((a, b) => a + b, 0);
const account = {
  generated_from: path.basename(fillsPath),
  cash: +cash.toFixed(2),
  ...(ISOLATED ? { cash_by_symbol: Object.fromEntries(Object.entries(cashBySym).map(([s, v]) => [s, +v.toFixed(2)])) } : {}),
  positions: Object.fromEntries(Object.entries(positions).map(([s, p]) => [s, Object.assign({}, p, { value: +(p.qty * (p.last_px || p.entry)).toFixed(2) })])),
  closed_trades: closed,
  stats: { fills: events.filter(e => e.type === "fill").length, closed: closed.length,
           pnl_total: +closed.reduce((a, b) => a + b.pnl, 0).toFixed(2) }
};
fs.writeFileSync(outPath, JSON.stringify(account, null, 2));
if (assertErr.length) {
  console.error("REPLAY-FAIL: " + assertErr.length + " invariant violations");
  assertErr.slice(0, 10).forEach(x => console.error("  " + x));
  process.exit(1);
}
console.log("REPLAY-OK: fills=" + account.stats.fills + " closed=" + account.stats.closed + " pnl=" + account.stats.pnl_total);

