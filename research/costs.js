// costs.js — 单口径：费用/资金/年化/ATR 全仓唯一源（STEP7b三统）
// 研究用。bt.js base 经此处共用（pf/report 跟随）；build_perf/build_bundle/shadow/build_execution/yacangshi 引用此处，禁止各文件私设费率。
// 值锚定 STRATEGY §8（往返约0.11%）：单边佣金 0.00005＋滑点 0.0005。
const FEE = 0.00005, SLIP = 0.0005, CASH = 0.01, YEAR = 244;
const DIST_FLOOR = 0.04;  // 止损距离下限(4%×价): max(2×ATR, DIST_FLOOR×价), 执行侧7处共用, §8引擎无此参数(纯2×ATR, 见分叉登记)
function wilderATR(high, low, close, n) {
  const tr = [null];
  for (let i = 1; i < close.length; i++)
    tr.push(Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1])));
  const out = [null]; let a = null;
  for (let i = 1; i < tr.length; i++) { a = a == null ? tr[i] : (a * (n - 1) + tr[i]) / n; out.push(a); }
  return out;
}
// ---- 限价带宽（单源）：创业板按日期分段；ETF无ST，不建模ST档 ----
const LIMIT = { "510300": 0.10, "510500": 0.10, "518880": 0.10, "511010": 0.10, "159915": 0.20 };
const CUT_159915 = "2020-08-24";
const T0 = ["518880", "511010"];  // T+0：黄金/国债ETF，买入当日可卖
function sym6(sym) { return String(sym).replace(".SH", "").replace(".SZ", "").slice(-6); }
function limitFor(sym, date) {
  const s = sym6(sym);
  if (s === "159915" && date < CUT_159915) return 0.10;
  return LIMIT[s] != null ? LIMIT[s] : 0.10;
}
// 一字板锁死判定（只用o/h/l/c+限价，零新数据）：true=该方向无法成交
function locked(o, h, l, prev, lim) {
  const flat = (h - l) <= prev * 0.001;
  return { down: flat && o <= prev * (1 - lim + 0.002), up: flat && o >= prev * (1 + lim - 0.002) };
}
module.exports = { FEE, SLIP, CASH, YEAR, DIST_FLOOR, wilderATR, LIMIT, CUT_159915, T0, limitFor, locked };
