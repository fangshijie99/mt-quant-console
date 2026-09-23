// paper_track.js — 右轨纸面步进器 v1 (510300, 折算关)
// 设计: 无状态(每次从起点全量重放, 确定性) + 幂等(按稳定id去重追加).
// 复用: bt.js 的 PREP/base/summarize/row/f (引擎同源); gate 仅 ma200+slope 三行抄自 bt.gateFn.
// 镜像: 出场/入场/locked/T0/吊灯/费用/现金1% 与 bt.js 同逻辑逐行对应, 预期与 bt("510300", base+关) 逐笔一致.
// Ledger: fills 视图(id PAPER-510300-<date>-<buy|sell>-<qty>); 用法: node research/paper_track.js [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--out PATH]
// 缺省 out=output/paper_ledger.jsonl; 验证跑一律 --out 到临时路径, 禁止污染前瞻台账.
const fs = require("fs"), path = require("path");
const B = require("./bt.js");
const COSTS = require("./costs.js");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const FROM = args.from || "2014-06-03";
const TO = args.to || null;
const OUT = args.out || path.join(__dirname, "..", "output", "paper_ledger.jsonl");
const X = B.PREP["510300"];
const gate = (X, i) => X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
const cfg = Object.assign({}, B.base, { gate: "ma200+slope", cashRate: 0.01 });
const fee = cfg.fee, slip = cfg.slip;
let cash = 1e6, pos = null;
const trades = [], eq = [], fills = [];
const start = X.d.findIndex(d => d >= FROM);
const ei = TO ? X.d.findIndex(d => d > TO) : -1;
const stop0 = ei < 0 ? X.n : ei;
const closePos = (i, exitAt, why) => {
  const st0 = pos.stop;
  const px = exitAt * (1 - slip);
  const net = pos.qty * px * (1 - fee); cash += net;
  const pnl = net - pos.qty * pos.entry * (1 + fee);
  trades.push({ in: pos.di, out: X.d[i], entry: pos.entry, exit: px, qty: pos.qty,
    dist: pos.dist, why, r: pnl / (pos.qty * pos.dist), days: i - pos.i0,
    gapSlip: why === "gap" ? (st0 / X.o[i] - 1) : 0 });
  fills.push({ ts: X.d[i] + "T15:05:00+08:00", type: "fill", strategy: "paper_righttrack",
    symbol: "510300.SH", side: "sell", qty: pos.qty, price: +px.toFixed(6), fee: +(pos.qty * px * fee).toFixed(2),
    id: "PAPER-510300-" + X.d[i] + "-sell-" + pos.qty });
  pos = null;
};
for (let i = Math.max(start, 260); i < stop0; i++) {
  if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
  if (pos) {
    const st = pos.stop;
    const lk = COSTS.locked(X.o[i], X.h[i], X.l[i], X.c[i - 1], COSTS.limitFor("510300", X.d[i]));
    if (!lk.down) {
      if (X.o[i] <= st) closePos(i, X.o[i], "gap");
      else if (X.l[i] <= st) closePos(i, st, "stop");
    }
    if (pos) {
      pos.hi = Math.max(pos.hi, X.c[i]);
      if (X.atr22[i] != null) pos.stop = Math.max(pos.stop, pos.hi - cfg.K * X.atr22[i]);
    }
  }
  const j = i - 1;
  const limD = COSTS.limitFor("510300", X.d[i]);
  const lkE = COSTS.locked(X.o[i], X.h[i], X.l[i], X.c[i - 1], limD);
  if (!pos && !lkE.up && X.hh55[j] != null && X.atr20[j] != null && X.c[j] >= X.hh55[j] && gate(X, j)) {
    const eqv = cash, dist = cfg.m * X.atr20[j];
    let qty = Math.floor((eqv * cfg.risk / dist) / 100) * 100;
    qty = Math.min(qty, Math.floor((eqv * cfg.cap / X.o[i]) / 100) * 100);
    const entry = X.o[i] * (1 + slip), cost = qty * entry * (1 + fee);
    if (qty >= 100 && cost <= cash) {
      cash -= cost;
      pos = { qty, entry, dist, stop: entry - dist, hi: X.c[i], i0: i, di: X.d[i], atr0: X.atr20[j] };
      fills.push({ ts: X.d[i] + "T15:05:00+08:00", type: "fill", strategy: "paper_righttrack",
        symbol: "510300.SH", side: "buy", qty, price: +entry.toFixed(6), fee: +(qty * entry * fee).toFixed(2),
        id: "PAPER-510300-" + X.d[i] + "-buy-" + qty });
    }
  }
  const v = cash + (pos ? pos.qty * X.c[i] : 0);
  eq.push({ d: X.d[i], v, exp: pos ? pos.qty * X.c[i] / v : 0 });
}
const s = B.summarize({ trades, eq });
console.log(B.row("paper-510300 " + FROM + "~" + (TO || "now"), s));
if (OUT !== "-") {
  let have = {};
  try { for (const l of fs.readFileSync(OUT, "utf8").split("\n")) { if (!l.trim()) continue; try { have[JSON.parse(l).id] = 1; } catch (e) {} } } catch (e) {}
  const fresh = fills.filter(f => !have[f.id]);
  if (fresh.length) fs.appendFileSync(OUT, fresh.map(f => JSON.stringify(f)).join("\n") + "\n");
  console.log("[paper] fills=" + fills.length + " appended=" + fresh.length + " -> " + OUT);
}
