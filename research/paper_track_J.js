// paper_track_J.js — 右轨J组合纸面步进器 v1 (510300/159915/518880, 共享100万, 折算关)
// 设计: 无状态(每次从起点全量重放, 确定性) + 幂等(按稳定id去重追加), 与 paper_track.js (单标的) 互补.
// 复用: pf.js 的 PREP/COSTS 语义; loop 逐行镜像 pf() (don55/ma200+slope/m2/K3/risk1%/cap40%/折算关/费率/现金1%/T0同日/locked/吊灯).
// 基准与 pf(keys, base关) 逐笔一致 (n=95/E0.735R/CAGR4.61%/DD-8.5%); 现跑生产degrade档 (n=95/E0.784R/CAGR4.67%/DD-7.0%, 2026-09-24启用)。
// P-3联动声明(2026-09-24已启用): 本步进器跑生产degrade档(-6%×0.5/-8%×0.25, 与pf同逻辑);
// j_gate_eval偏离门以同degrade的dump为基准, 两边同基一致。
// Ledger: 与 paper_track.js 共用 output/paper_ledger.jsonl (strategy 区分: paper_J vs paper_righttrack).
// 用法: node research/paper_track_J.js [--from YYYY-MM-DD] [--out PATH|-]
const fs = require("fs"), path = require("path");
const { PREP } = require("./bt.js");
const COSTS = require("./costs.js");
const { pf, stats } = require("./pf.js");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const FROM = args.from || "2014-06-03";
const OUT = args.out || path.join(__dirname, "..", "output", "paper_ledger.jsonl");
const DUMP = args.dump || null; // 验证用: 把trades数组写json到此路径(默认null不写)
const KEYS0 = ["510300", "159915", "518880"];
let KEYS = KEYS0.slice();
const cfg = { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40,
  zisuan: false, fee: COSTS.FEE, slip: COSTS.SLIP, cashRate: 0.01, start: FROM,
  degrade: { tiers: [{ dd: -0.06, mult: 0.5 }, { dd: -0.08, mult: 0.25 }], recoverDays: 20 },
  parkBond: null };
// P1-2冻结(2026-10-06): 默认保持null —— ledger ID含qty, 翻转会导致190重影追加; 纸面盘按现金口径封存,
// 停车语义只活在引擎(pf)/显示(R12SER/perf combo), 新盘用新IDP(见多纸面--cfg)。
let STRAT = "paper_J", IDP = "PAPER-J";
// 多纸面: --cfg JSON 可覆盖 {keys, degrade|null, strategy, idprefix} (默认零行为变更, 实证默认跑与账本逐笔一致)。
// 教义: 新盘全量重放播种(与J激活时一致); 30天只做工程验收(流程/偏离/熔断), 禁用30天E选主盘(期望判断须≥6个月前瞻, 见门评估守卫)。
if (args.cfg) { const o = JSON.parse(fs.readFileSync(args.cfg, "utf8")); if (o.keys) KEYS = o.keys; if (o.degrade !== undefined) cfg.degrade = o.degrade; if (o.parkBond !== undefined) cfg.parkBond = o.parkBond; if (o.strategy) STRAT = o.strategy; if (o.idprefix) IDP = o.idprefix; }
function gateFn(X, i) {
  return X.ma200[i] != null && X.slope200[i] != null && X.c[i] > X.ma200[i] && X.slope200[i] > 0;
}
const G = gateFn;
const idx = PREP[KEYS[0]].d;
const maps = KEYS.map(k => new Map(PREP[k].rows.map(r => [r.d, r])));
const dpos = KEYS.map(k => new Map(PREP[k].d.map((d, i) => [d, i])));
let cash = 1e6;
const pos = {}, trades = [], eq = [], fills = [];
// P-3 tier: 与pf.js同逻辑(组合净值回撤, latch取最深, 20日恢复+rebase, 仅latch后rebase)
const dg = cfg.degrade || null;
let dgPeak = -1e18, dgTier = 0, dgClean = 0, dgPrevV = null;
// 熊市停车场镜像(默认关, 与pf.js同语义): parkBond={sym:"511010",partRate:0.05,volWin:20}; null时走原cashRate行(零diff)
const pb = cfg.parkBond || null;
let pbPrep = null, pbDpos = null;
if (pb) { pbPrep = PREP[pb.sym]; if (!pbPrep) throw new Error("[paper-J] parkBond sym缺失: " + pb.sym); pbDpos = new Map(pbPrep.d.map((d, i) => [d, i])); }
const t0 = k => COSTS.T0.indexOf(k) >= 0;
for (let i = 0; i < idx.length; i++) {
  const d = idx[i];
  if (d < cfg.start) continue;
  let parkNotional = 0;
  if (!pb) {
    if (cfg.cashRate) cash *= (1 + cfg.cashRate / 244);
  }
  const bars = KEYS.map((k, m) => maps[m].get(d));
  for (let m = 0; m < KEYS.length; m++) {
    const k = KEYS[m], X = PREP[k], b = bars[m]; if (!b) continue;
    const p = pos[k]; if (!p) continue;
    const st = p.stop; let ex = null, why = null;
    const lk = COSTS.locked(b.o, b.h, b.l, X.c[dpos[m].get(d) - 1], COSTS.limitFor(k, d));
    if (b.o <= st) { ex = b.o; why = "gap"; } else if (b.l <= st) { ex = st; why = "stop"; }
    if (ex != null && !lk.down) {
      const px = ex * (1 - cfg.slip), net = p.qty * px * (1 - cfg.fee); cash += net;
      const r = (net - p.qty * p.entry * (1 + cfg.fee)) / (p.qty * p.dist);
      trades.push({ k, d, r, pnl: net - p.qty * p.entry * (1 + cfg.fee), why });
      fills.push({ ts: d + "T15:05:00+08:00", type: "fill", strategy: STRAT,
        symbol: k + (k === "159915" ? ".SZ" : ".SH"), side: "sell", qty: p.qty,
        price: +px.toFixed(6), fee: +(p.qty * px * cfg.fee).toFixed(2),
        id: IDP + "-" + d + "-" + k + "-sell-" + p.qty });
      delete pos[k];
    }
    if (pos[k]) {
      const jc = dpos[m].get(d); p.hi = Math.max(p.hi, X.c[jc]);
      if (X.atr22[jc] != null) p.stop = Math.max(p.stop, p.hi - cfg.K * X.atr22[jc]);
    }
  }
  let tierMult = 1;
  if (dg && dgPrevV != null) {
    if (dgPrevV > dgPeak) dgPeak = dgPrevV;
    const hit = dg.tiers.filter(t => dgPrevV / dgPeak - 1 <= t.dd).length;
    if (hit > 0) { dgTier = Math.max(dgTier, hit); dgClean = 0; }
    else if (dgTier > 0 && ++dgClean >= (dg.recoverDays || 20)) { dgTier = 0; dgPeak = dgPrevV; dgClean = 0; }
    tierMult = dgTier === 0 ? 1 : dg.tiers[dgTier - 1].mult;
  }
  for (let m = 0; m < KEYS.length; m++) {
    const k = KEYS[m], X = PREP[k], b = bars[m]; if (!b || pos[k]) continue;
    const j = dpos[m].get(d) - 1; if (j < 260) continue;
    const lkE = COSTS.locked(b.o, b.h, b.l, X.c[j], COSTS.limitFor(k, d));
    const hh = X.hh55;
    if (hh[j] == null || X.atr20[j] == null || X.c[j] < hh[j] || !G(X, j) || lkE.up) continue;
    const eqv = cash + Object.keys(pos).reduce((a, kk) => { const bb = maps[KEYS.indexOf(kk)].get(d); return a + pos[kk].qty * (bb ? bb.c : pos[kk].entry); }, 0);
    const teqv = eqv * tierMult;                           // P-3: 降档只缩新开仓资金
    const dist = cfg.m * X.atr20[j];
    let qty = Math.floor((teqv * cfg.risk / dist) / 100) * 100;
    qty = Math.min(qty, Math.floor((teqv * cfg.cap / b.o) / 100) * 100);
    const entry = b.o * (1 + cfg.slip), cost = qty * entry * (1 + cfg.fee);
    if (qty >= 100 && cost <= cash) {
      cash -= cost; pos[k] = { qty, entry, dist, stop: entry - dist, hi: X.c[j + 1] };
      fills.push({ ts: d + "T15:05:00+08:00", type: "fill", strategy: STRAT,
        symbol: k + (k === "159915" ? ".SZ" : ".SH"), side: "buy", qty,
        price: +entry.toFixed(6), fee: +(qty * entry * cfg.fee).toFixed(2),
        id: IDP + "-" + d + "-" + k + "-buy-" + qty });
      if (t0(k) && !lkE.down) {
        const st2 = pos[k].stop; let ex2 = null, why2 = null;
        if (b.o <= st2) { ex2 = b.o; why2 = "gap"; } else if (b.l <= st2) { ex2 = st2; why2 = "stop"; }
        if (ex2 != null) { const px2 = ex2 * (1 - cfg.slip), net2 = pos[k].qty * px2 * (1 - cfg.fee); cash += net2; fills.push({ ts: d + "T15:05:00+08:00", type: "fill", strategy: STRAT, symbol: k + (k === "159915" ? ".SZ" : ".SH"), side: "sell", qty: pos[k].qty, price: +px2.toFixed(6), fee: +(pos[k].qty * px2 * cfg.fee).toFixed(2), id: IDP + "-" + d + "-" + k + "-sell-" + pos[k].qty }); trades.push({ k, d, r: (net2 - pos[k].qty * pos[k].entry * (1 + cfg.fee)) / (pos[k].qty * pos[k].dist), pnl: net2 - pos[k].qty * pos[k].entry * (1 + cfg.fee), why: why2 }); delete pos[k]; }
      }
    }
  }
  // O1(2026-10-06): park计息挪至循环底(当日bars/trades处理完、eq.push前; cNow/cPrev收盘已知, 无前视)
  if (pb) {
    let bRet = 0, cap = 0;
    const bi = pbDpos.get(d);
    if (bi != null && bi >= 1) {
      const cPrev = pbPrep.c[bi - 1], cNow = pbPrep.c[bi];
      if (cPrev && cNow) bRet = cNow / cPrev - 1;
      const w = pb.volWin || 20, pr = pb.partRate != null ? pb.partRate : 0.05;
      let vsum = 0, vcnt = 0;
      for (let kk = bi - w; kk < bi; kk++) if (kk >= 0) { const rr = pbPrep.rows[kk]; if (rr && rr.v != null) { vsum += rr.v; vcnt++; } }
      const adv = vcnt ? vsum / vcnt : 0;
      cap = adv * pr * cPrev;
      if (!(cap >= 0)) cap = 0;
    }
    parkNotional = Math.min(cash, cap);
    const cr = cfg.cashRate ? cfg.cashRate / 244 : 0;
    cash = parkNotional * (1 + bRet) + (cash - parkNotional) * (1 + cr);
  }
  let mv = 0, gapR = 0, stopR = 0;
  for (const kk in pos) {
    const m = KEYS.indexOf(kk), bb = maps[m].get(d), p = pos[kk], px = bb ? bb.c : p.entry;
    mv += p.qty * px; gapR += p.qty * px * COSTS.limitFor(kk, d) / 1e6 * 100; stopR += Math.max(0, p.qty * (px - p.stop)) / 1e6 * 100;
  }
  eq.push({ d, v: cash + mv, exp: mv / (cash + mv), gapR, stopR });
  if (pb) eq[eq.length - 1].park_notional = +parkNotional.toFixed(2);
  dgPrevV = cash + mv;
}
const s = stats(eq);
const E = trades.reduce((a, t) => a + t.r, 0) / Math.max(1, trades.length);
console.log("[" + STRAT + "] " + FROM + "~now n=" + trades.length + " E=" + E.toFixed(3) + "R" +
  " CAGR=" + (s.cagr * 100).toFixed(2) + "% DD=" + (s.dd * 100).toFixed(1) +
  "% vol=" + (s.vol * 100).toFixed(1) + "% Sh=" + s.sharpe.toFixed(2) +
  " gapMax=" + s.gapMax.toFixed(1) + "R stopMax=" + s.stopMax.toFixed(1) + "R");
if (trades.length) { const t0 = trades[0]; console.log("first: " + t0.k + " in-want? out=" + t0.d + " R=" + t0.r.toFixed(2) + " why=" + t0.why); }
if (DUMP) fs.writeFileSync(DUMP, JSON.stringify({ trades, fills }));
if (OUT !== "-") {
  let have = {};
  try { for (const l of fs.readFileSync(OUT, "utf8").split("\n")) { if (!l.trim()) continue; try { have[JSON.parse(l).id] = 1; } catch (e) {} } } catch (e) {}
  const fresh = fills.filter(f => !have[f.id]);
  if (fresh.length) fs.appendFileSync(OUT, fresh.map(f => JSON.stringify(f)).join("\n") + "\n");
  console.log("[paper-J] fills=" + fills.length + " appended=" + fresh.length + " -> " + OUT);
}
