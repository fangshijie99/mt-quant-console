// S1 (2026-09-27): 试验数与DSR入报 — K/required_t/DSR + 每标的n/t/p (只读打印, 不写盘)
// 口径: K=60格(don{20,40,55,70,100}×m{1.5,2,2.5,3}×K{2,3,4}); required_t=3.00(Harvey);
// DSR用日频SR跨格sd→SR0+Pnorm简化式(与deflated_sharpe同族; 完整版见probe/deflated_sharpe.js)。
// t为交易流t(与DSR-t两套, 同指"现役不过"; 方向一致)。
const path = require("path");
const R = __dirname + path.sep;
const { bt, base } = require(path.join(R, "bt.js"));
const CFG0 = Object.assign({}, base, { cashRate: 0.010, start: "2014-06-03" });
const DONS = [20, 40, 55, 70, 100], MS = [1.5, 2, 2.5, 3], KS = [2, 3, 4];
const Pnorm = x => 0.5 * (1 + erf(x / Math.SQRT2));
function erf(x) { const s = x < 0 ? -1 : 1; x = Math.abs(x); const a = [0.254829592, -0.284496736, 1.421413741, -1.453152027, 1.061405429], p = 0.3275911;
  const t = 1 / (1 + p * x); return s * (1 - ((((a[4] * t + a[3]) * t + a[2]) * t + a[1]) * t + a[0]) * t * Math.exp(-x * x)); }
console.log("S1 K=60 required_t=3.00(Harvey) DSR门=0.95");
const s1out = { generated_at: new Date().toISOString(), K: 60, required_t: 3.0, dsr_gate: 0.95, symbols: {} };
for (const k of ["510300", "159915", "510500"]) {
  const cells = [];
  for (const don of DONS) for (const m of MS) for (const K of KS) {
    const o = bt(k, Object.assign({}, CFG0, { don, m, K }));
    if (o.trades.length < 5) continue;
    const r = []; for (let i = 1; i < o.eq.length; i++) r.push(o.eq[i].v / o.eq[i - 1].v - 1);
    const n = r.length, mean = r.reduce((a, b) => a + b, 0) / n;
    const sd = Math.sqrt(r.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1));
    const E = o.trades.reduce((a, x) => a + x.r, 0) / o.trades.length;
    const tsd = Math.sqrt(o.trades.reduce((a, x) => a + (x.r - E) ** 2, 0) / (o.trades.length - 1));
    cells.push({ don, m, K, sr: mean / sd, n, E, tr: o.trades.length, t: E / (tsd / Math.sqrt(o.trades.length)) });
  }
  const srs = cells.map(c => c.sr);
  const mean = srs.reduce((a, b) => a + b, 0) / srs.length;
  const sdSR = Math.sqrt(srs.reduce((a, b) => a + (b - mean) ** 2, 0) / (srs.length - 1));
  const K = cells.length, SR0 = sdSR * Math.sqrt(2 * Math.log(K));
  const dsr = c => Pnorm(c.sr - SR0);
  const cur = cells.find(c => c.don === 55 && c.m === 2 && c.K === 3);
  console.log(k + " 现役don55/m2/K3: n=" + cur.tr + " t=" + cur.t.toFixed(2) + " DSR=" + dsr(cur).toFixed(2) +
    " | 60格t>3: " + cells.filter(c => c.t > 3).length + " DSR>0.95: " + cells.filter(c => dsr(c) > 0.95).length);
  s1out.symbols[k] = { n: cur.tr, t: +cur.t.toFixed(2), dsr: +dsr(cur).toFixed(2), pass_t3: cells.filter(c => c.t > 3).length, pass_dsr: cells.filter(c => dsr(c) > 0.95).length };
}
try { require("fs").writeFileSync(require("path").join(__dirname, "..", "output", "s1.json"), JSON.stringify(s1out, null, 2)); } catch (e) {}
