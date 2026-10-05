// pretrade_gate.js — S1.5 预检网关影子版(只打印verdict, 不拦截不下单, 零网络, exit恒0)
// 输入: output/intent_shadow_{paper_J,paper_Jbase,paper_righttrack}.jsonl + output/paper_ledger.jsonl + research/real.json
// 输出: output/pretrade_verdicts.jsonl + 控制台汇总
// 逐单检查: 整手100 / T+1(FIFO, T0品种同日豁免) / 涨跌停锁死WARN / 停牌日历 / 笼子(MKT直通,LMT±2%) / 滑点影子档(vol分位>90%→15bp否则5bp)
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const SM = { "510300.SH": "sh510300_qfq", "159915.SZ": "sz159915_qfq", "510500.SH": "sh510500_qfq", "518880.SH": "sh518880_qfq", "511010.SH": "sh511010_qfq" };
const shortOf = s => (s || "").replace(".SH", "").replace(".SZ", "");
const real = JSON.parse(fs.readFileSync(path.join(DIR, "real.json"), "utf8"));
const PX = {};
for (const [loc, key] of Object.entries(SM)) {
  const rows = real[key] || [];
  PX[loc] = { rows, byDate: new Map(rows.map((r, i) => [r.d, i])) };
}
// vol分位序列(每标的): trailing-20收益std年化 + trailing-244分位(与B6同口径)
const VOL = {};
for (const [loc] of Object.entries(SM)) {
  const c = PX[loc].rows.map(r => r.c);
  const rets = c.map((v, i) => i ? v / c[i - 1] - 1 : 0);
  const v20 = rets.map((_, i) => {
    if (i < 20) return null;
    const w = rets.slice(i - 19, i + 1), m = w.reduce((a, b) => a + b, 0) / w.length;
    return Math.sqrt(w.reduce((a, b) => a + (b - m) * (b - m), 0) / (w.length - 1)) * Math.sqrt(244);
  });
  VOL[loc] = {
    dates: PX[loc].rows.map(r => r.d),
    pct: v20.map((v, i) => {
      if (v == null) return null;
      const arr = v20.slice(Math.max(0, i - 243), i + 1).filter(x => x != null);
      return arr.filter(x => x <= v).length / arr.length;
    }),
  };
}
const ledger = fs.readFileSync(path.join(ROOT, "output", "paper_ledger.jsonl"), "utf8")
  .split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
const buysByKey = {};
for (const f of ledger) {
  if (f.side !== "buy") continue;
  const k = (f.strategy || "?") + "|" + (f.symbol || "?");
  (buysByKey[k] = buysByKey[k] || []).push(f);
}
for (const k in buysByKey) buysByKey[k].sort((a, b) => (a.ts < b.ts ? -1 : 1));
const out = [];
let nBlock = 0, nWarn = 0, nSlip15 = 0;
for (const st of ["paper_J", "paper_Jbase", "paper_righttrack"]) {
  let intents = [];
  try {
    intents = fs.readFileSync(path.join(ROOT, "output", "intent_shadow_" + st + ".jsonl"), "utf8")
      .split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
  } catch (e) { console.log("  [pretrade-" + st + "] skip: 影子文件缺失"); continue; }
  for (const o of intents) {
    const loc = o.local_symbol, S = shortOf(loc), checks = {}, warns = [];
    const f = ledger.find(x => x.id === o.source_fill);
    const fdate = f ? (f.ts || "").slice(0, 10) : null;
    const si = fdate != null ? PX[loc].byDate.get(fdate) : null;
    // 整手
    checks.lot = (o.qty % 100 === 0) ? "PASS" : "BLOCK:not-100-lot";
    // 停牌日历
    checks.halt = (si != null) ? "PASS" : "BLOCK:off-calendar";
    // T+1 (FIFO同策略同标的; T0品种同日豁免)
    if (o.action === "SELL" && f) {
      const sts = f.ts;
      const cands = (buysByKey[(f.strategy || "?") + "|" + (f.symbol || "?")] || []).filter(b => b.ts < sts);
      const b0 = cands.length ? cands[cands.length - 1] : null;
      const bd = b0 ? (b0.ts || "").slice(0, 10) : null;
      const isT0 = COSTS.T0.indexOf(S) >= 0;
      if (!b0) { checks.t1 = "WARN:no-matched-buy"; warns.push("无匹配买入"); }
      else if (bd === fdate && !isT0) { checks.t1 = "BLOCK:sameday-T1-violation"; }
      else { checks.t1 = "PASS" + (bd === fdate ? "(T+0同日豁免:" + S + ")" : ""); }
    } else if (o.action === "SELL") { checks.t1 = "BLOCK:no-fill-record"; }
    else { checks.t1 = "PASS(买入无T+1约束)"; }
    // 涨跌停锁死 (WARN, 仿真按成交, 只标风险)
    if (si != null && si > 0) {
      const prev = PX[loc].rows[si - 1].c, lim = COSTS.limitFor(S, fdate);
      if (o.action === "BUY" && o.ref_price >= prev * (1 + lim) * 0.999) { checks.limit = "WARN:limit-up-lock"; warns.push("涨停锁死风险"); }
      else if (o.action === "SELL" && o.ref_price <= prev * (1 - lim) * 1.001) { checks.limit = "WARN:limit-down-lock"; warns.push("跌停锁死风险"); }
      else { checks.limit = "PASS"; }
    } else { checks.limit = fdate ? "BLOCK:no-bar" : "BLOCK:no-fill-record"; }
    // 笼子 (MKT直通; LMT判±2%)
    if ((o.orderType || "MKT") === "MKT") { checks.cage = "PASS(市价直通)"; }
    else {
      const dev = Math.abs((o.lmt_price || o.ref_price) / o.ref_price - 1);
      checks.cage = dev <= 0.02 ? "PASS" : "BLOCK:cage-breach";
    }
    // 滑点影子档
    let slip = 5;
    const vi = fdate != null ? VOL[loc].dates.indexOf(fdate) : -1;
    const pct = vi >= 0 ? VOL[loc].pct[vi] : null;
    if (pct != null && pct > 0.90) { slip = 15; nSlip15++; }
    const vals = Object.values(checks);
    const verdict = vals.some(v => String(v).indexOf("BLOCK") === 0) ? "BLOCK" : "PASS";
    if (verdict === "BLOCK") nBlock++;
    if (warns.length) nWarn++;
    out.push({ id: o.id, strategy: st, checks, warns, verdict, would_slip_bp: slip, vol_pctile: pct == null ? null : +pct.toFixed(2) });
  }
}
fs.writeFileSync(path.join(ROOT, "output", "pretrade_verdicts.jsonl"), out.map(o => JSON.stringify(o)).join("\n") + "\n");
console.log("[pretrade] intents=" + out.length + " PASS=" + out.filter(o => o.verdict === "PASS").length +
  " BLOCK=" + nBlock + " withWARN=" + nWarn + " slip15=" + nSlip15 + " -> output/pretrade_verdicts.jsonl");
const blocked = out.filter(o => o.verdict === "BLOCK").slice(0, 5);
for (const b of blocked) console.log("  block: " + b.id + " " + JSON.stringify(b.checks));
