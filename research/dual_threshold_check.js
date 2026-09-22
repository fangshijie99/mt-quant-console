// M1-U6: dual-threshold drift check
const fs = require("fs"), path = require("path");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
function check(key, band) {
  const k = real[key]; if (!k) return null;
  const bad = [];
  for (let i = 1; i < k.length; i++) {
    const chg = k[i].c / k[i-1].c - 1;
    if (Math.abs(chg) > band) bad.push({ d: k[i].d, chg: +(chg*100).toFixed(2) });
  }
  return { key, band, n: bad.length, days: bad };
}
const out = {
  qfq_10pct: check("sh510500_qfq", 0.101),
  raw_10pct: check("sh510500_raw", 0.101),
  verdict_note: "qfq reports bad but raw does not -> qfq restatement artifact; both report -> real extreme day",
};
fs.writeFileSync(path.join(__dirname, "drift_threshold_check.json"), JSON.stringify(out, null, 2));
console.log("[U6] qfq bad:", out.qfq_10pct.n, "| raw bad:", out.raw_10pct.n);
console.log("[U6] verdict:", out.raw_10pct.n === 0 && out.qfq_10pct.n > 0 ? "all qfq artifacts, market real" : "contains real extreme days");
