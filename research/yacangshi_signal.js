// M1-W6: 压舱石信号卡 v1 — node research/yacangshi_signal.js
// T3: 持仓态（影子 presumed）＋ SELL_NEXT_MONDAY_OPEN ＋ 砍 mom20（154突破日100%恒真，死规则，保留为诊断字段）。
// 诚实边界：无券商无成交，持仓为影子推演（presumed），只给 SELL 判据用，不记 pnl（台账的事）。
// 状态文件默认 research/yacangshi_state.json（测试可用 YACANGSHI_STATE 注入临时路径）；无影子仓且无跳变时不落盘。
// R2注记(2026-09-24): SELL动作为 NEXT_MONDAY（与回放次日离场语义分叉，维持现状见下）；
// entry记周五收盘信号参考价（下周一开盘价周五不可知），执行价以回放为准；state超30日历日视为陈旧丢弃（STALE_DAYS）。
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const STATE_PATH = process.env.YACANGSHI_STATE || path.join(__dirname, "yacangshi_state.json");
if (require.main === module) { // N3仓内替代(2026-09-27): 上游guard跳过日下游不重建(被build_bundle require时不触发)
  try { const _ur = JSON.parse(fs.readFileSync(path.join(__dirname, "update_report.json"), "utf8")); const _bj = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); if (_ur.skipped && _ur.date === _bj) { console.log("[guard-skip] 上游今日跳过，下游不重建"); process.exit(0); } } catch (e) {} }
function loadState() { try { return JSON.parse(fs.readFileSync(STATE_PATH, "utf8")); } catch (e) { return { position: null }; } }
function validPos(p, curD) {
  if (!(p && isFinite(p.entry) && isFinite(p.stop) && isFinite(p.target_w))) return null;
  // R2c: state日期新鲜度校验 — entry_date距今超STALE_DAYS日历日视为断跑陈旧，丢弃（防陈旧stop照用）
  if (curD && p.entry_date && (Date.parse(curD) - Date.parse(p.entry_date)) / 86400000 > 30) return null;
  return p;
}
function indicators(k) {
  const c = k.map(r => r.c);
  const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i - 199, i + 1).reduce((a, b) => a + b, 0) / 200);
  const mom20 = c.map((v, i) => i < 20 ? null : v / c[i - 20] - 1);
  const r = c.map((v, i) => i ? v / c[i - 1] - 1 : 0);
  const vol20 = r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(Math.max(0, i - 19), i + 1).reduce((a, b) => a + b * b, 0) / Math.min(i, 20)) * Math.sqrt(244));
  const atr = COSTS.wilderATR(k.map(rr => rr.h), k.map(rr => rr.l), c, 14);
  return { c, ma200, mom20, vol20, atr };
}
function computeSignal(k, state) {
  const ind = indicators(k);
  const c = ind.c, ma200 = ind.ma200, mom20 = ind.mom20, vol20 = ind.vol20, atr = ind.atr;
  const i = c.length - 1;
  const gate = {
    close: +c[i].toFixed(3), ma200: ma200[i] == null ? null : +ma200[i].toFixed(3),
    above: ma200[i] != null && c[i] > ma200[i],
    slope_up: ma200[i] != null && ma200[i - 20] != null && ma200[i] > ma200[i - 20],
    mom20: mom20[i] == null ? null : +mom20[i].toFixed(4),
    vol20_ann: vol20[i] == null ? null : +vol20[i].toFixed(4),
    atr14: atr[i] == null ? null : +atr[i].toFixed(4),
  };
  const inPool = gate.above && gate.slope_up;
  const sigDow = new Date(k[i].d + "T12:00:00").getDay();
  const stopDist = Math.max(2 * (gate.atr14 || 0), COSTS.DIST_FLOOR * gate.close); // 注(2026-09-28 用户圈加注维持): 信号卡显示止损位保留地板; 引擎纯ATR, 见B1
  const pos = validPos((state && state.position) || null, k[i].d);
  let action, note, targetW, stopPrice, nextState = state, touched = false;
  if (pos) {
    const stopHit = c[i] <= pos.stop;
    const maBreak = !gate.above;
    if (stopHit || maBreak) {
      action = "SELL_NEXT_MONDAY_OPEN";
      note = "平影子仓（" + (stopHit ? "触止损" : "") + (stopHit && maBreak ? "+" : "") + (maBreak ? "破MA200" : "") + "），presumed";
      targetW = 0; stopPrice = +pos.stop.toFixed(3);
      nextState = { position: null, last_exit: { signal_date: k[i].d, reason: stopHit && maBreak ? "stop+ma" : stopHit ? "stop" : "ma", stop_ref: pos.stop } };
      touched = true;
    } else {
      action = "HOLD_POSITION";
      note = "持有影子仓：未破MA200且未触止损";
      targetW = pos.target_w; stopPrice = +pos.stop.toFixed(3);
    }
  } else {
    targetW = inPool ? +(Math.min(0.30, 0.18 / Math.max(gate.vol20_ann, 0.05))).toFixed(3) : 0;
    stopPrice = inPool ? +(gate.close - stopDist).toFixed(3) : null;
    if (inPool && sigDow === 5) {
      action = "BUY_NEXT_MONDAY_OPEN"; note = "开影子仓（周五触发，presumed下周一开盘成交；entry记周五收盘信号参考价，执行价以回放为准）";
      nextState = { position: { entry: gate.close, atr_at_entry: gate.atr14, stop: stopPrice, entry_date: k[i].d, target_w: targetW, presumed: true } };
      touched = true;
    } else {
      action = inPool ? "WATCH_ONLY_UNTIL_FRIDAY" : "HOLD_CASH";
      note = inPool ? "在池等周五" : "观望期 (压舱石条款: 均线下方不接刀)";
    }
  }
  const card = {
    signal_date: k[i].d, strategy: "yacangshi_v1", frequency: "daily-status/weekly-exec",
    gate, in_pool: inPool,
    shadow_position: pos ? { entry: pos.entry, stop: pos.stop, presumed: true } : null,
    position: { target_w: targetW, stop_price: stopPrice, stop_dist_pct: +(stopDist / gate.close).toFixed(4) },
    action, regime_note: pos ? "影子持仓中" : inPool ? "趋势池内" : "观望期 (压舱石条款: 均线下方不接刀)",
    account_model: "isolated_1M_per_symbol",
    disclaimer: "模拟信号 · 非投资建议 · 执行动作仅限周五 · 持仓为影子推演",
  };
  return { card, nextState, touched };
}
function main() {
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
  const k = real["sh510300_qfq"];
  const state = loadState();
  const hadFile = fs.existsSync(STATE_PATH);
  const r = computeSignal(k, state);
  const card = r.card;
  const out = path.join(__dirname, "..", "output");
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "yacangshi_signal.json"), JSON.stringify(card, null, 2));
  if (r.touched || hadFile) fs.writeFileSync(STATE_PATH, JSON.stringify(r.nextState, null, 2));
  console.log("[signal] date=" + card.signal_date + " in_pool=" + card.in_pool + " action=" + card.action + " target_w=" + card.position.target_w);
}
if (require.main === module) main();
module.exports = { computeSignal, loadState, indicators, validPos };
