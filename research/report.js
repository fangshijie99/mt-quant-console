/* 第五轮：给 STRATEGY.md 供数——只打印要写进正文的实测值，避免引用记忆 */
const { bt, summarize, base, row, f, PREP, LIMIT } = require("./bt.js");
const fs = require("fs"), path = require("path"); // F2归因节读盘用(仅读output/attribution_J.json, 缺失则诚实跳过)
const CFG = Object.assign({}, base, { cashRate: 0.010, start: "2014-06-03" });
/* 股息/票息：全qfq已含分红，不另加（T2b；raw时代的单计已作废） */
const DIV = { "510300": 0.0, "159915": 0.0, "510500": 0.0, "518880": 0.0, "511010": 0.0 };
const K = ["510300", "159915", "510500", "518880", "511010"];

function stat(rets) {
  const mu = rets.reduce((a, b) => a + b, 0) / rets.length;
  const sg = Math.sqrt(rets.reduce((a, b) => a + (b - mu) ** 2, 0) / (rets.length - 1));
  let v = 1, pk = 1, dd = 0;
  for (const r of rets) { v *= 1 + r; pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); }
  return { tot: v - 1, cagr: Math.pow(v, 244 / rets.length) - 1, dd, vol: sg * Math.sqrt(244), sharpe: mu * 244 / (sg * Math.sqrt(244)) };
}
function bhRets(k) {
  const X = PREP[k], i0 = X.d.findIndex(d => d >= CFG.start);
  const r = []; for (let i = i0 + 1; i < X.n; i++) r.push(X.c[i] / X.c[i - 1] - 1 + DIV[k] / 244);
  return r;
}

console.log("=== A. §4 示例的实测版：510300 最后一根 K（真实价/真实ATR20）===");
{
  const X = PREP["510300"], i = X.n - 1;
  const nav = 1e6, risk = 0.01, lim = LIMIT["510300"];
  const px = X.c[i], a = X.atr20[i], dist = 2 * a;
  const qA = Math.floor((nav * risk / dist) / 100) * 100;
  const qL = Math.floor((nav * risk / (lim * px)) / 100) * 100;
  const qCap = Math.floor((nav * 0.40 / px) / 100) * 100;
  const q = Math.min(qA, qL, qCap);
  console.log(`  ${X.d[i]} 收盘 ${px.toFixed(3)}  ATR20 ${a.toFixed(4)} (${(a / px * 100).toFixed(2)}%)  2×ATR 距离 ${dist.toFixed(4)} (${(dist / px * 100).toFixed(2)}%)`);
  console.log(`  ATR手数 ${qA}  跌停限手数 ${qL}  40%名义顶 ${qCap}  → 取小 ${q}  名义${(q * px / nav * 100).toFixed(1)}%  跌停最坏亏 ¥${Math.round(q * lim * px)} = ${(q * lim * px / (nav * risk)).toFixed(2)}R`);
}

console.log("\n=== B. 2×ATR% 分布 与 min() 被哪一侧约束（510300 全样本）===");
{
  const X = PREP["510300"], lim = LIMIT["510300"];
  const z = []; for (let i = 260; i < X.n; i++) if (X.atr20[i] != null) z.push(2 * X.atr20[i] / X.c[i]);
  const y = z.slice().sort((a, b) => a - b); const q = p => y[Math.floor(p * (y.length - 1))];
  let bind = 0, cond = 0; for (const v of z) { if (v < lim) bind++; if (v >= 0.08) cond++; }
  console.log(`  2×ATR% 分位 p5=${(q(.05) * 100).toFixed(2)} p25=${(q(.25) * 100).toFixed(2)} 中位=${(q(.5) * 100).toFixed(2)} p75=${(q(.75) * 100).toFixed(2)} p95=${(q(.95) * 100).toFixed(2)} max=${(y[y.length - 1] * 100).toFixed(2)}`);
  console.log(`  ATR距离 < 跌停止 10% 的天数 ${(bind / z.length * 100).toFixed(1)}%（折算常开时 min() 由跌停侧决定）`);
  console.log(`  2×ATR% ≥ 8% 的天数 ${(cond / z.length * 100).toFixed(2)}%（B 的条件触发阈值实际触发率）`);
}

console.log("\n=== C. 单标的逐笔结构（Don55 + MA200向上，折算关，现金1%/年，2014-06~2026-09）===");
for (const k of K) {
  const s = summarize(bt(k, CFG));
  console.log(`  ${k} 笔${s.n} ${f(s.perYr, 1)}/年 胜率${(s.win * 100).toFixed(0)}% 盈亏比${f(s.payoff, 2)} E=${f(s.mean, 3)}R sd=${f(s.sd, 2)} t=${f(s.t, 2)} n1σ=${f(s.n1, 0)} | CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.mdd * 100).toFixed(1)}% Sh${f(s.sharpe, 2)} 持${f(s.hold, 0)}d 跳空离场${s.gap}/${s.n}(${(s.gap / s.n * 100).toFixed(0)}%) 最差${f(s.worstR, 2)}R 最好${f(s.bestR, 1)}R 敞口${(s.avgExp * 100).toFixed(0)}%/${(s.maxExp * 100).toFixed(0)}%`);
}

console.log("\n=== D. 折算开/关（同 start、同参数；E 不变，变的是仓位）===");
for (const k of ["510300", "159915", "518880"]) {
  const a = summarize(bt(k, CFG)), b = summarize(bt(k, Object.assign({}, CFG, { zisuan: true })));
  const c = summarize(bt(k, Object.assign({}, CFG, { zisuan: "cond", condTh: 0.08 })));
  const p = (s, tag) => `${tag}: CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.mdd * 100).toFixed(1)}% 峰值敞口${(s.maxExp * 100).toFixed(0)}% E${f(s.mean, 3)}R`;
  console.log(`  ${k} ${p(a, "折算关")} | ${p(b, "常开")} | ${p(c, "条件≥8%")}`);
}

console.log("\n=== E. 参数 ±50% 稳健性（510300，折算关）===");
for (const [key, mk] of [["m", [1, 1.5, 2, 3]], ["K", [1.5, 2.25, 3, 3.75, 4.5]], ["don", [28, 40, 55, 70, 82]], ["risk", [0.005, 0.01, 0.015]], ["cap", [0.20, 0.30, 0.40, 0.50, 0.60]]]) {
  const o = [];
  for (const v of mk) { const cf = Object.assign({}, CFG); cf[key] = v; const s = summarize(bt("510300", cf)); o.push(`${v}:E${f(s.mean, 2)}R/年${(s.cagr * 100).toFixed(2)}%/DD${(s.mdd * 100).toFixed(1)}%/Sh${f(s.sharpe, 2)}`); }
  console.log(`  ${key.padEnd(5)} ${o.join("  ")}`);
}

console.log("\n=== F. 基准对拍（2014-06-03~2026-09-22，含股息假设）===");
for (const [k, nm] of [["510300", "宽基B&H 510300"], ["159915", "创业板B&H 159915"], ["510500", "中证500 B&H"], ["518880", "黄金B&H 518880"], ["511010", "国债B&H 511010"]]) {
  const s = stat(bhRets(k)); console.log(`  ${nm.padEnd(18)} CAGR${(s.cagr * 100).toFixed(2).padStart(6)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% vol${(s.vol * 100).toFixed(1).padStart(5)}% Sharpe${f(s.sharpe, 2).padStart(6)} 累计${(s.tot * 100).toFixed(0)}% (股息假设${(DIV[k] * 100).toFixed(1)}%/年)`);
}
{
  const r = bhRets("510300"), s = stat(r.map(x => 0.25 * x + 0.75 * (0.010 / 244)));
  console.log(`  25%宽基+75%现金1%   CAGR${(s.cagr * 100).toFixed(2).padStart(6)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% vol${(s.vol * 100).toFixed(1).padStart(5)}% Sharpe${f(s.sharpe, 2).padStart(6)}`);
  const s2 = stat(r.map(x => 0.60 * x + 0.40 * (0.010 / 244)));
  console.log(`  60%宽基+40%现金1%   CAGR${(s2.cagr * 100).toFixed(2).padStart(6)}% DD${(s2.dd * 100).toFixed(1).padStart(6)}% vol${(s2.vol * 100).toFixed(1).padStart(5)}% Sharpe${f(s2.sharpe, 2).padStart(6)}（同波动档对照：策略 vol 见 C 表）`);
}

console.log("\n=== F2. 收益归因（J组合，滚动OLS 244窗/步长20，读output/attribution_J.json）===");
try {
  const _att = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "output", "attribution_J.json"), "utf8"));
  const _s = _att.summary || {};
  console.log(`  beta${f(_s.beta, 3)} alpha年化${(_s.alpha_cagr * 100).toFixed(2)}% R²${f(_s.r2, 3)} TE${(_s.te * 100).toFixed(2)}% IR${f(_s.ir, 2)} 窗${_s.n_windows}（${_s.years}年）`);
  console.log(`  UI句: ${_s.ui_sentence || "—"}`);
} catch (e) { console.log("  归因文件缺失（先跑 node research/attribution_J.js），本节跳过"); }

console.log("\n=== G. 危机窗口（510300 单标的，全样本跑完截窗）===");
{
  const res = bt("510300", CFG), X = PREP["510300"];
  for (const [a, b, nm] of [["2015-06-15", "2015-09-30", "2015 股灾"], ["2018-01-01", "2019-01-03", "2018 阴跌"], ["2021-02-18", "2024-09-18", "2021-24 长熊"], ["2022-01-01", "2022-10-31", "2022"], ["2024-09-18", "2024-10-08", "2024/9 V型反转"]]) {
    const seg = res.eq.filter(p => p.d >= a && p.d <= b); if (seg.length < 2) continue;
    const st = seg[seg.length - 1].v / seg[0].v - 1; let pk = -1e18, dd = 0; for (const p of seg) { pk = Math.max(pk, p.v); dd = Math.min(dd, p.v / pk - 1); }
    const i0 = X.d.indexOf(seg[0].d), i1 = X.d.indexOf(seg[seg.length - 1].d);
    let bh = 1, p2 = 1, d2 = 0;
    for (let i = i0 + 1; i <= i1; i++) { bh *= 1 + (X.c[i] / X.c[i - 1] - 1 + DIV["510300"] / 244); p2 = Math.max(p2, bh); d2 = Math.min(d2, bh / p2 - 1); }
    console.log(`  ${nm.padEnd(14)} 策略${(st * 100).toFixed(2).padStart(7)}% (DD${(dd * 100).toFixed(1)}% 峰值敞口${(Math.max(...seg.map(p => p.exp)) * 100).toFixed(0)}%) | B&H${((bh - 1) * 100).toFixed(2).padStart(7)}% (DD${(d2 * 100).toFixed(1)}%)`);
  }
}

console.log("\n=== H. 闸门冗余（Don55 突破日中各条件成立比例）===");
{
  const X = PREP["510300"]; let n = 0, a1 = 0, a2 = 0, a3 = 0;
  for (let i = 260; i < X.n; i++) {
    const j = i - 1; if (X.hh55[j] == null || X.mom20[j] == null) continue;
    if (X.c[j] < X.hh55[j]) continue; n++;
    if (X.mom20[j] > 0) a1++; if (X.ma200[j] != null && X.c[j] > X.ma200[j]) a2++;
    if (X.slope200[j] != null && X.slope200[j] > 0) a3++;
  }
  console.log(`  突破日 ${n} 个：20日动量>0 ${(a1 / n * 100).toFixed(1)}%  价>MA200 ${(a2 / n * 100).toFixed(1)}%  MA200斜率>0 ${(a3 / n * 100).toFixed(1)}%`);
}

console.log("\n=== I. 费用敏感性（510300，单边滑点；佣金 0.005% 固定）===");
for (const sl of [0, 0.0005, 0.001, 0.002]) { const s = summarize(bt("510300", Object.assign({}, CFG, { slip: sl }))); console.log(`  滑点${(sl * 100).toFixed(2)}%: 笔${s.n} E=${f(s.mean, 3)}R CAGR=${(s.cagr * 100).toFixed(2)}% DD=${(s.mdd * 100).toFixed(1)}%`); }

console.log("\n=== J. 组合层（三标的共享资金 100 万，Don55+MA200向上，现金1%/年）===");
{
  const { pf, stats } = require("./pf.js");
  for (const [tag, extra] of [["折算关", {}], ["折算常开", { zisuan: true }], ["条件≥8%", { zisuan: "cond", condTh: 0.08 }]]) {
    const keys = ["510300", "159915", "518880"];
    const r = pf(keys, Object.assign({}, CFG, extra)), s = stats(r.eq);
    const R = r.trades.map(t => t.r), mean = R.reduce((a, b) => a + b, 0) / R.length;
    console.log(`  ${tag.padEnd(8)} CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.dd * 100).toFixed(1)}% vol${(s.vol * 100).toFixed(1)}% Sh${f(s.sharpe, 2)} 笔${R.length} E${f(mean, 3)}R | 峰值名义敞口${(s.expMax * 100).toFixed(0)}% 跌停口径在险峰${f(s.gapMax, 1)}R(>6R占${(s.gap6 * 100).toFixed(1)}%天) 止损口径峰${f(s.stopMax, 1)}R(>6R占${(s.stop6 * 100).toFixed(1)}%)`);
  }
}

console.log("\n=== K. 熔断阈值实测触发率（Elder 2%/6% 是日亏/累计回撤）===");
{
  const { pf, stats } = require("./pf.js");
  const one = require("./bt.js").bt("510300", CFG).eq;
  const books = [["510300 单标的", one], ["三标的组合", pf(["510300", "159915", "518880"], CFG).eq]];
  for (const [nm, eq] of books) {
    let d2 = 0; for (let i = 1; i < eq.length; i++) if (eq[i].v / eq[i - 1].v - 1 <= -0.02) d2++;
    let pk = -1e18, over6 = 0, run = 0, runMax = 0, in6 = [];
    for (const p of eq) { pk = Math.max(pk, p.v); const dd = p.v / pk - 1; if (dd <= -0.06) { over6++; run++; runMax = Math.max(runMax, run); in6.push(p.d); } else run = 0; }
    console.log(`  ${nm.padEnd(12)} 日亏≥2%: ${d2} 次 / ${eq.length} 天（${(d2 / eq.length * 100).toFixed(2)}%，约 ${(eq.length / Math.max(d2, 1) / 244).toFixed(1)} 年一次） | 累计回撤>6%: ${(over6 / eq.length * 100).toFixed(1)}% 的天数，最长连续 ${runMax} 交易日${in6.length ? "（首次 " + in6[0] + "）" : ""}`);
  }
}

if (process.env.MTQ_DEGRADE_K === "1") {
  console.log("\n=== K2. 降档tier触发天数（P-3生产档，组合净值口径，env门控，默认不输出）===");
  const { pf: pfK } = require("./pf.js");
  const JKEYS = ["510300", "159915", "518880"];
  const dgP = pfK(JKEYS, Object.assign({}, CFG, { degrade: { tiers: [{ dd: -0.06, mult: 0.5 }, { dd: -0.08, mult: 0.25 }], recoverDays: 20 } }));
  console.log("  生产档-6/-8: tier1天数=" + dgP.eq.filter(e => e.tier >= 1).length + " tier2天数=" + dgP.eq.filter(e => e.tier >= 2).length + " / " + dgP.eq.length + "天");
  const dgL = pfK(JKEYS, Object.assign({}, CFG, { degrade: { tiers: [{ dd: -0.10, mult: 0.5 }, { dd: -0.15, mult: 0.25 }, { dd: -0.20, mult: 0.25 }], recoverDays: 20 } }));
  console.log("  字面档-10/-15/-20: tier天数=" + dgL.eq.filter(e => e.tier >= 1).length + "（预期0，死条款实证）");
}

console.log("\n=== K3. 相关性约束闸对照（P-4，J组合，同CFG，120日max口径）===");
{
  const { pf: pfK3, stats: statsK3 } = require("./pf.js");
  const K3KEYS = ["510300", "159915", "518880"];
  const dgCfg = { tiers: [{ dd: -0.06, mult: 0.5 }, { dd: -0.08, mult: 0.25 }], recoverDays: 20 };
  const cgCfg = { pairs: [["510300", "159915"], ["510300", "510500"], ["159915", "510500"]], wins: [120], tiers: [{ corr: 0.85, mult: 0.5 }, { corr: 0.90, mult: 0.25 }], recoverDays: 20, hysteresis: 0.05 };
  const vars = [["base双闸关", {}], ["corr-only", { corrGate: cgCfg }], ["degrade-only", { degrade: dgCfg }], ["双开", { degrade: dgCfg, corrGate: cgCfg }]];
  const rows = [];
  for (const [tag, ex] of vars) {
    const r = pfK3(K3KEYS, Object.assign({}, CFG, ex)), s = statsK3(r.eq);
    const R = r.trades.map(t => t.r);
    const mean = R.length ? R.reduce((a, b) => a + b, 0) / R.length : 0;
    const win = R.length ? R.filter(x => x > 0).length / R.length : 0;
    let ml = 0, cur = 0; for (const t of r.trades) { if (t.r <= 0) { cur++; if (cur > ml) ml = cur; } else cur = 0; }
    rows.push({ tag, s, n: R.length, mean, win, ml, eq: r.eq, trades: r.trades });
    console.log(`  ${tag.padEnd(12)} CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.dd * 100).toFixed(1)}% vol${(s.vol * 100).toFixed(1)}% Sh${f(s.sharpe, 2)} 敞口${(s.expMax * 100).toFixed(0)}% 跌停${f(s.gapMax, 1)}R(>6R占${(s.gap6 * 100).toFixed(2)}%天) 笔${R.length} E${f(mean, 3)}R 胜率${(win * 100).toFixed(0)}% 连亏${ml}`);
  }
  const ceq = rows[1].eq;
  const c120 = ceq.map(e => e.corrMax).filter(v => v != null), c60 = ceq.map(e => e.corr60).filter(v => v != null);
  const pct = (arr, th) => arr.length ? arr.filter(v => v >= th).length / arr.length * 100 : 0;
  console.log(`  信号(持有${K3KEYS.join("/")} vs 信号对510300/159915/510500) 120日max≥0.80 ${pct(c120, 0.80).toFixed(1)}% ≥0.85 ${pct(c120, 0.85).toFixed(1)}% ≥0.90 ${pct(c120, 0.90).toFixed(1)}% 尾${c120.length ? c120[c120.length - 1].toFixed(2) : "-"} tier1天${ceq.filter(e => e.corrTier >= 1).length} tier2天${ceq.filter(e => e.corrTier >= 2).length}/${ceq.length}`);
  console.log(`  60日仅打印(不进闸): ≥0.80 ${pct(c60, 0.80).toFixed(1)}% ≥0.85 ${pct(c60, 0.85).toFixed(1)}% ≥0.90 ${pct(c60, 0.90).toFixed(1)}% 尾${c60.length ? c60[c60.length - 1].toFixed(2) : "-"}`);
  const b0 = rows[0];
  for (const r of rows.slice(1)) {
    const mddNar = b0.s.dd !== 0 ? (r.s.dd - b0.s.dd) / Math.abs(b0.s.dd) : 0;
    const gapDrop = b0.s.gap6 - r.s.gap6, cagrLoss = b0.s.cagr - r.s.cagr;
    const c1 = (mddNar >= 0.15 || gapDrop >= 0.03), c2 = (cagrLoss <= 0.01 && r.mean > 0);
    console.log(`  通过线[${r.tag} vs base]: MDD相对收窄${(mddNar * 100).toFixed(1)}%${mddNar >= 0.15 ? "✓" : "✗"}/gap6降${(gapDrop * 100).toFixed(2)}pp${gapDrop >= 0.03 ? "✓" : "✗"}，CAGR损${(cagrLoss * 100).toFixed(2)}pp${cagrLoss <= 0.01 ? "✓" : "✗"} E${f(r.mean, 3)}${r.mean > 0 ? "✓" : "✗"} → ${c1 && c2 ? "通过" : "不通过"}${c1 && c2 ? "" : "(" + (!c1 ? "风险未达标" : "CAGR/E未达标") + ")"}`);
  }
  const ra = pfK3(K3KEYS, CFG), rb = pfK3(K3KEYS, Object.assign({}, CFG, { corrGate: null }));
  let eqSame = ra.eq.length === rb.eq.length; for (let i = 0; i < ra.eq.length && eqSame; i++) if (ra.eq[i].v !== rb.eq[i].v || ra.eq[i].d !== rb.eq[i].d) eqSame = false;
  let trSame = ra.trades.length === rb.trades.length; for (let i = 0; i < ra.trades.length && trSame; i++) { const x = ra.trades[i], y = rb.trades[i]; if (x.k !== y.k || x.d !== y.d || x.r !== y.r || x.pnl !== y.pnl || x.why !== y.why) trSame = false; }
  console.log(`  零diff(corrGate=null vs 缺省): eq逐点===${eqSame}(${ra.eq.length}点) trades逐笔一致${trSame}(${ra.trades.length}笔) corr字段缺省${!( 'corrMax' in ra.eq[ra.eq.length - 1]) ? "无" : "有"}✓`);
}

console.log("\n=== L. 闸门对照（510300，Don55，折算关，同 start）===");
for (const g of ["none", "ma200", "ma200+slope", "ma200+mom20", "ma200+slope+mom20", "mom20only"]) {
  const s = summarize(bt("510300", Object.assign({}, CFG, { gate: g })));
  console.log(`  ${g.padEnd(18)} 笔${String(s.n).padStart(3)} E=${f(s.mean, 3)}R t=${f(s.t, 2)} | CAGR${(s.cagr * 100).toFixed(2)}% DD${(s.mdd * 100).toFixed(1)}% Sh${f(s.sharpe, 2)} 敞口${(s.avgExp * 100).toFixed(0)}%/${(s.maxExp * 100).toFixed(0)}%`);
}

console.log("\n=== M. 闸门 × 标的（折算关，同 start；看闸门到底买到了什么）===");
for (const g of ["none", "ma200", "ma200+slope"]) {
  let o = [];
  for (const k of K) { const s = summarize(bt(k, Object.assign({}, CFG, { gate: g }))); o.push(`${k} ${(s.cagr * 100).toFixed(2)}%/${(s.mdd * 100).toFixed(1)}%/Sh${f(s.sharpe, 2)}/笔${s.n}`); }
  console.log(`  ${g.padEnd(12)} ${o.join("  ")}`);
}
