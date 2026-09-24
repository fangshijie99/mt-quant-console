// exec_filter.js — 执行外套，不动主计划 v1.0 (bt.js/pf.js)
// 研究用，非投资建议。信号照发，这里只砍仓：总名义<=60% + 双口径<=6R + 跌停限取小
// 用法: const F = require("./exec_filter.js"); F.qtyReco(...); F.enforceCaps(...); F.ticket6(...)
// 创业板分段：2020-08-24前10%，后20%；511010已修正0.10；其余按cache/limit_band
const fs = require("fs"), path = require("path");
const LIMIT_STATIC = (() => {
  const fb = { "510300": 0.10, "510500": 0.10, "518880": 0.10, "511010": 0.10, "159915": 0.20 };
  try {
    const j = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "cache", "limit_band.json"), "utf8"));
    const m = {};
    for (const [k, v] of Object.entries(j)) { const s = k.replace(/^(sh|sz)/, ""); if (typeof v === "number" && fb[s] != null) m[s] = v; }
    return Object.keys(m).length ? m : fb;
  } catch (e) { return fb; }
})();  // 单源：cache/limit_band.json（159915分段 overlay 见下，读不到回落内建）
const CUT_159915 = "2020-08-24";
function limitFor(sym, date) {
  const s = String(sym).replace(".SH", "").replace(".SZ", "");
  if (s === "159915" && date < CUT_159915) return 0.10;
  return LIMIT_STATIC[s] != null ? LIMIT_STATIC[s] : 0.10;
}
// single-source guard: cache overlay must agree with costs.js (fail loud on fork)
(() => { const C = require("./costs.js"); const vs = [["510300", "2026-09-23"], ["159915", "2021-01-04"], ["159915", "2019-01-04"], ["511010", "2026-09-23"]]; for (const [s, dt] of vs) { if (limitFor(s, dt) !== C.limitFor(s, dt)) throw new Error("limit source fork: exec_filter cache overlay != costs.js; edit costs.js (single source) instead"); } })();

function qtyReco(nav, riskPct, atrDist, price, limitPct, capPct) {
  const riskMoney = nav * riskPct;
  const qA = Math.floor((riskMoney / Math.max(atrDist, 1e-9)) / 100) * 100;
  const qL = Math.floor((riskMoney / Math.max(price * limitPct, 1e-9)) / 100) * 100;
  const qC = Math.floor((nav * capPct / Math.max(price, 1e-9)) / 100) * 100;
  const q = Math.min(qA, qL, qC);
  return { qty_atr: Math.max(0, qA), qty_limit: Math.max(0, qL), qty_cap: Math.max(0, qC), qty_reco: Math.max(0, q), binding: qL < qA ? "limit" : "atr" };
}
// positions: [{symbol, qty, price, stop}] price=现价 stop=止损价 nav=净值 rUnit=1R金额
function dualCaliber(positions, nav, rUnit) {
  let nom = 0, gapR = 0, stopR = 0;
  for (const p of positions) {
    const px = p.price, q = p.qty;
    const lim = limitFor(p.symbol, p.date || "9999-12-31");
    nom += q * px;
    gapR += q * px * lim / rUnit;
    stopR += Math.max(0, q * (px - p.stop)) / rUnit;
  }
  const expPct = nom / nav;
  return { nominal: nom, expPct: +expPct.toFixed(4), gapR: +gapR.toFixed(2), stopR: +stopR.toFixed(2) };
}
// 缩量线（**不是硬顶**）：总名义<=60%，gapR<=6，stopR<=6，超了等比缩量，不改方向
// ⚠ 术语澄清（2026-09-24）：6R 是【目标/缩量线】（本文件 + pools.json 晋升门「超6R天数==0」）；
//   8R 才是【硬顶】（强制空仓复核线，见 exec_policy.json 重议结论 + STRATEGY.md:298）。
//   两者动作不同（缩量 vs 空仓），不是同一个阈值，勿混。
function enforceCaps(positions, nav, rUnit, opt) {
  const o = Object.assign({ nomCap: 0.60, rCap: 6 }, opt || {});
  let cur = positions.map(p => Object.assign({}, p));
  const calc = () => dualCaliber(cur, nav, rUnit);
  let d = calc();
  let scale = 1;
  const needNom = d.expPct > o.nomCap ? o.nomCap / Math.max(d.expPct, 1e-9) : 1;
  const needGap = d.gapR > o.rCap ? o.rCap / Math.max(d.gapR, 1e-9) : 1;
  const needStop = d.stopR > o.rCap ? o.rCap / Math.max(d.stopR, 1e-9) : 1;
  scale = Math.min(needNom, needGap, needStop);
  if (scale < 1) {
    cur = cur.map(p => Object.assign({}, p, { qty: Math.floor(p.qty * scale / 100) * 100, _scaled: +scale.toFixed(3) }));
    d = calc();
  }
  return { positions: cur, scale: +scale.toFixed(3), dual: d, pass: d.expPct <= o.nomCap && d.gapR <= o.rCap && d.stopR <= o.rCap };
}
// 盘前6问：任一false=NO-GO，全部true才GO
// ticket6: Q1-Q3(noNaked/unitOk/sideLocked)为人工作业项(无数据源, 调用方恒传true, 非自动测量);
// Q4触发/Q5乘数档/Q6双口径为计算项。R5注记(2026-09-24): 前三问恒真属设计(结构真值+人工姿态), 非阈值被架空。
function ticket6(q) {
  const t = [
    { k: "1", q: "负凸性否决", pass: !!q.noNaked },
    { k: "2", q: "Unit已算", pass: !!q.unitOk },
    { k: "3", q: "左右锁死", pass: !!q.sideLocked },
    { k: "4", q: "机械触发", pass: !!q.triggered },
    { k: "5", q: "乘数0.5/1.0", pass: q.mult === 0.5 || q.mult === 1.0 },
    { k: "6", q: "止损口径<=8R且名义<=80%(跌停口径仅打印)", pass: !!q.dualPass },
  ];
  return { ticket: t, go: t.every(x => x.pass) };
}
module.exports = { LIMIT_STATIC, CUT_159915, limitFor, qtyReco, dualCaliber, enforceCaps, ticket6 };
if (require.main === module) {
  // 自检：三标的各40%满仓应被砍到60%内且gapR<=6
  const demo = [
    { symbol: "510300", qty: 80000, price: 4.6, stop: 4.47, date: "2026-09-22" },
    { symbol: "159915", qty: 100000, price: 2.5, stop: 2.4, date: "2026-09-22" },
    { symbol: "518880", qty: 80000, price: 5.0, stop: 4.9, date: "2026-09-22" },
  ];
  const r = enforceCaps(demo, 1e6, 1e4, {});
  console.log("[exec_filter] selftest scale=" + r.scale + " exp=" + (r.dual.expPct * 100).toFixed(1) + "% gapR=" + r.dual.gapR + " stopR=" + r.dual.stopR + " pass=" + r.pass);
  console.log("[exec_filter] limit 159915 pre/post cut: " + limitFor("159915", "2020-01-01") + "/" + limitFor("159915", "2021-01-01") + " 511010:" + limitFor("511010", "2026-01-01"));
}
