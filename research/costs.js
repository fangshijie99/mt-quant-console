// costs.js — 单口径：费用/资金/年化/ATR 全仓唯一源（STEP7b三统）
// 研究用。bt.js base 经此处共用（pf/report 跟随）；build_perf/build_bundle/shadow/build_execution/yacangshi 引用此处，禁止各文件私设费率。
// 值锚定 STRATEGY §8（往返约0.11%）：单边佣金 0.00005＋滑点 0.0005。
const FEE = 0.00005, SLIP = 0.0005, CASH = 0.01, YEAR = 244;
function wilderATR(high, low, close, n) {
  const tr = [null];
  for (let i = 1; i < close.length; i++)
    tr.push(Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1])));
  const out = [null]; let a = null;
  for (let i = 1; i < tr.length; i++) { a = a == null ? tr[i] : (a * (n - 1) + tr[i]) / n; out.push(a); }
  return out;
}
module.exports = { FEE, SLIP, CASH, YEAR, wilderATR };
