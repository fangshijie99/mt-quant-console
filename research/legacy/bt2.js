/* ⚠ legacy：§8 实测档案的复现脚本（非生产链、无调用者）。移入 legacy/ 只为整理主目录，保留可复算性。
   第二轮：闸门冗余度 / 前向收益区分度 / 跳空成本 / 危机窗口 / 基准对拍 / 折算矩阵 */
const B = require("../bt.js");
const COSTS = require("../costs.js");
const { bt, summarize, base, f, PREP, RAW, LIMIT, S } = B;
const X = PREP["510300"];

/* ---- 1. 闸门冗余度 ---- */
console.log("=== 1. 闸门冗余度：突破日里各确认条件本来就已成立的比例 ===");
for (const [nm, hh] of [["Don55", X.hh55], ["Don20", X.hh20]]) {
  let n = 0, ma = 0, sl = 0, mo = 0, all3 = 0;
  for (let i = 260; i < X.n; i++) {
    if (hh[i] == null || X.c[i] < hh[i]) continue;
    n++;
    if (X.c[i] > X.ma200[i]) ma++;
    if (X.slope200[i] > 0) sl++;
    if (X.mom20[i] > 0) mo++;
    if (X.c[i] > X.ma200[i] && X.slope200[i] > 0 && X.mom20[i] > 0) all3++;
  }
  console.log(`  ${nm} 突破日 ${n}：>MA200 ${(ma / n * 100).toFixed(1)}% | MA200上斜 ${(sl / n * 100).toFixed(1)}% | 20日动量>0 ${(mo / n * 100).toFixed(1)}% | 三条全过 ${(all3 / n * 100).toFixed(1)}%`);
}
let tot = 0, c1 = 0, c2 = 0, c3 = 0;
for (let i = 260; i < X.n; i++) { tot++; if (X.c[i] > X.ma200[i]) c1++; if (X.slope200[i] > 0) c2++; if (X.mom20[i] > 0) c3++; }
console.log(`  基率（全体交易日）：>MA200 ${(c1 / tot * 100).toFixed(1)}% | MA200上斜 ${(c2 / tot * 100).toFixed(1)}% | 20日动量>0 ${(c3 / tot * 100).toFixed(1)}%`);

/* ---- 2. 前向 20 日收益"区分度"（复现评审所用算法）---- */
console.log("\n=== 2. 各条件对 20 日前向收益的区分度（真实复算，非引用）===");
function fwd(fn) { const a = []; for (let i = 260; i < X.n - 20; i++) if (fn(i)) a.push(X.c[i + 20] / X.c[i] - 1); return a; }
const mean = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length * 100 : NaN;
const tstat = a => { const mu = a.reduce((x, y) => x + y, 0) / a.length; const sd = Math.sqrt(a.reduce((x, y) => x + (y - mu) ** 2, 0) / (a.length - 1)); return mu / (sd / Math.sqrt(a.length)); };
const cases = [
  ["无条件", () => true], [">MA200", i => X.c[i] > X.ma200[i]], ["MA200上斜>0", i => X.slope200[i] > 0],
  ["20日动量>0", i => X.mom20[i] > 0], ["三确认全过", i => X.c[i] > X.ma200[i] && X.slope200[i] > 0 && X.mom20[i] > 0],
  ["Don55突破日", i => X.hh55[i] != null && X.c[i] >= X.hh55[i]],
];
const neg = [null, i => !(X.c[i] > X.ma200[i]), i => !(X.slope200[i] > 0), i => !(X.mom20[i] > 0),
i => !(X.c[i] > X.ma200[i] && X.slope200[i] > 0 && X.mom20[i] > 0), i => !(X.hh55[i] != null && X.c[i] >= X.hh55[i])];
cases.forEach((cs, k) => {
  const p = fwd(cs[1]), q = neg[k] ? fwd(neg[k]) : [];
  console.log(`  ${cs[0].padEnd(11)} n=${String(p.length).padStart(4)} 20日均${mean(p).toFixed(3).padStart(7)}% t=${p.length > 1 ? tstat(p).toFixed(2) : "—"}  | 不满足 n=${String(q.length).padStart(4)} ${mean(q).toFixed(3).padStart(7)}%  差${(mean(p) - mean(q)).toFixed(3).padStart(7)}pp`);
});

/* ---- 3. 止损跳空真实成本 ---- */
console.log("\n=== 3. 开盘即穿越止损（stop 未按要求成交）的真实频率与超额亏损 ===");
for (const k of ["510300", "159915", "510500", "518880"]) {
  const r = bt(k, Object.assign({}, base, { start: "2014-06-03" }));
  const g = r.trades.filter(t => t.why === "gap"), rr = r.trades.map(t => t.r);
  const lr = rr.filter(x => x < 0);
  console.log(`  ${k}: ${r.trades.length}笔 其中跳空出场${g.length}(${(g.length / r.trades.length * 100).toFixed(0)}%) 平均跳${(g.reduce((a, b) => a + b.gapSlip, 0) / (g.length || 1) * 100).toFixed(2)}% 最大${(Math.max(0, ...g.map(x => x.gapSlip)) * 100).toFixed(1)}% | 亏损单笔均${f(lr.reduce((a, b) => a + b, 0) / (lr.length || 1), 2)}R 最差${f(Math.min(...rr), 2)}R 最好${f(Math.max(...rr), 2)}R`);
}
console.log("\n  标的自身触及跌停日（真实发生，未复权）：");
for (const k of ["510300", "159915", "518880"]) {
  const rows = (k === "510300" ? S.sh510300_raw : RAW[k]), bad = [], consec = [];  // 跌停诊断必须用未复权（qfq毛刺会超带宽，见drift）
  for (let i = 1; i < rows.length; i++) { const x = rows[i].c / rows[i - 1].c - 1; if (x <= -(COSTS.limitFor(k, rows[i].d) - 0.002)) bad.push(rows[i].d + "(" + (x * 100).toFixed(1) + "%)"); }
  for (let i = 2; i < rows.length; i++) { const a = rows[i - 1].c / rows[i - 2].c - 1, b = rows[i].c / rows[i - 1].c - 1; if (a <= -(COSTS.limitFor(k, rows[i - 1].d) - 0.002) && b <= -(COSTS.limitFor(k, rows[i].d) - 0.002)) consec.push(rows[i - 1].d + "+" + rows[i].d); }
  console.log(`    ${k}(band ${k === "159915" ? "10%/20%按日期" : (LIMIT[k] * 100).toFixed(0) + "%"}) 跌停日 ${bad.length} 次: ${bad.slice(0, 6).join(" ")}${bad.length > 6 ? " …" : ""} | 连续两日: ${consec.length ? consec.join(", ") : "无"}`);
}

/* ---- 4. 危机窗口 ---- */
console.log("\n=== 4. 危机窗口内账户 vs 同窗 B&H（策略为全样本跑完后截窗）===");
const strat = bt("510300", Object.assign({}, base, { cashRate: 0.010 }));
const stratNoCash = bt("510300", base);
const WINS = [["2015-06-15", "2015-09-30", "2015 股灾"], ["2018-01-01", "2019-01-03", "2018 阴跌"],
["2021-02-18", "2024-02-05", "2021-24 慢熊"], ["2022-01-01", "2022-12-31", "2022 全年"], ["2024-09-20", "2024-10-09", "2024/9 闪涨(反向)"]];
for (const w of WINS) {
  const seg = strat.eq.filter(p => p.d >= w[0] && p.d <= w[1]);
  const rows = RAW["510300"].filter(r => r.d >= w[0] && r.d <= w[1]);
  if (seg.length < 2) continue;
  const st = seg[seg.length - 1].v / seg[0].v - 1, bh = rows[rows.length - 1].c / rows[0].c - 1;
  let pk = -1e18, dd = 0; for (const p of seg) { pk = Math.max(pk, p.v); dd = Math.min(dd, p.v / pk - 1); }
  let pk2 = -1e18, dd2 = 0; for (const p of rows) { pk2 = Math.max(pk2, p.c); dd2 = Math.min(dd2, p.c / pk2 - 1); }
  let wd = 0; for (let i = 1; i < seg.length; i++) wd = Math.min(wd, seg[i].v / seg[i - 1].v - 1);
  console.log(`  ${w[2].padEnd(16)} 策略${(st * 100).toFixed(2).padStart(6)}% (DD${(dd * 100).toFixed(1)}% 最差单日${(wd * 100).toFixed(2)}% 峰值敞口${(Math.max(...seg.map(p => p.exp)) * 100).toFixed(0)}%) | B&H${(bh * 100).toFixed(2).padStart(7)}% (DD${(dd2 * 100).toFixed(1)}%)`);
}

/* ---- 5. 全样本对拍 ---- */
console.log("\n=== 5. 全样本对拍 2014-01~2026-09（日频再平衡；B&H 加回股息 1.3%/年；现金 1.0%/年）===");
const dates = stratNoCash.eq.map(p => p.v ? p.d : p.d);
const cmap = new Map(RAW["510300"].map(r => [r.d, r.c]));
const bmap = new Map(RAW["511010"].map(r => [r.d, r.c]));
const sr = {}; stratNoCash.eq.forEach(p => sr[p.d] = p.v);
const DIV = 0.0, CASH = 0.010 / 244;  // T2b：qfq已含分红，DIV归零
const rets = { 交易层: [], 宽基B_H: [], 债B_H: [], 仓25: [], 混合_尺: [], 债40_60: [] };
for (let i = 1; i < dates.length; i++) {
  const d0 = dates[i - 1], d1 = dates[i];
  if (cmap.get(d0) == null || cmap.get(d1) == null) continue;
  const eq = cmap.get(d1) / cmap.get(d0) - 1 + DIV;
  const bd = bmap.get(d0) != null && bmap.get(d1) != null ? bmap.get(d1) / bmap.get(d0) - 1 : CASH;
  const tr = sr[d1] / sr[d0] - 1;
  rets["交易层"].push(tr); rets["宽基B_H"].push(eq); rets["债B_H"].push(bd);
  rets["仓25"].push(0.25 * eq + 0.75 * CASH);
  rets["混合_尺"].push(0.70 * tr + 0.30 * bd);
  rets["债40_60"].push(0.40 * eq + 0.60 * bd);
}
function stat(a) {
  let v = 1, pk = 1, dd = 0, wd = 0; const cum = [1];
  for (const r of a) { v *= (1 + r); pk = Math.max(pk, v); dd = Math.min(dd, v / pk - 1); wd = Math.min(wd, r); cum.push(v); }
  const yrs = a.length / 244, cagr = Math.pow(v, 1 / yrs) - 1;
  const mu = a.reduce((x, y) => x + y, 0) / a.length, sd = Math.sqrt(a.reduce((x, y) => x + (y - mu) ** 2, 0) / (a.length - 1));
  const vol = sd * Math.sqrt(244);
  return { cagr, dd, vol, sh: (cagr - 0.015) / vol, calmar: cagr / Math.abs(dd), worst: wd, n: a.length };
}
for (const k of Object.keys(rets)) {
  const s = stat(rets[k]);
  console.log(`  ${k.padEnd(10)} CAGR${(s.cagr * 100).toFixed(2).padStart(7)}% DD${(s.dd * 100).toFixed(1).padStart(6)}% vol${(s.vol * 100).toFixed(1).padStart(5)}% Sharpe${f(s.sh, 2).padStart(6)} Calmar${f(s.calmar, 2).padStart(6)} 最差单日${(s.worst * 100).toFixed(2)}%`);
}
const sCash = stat(rets["交易层"]);
console.log(`  交易层含 1% 现金收益后：CAGR ${(stat(strat.eq.slice(1).map((p, i) => p.v / strat.eq[i].v - 1))["cagr"] * 100).toFixed(2)}%（原 ${(sCash.cagr * 100).toFixed(2)}% 无现金收益）`);

/* ---- 6. 折算矩阵 ---- */
console.log("\n=== 6. 跌停折算 × 标的（同一策略，只换 sizing）===");
for (const k of ["510300", "159915", "518880"]) {
  for (const [nm, v] of [["不折算", {}], ["条件触发 2ATR>=8%", { zisuan: "cond", condTh: 0.08 }], ["常开", { zisuan: "always" }], ["条件触发 2ATR>=5%", { zisuan: "cond", condTh: 0.05 }]]) {
    const s = summarize(bt(k, Object.assign({}, base, { start: "2014-06-03" }, v)));
    console.log(`  ${k} ${nm.padEnd(20)} CAGR${(s.cagr * 100).toFixed(2).padStart(7)}% DD${(s.mdd * 100).toFixed(1).padStart(6)}% 平均敞口${(s.avgExp * 100).toFixed(1).padStart(5)}% 峰值${(s.maxExp * 100).toFixed(0).padStart(3)}% E=${f(s.mean, 3)}R t=${f(s.t, 2)} 最差${f(s.worstR, 1)}R`);
  }
}
/* ---- 7. 事前 6R 顶在"按止损成交"与"按跌停成交"两种口径下的对比 ---- */
console.log("\n=== 7. 敞口顶的两种口径：止损R vs 跌停gap R（1R=1%净值）===");
for (const k of ["510300", "159915", "518880"]) {
  const r = bt(k, Object.assign({}, base, { start: "2014-06-03" }));
  const maxExp = Math.max(...r.eq.map(p => p.exp));
  const gapLoss = maxExp * LIMIT[k];
  console.log(`  ${k}: 峰值名义敞口${(maxExp * 100).toFixed(0)}% → 若整段一字跌停，账户亏 ${(gapLoss * 100).toFixed(1)}% = ${(gapLoss * 100).toFixed(1)}R（止损口径下的在险只有 ${(0.01 * 100).toFixed(0)}R/笔）`);
}
