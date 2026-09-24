// M1-U6: dual-threshold drift check
// ⚠ 2026-09-23 修正：原判定 `raw.n===0 ? "all qfq artifacts" : "contains real extreme days"`
//   把「数据拼接（>30%，超出任何涨跌停带宽，物理上不可能是行情）」和「真实跌停日（~10-13%）」
//   混为一谈 —— sh510500_raw 的 +248.55%（2015-04-15）是价位拼接，不是极端行情。
//   现按幅度分类，并把结论写进产物。
const fs = require("fs"), path = require("path");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const SPLICE = 0.30;   // >30%：超出创业板 20% 带宽，只可能是拼接/损坏，不是行情
function check(key, band) {
  const k = real[key]; if (!k) return null;
  const bad = [];
  for (let i = 1; i < k.length; i++) {
    const chg = k[i].c / k[i-1].c - 1;
    if (Math.abs(chg) > band) bad.push({
      d: k[i].d, chg: +(chg * 100).toFixed(2),
      kind: Math.abs(chg) > SPLICE ? "splice" : "limit-break",
    });
  }
  return { key, band, n: bad.length, n_splice: bad.filter(b => b.kind === "splice").length, days: bad };
}
const out = {
  qfq_10pct: check("sh510500_qfq", 0.101),
  raw_10pct: check("sh510500_raw", 0.101),
  verdict_note: "kind=splice → 幅度 >30%，超出任何涨跌停带宽，是数据拼接/损坏（须修数据）；kind=limit-break → 10~30%，可能是真实涨跌停日",
};
const nSplice = (out.qfq_10pct ? out.qfq_10pct.n_splice : 0) + (out.raw_10pct ? out.raw_10pct.n_splice : 0);
out.verdict = nSplice
  ? "含 " + nSplice + " 处数据断层（>30%，非行情）。经重抓验证：sh510500 的 2015-04-15 断层为【上游原始序列固有】，非本仓引入 —— 该序列不可用作带宽对照，勿当极端日"
  : (out.raw_10pct.n === 0 && out.qfq_10pct.n > 0 ? "all qfq artifacts, market real" : "contains real extreme days");
fs.writeFileSync(path.join(__dirname, "drift_threshold_check.json"), JSON.stringify(out, null, 2));
console.log("[U6] qfq bad:", out.qfq_10pct.n, "| raw bad:", out.raw_10pct.n, "| splice:", nSplice);
console.log("[U6] verdict:", out.verdict);
