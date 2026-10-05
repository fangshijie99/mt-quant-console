// daily_report.js — 双口径日报，研究用，非投资建议
// 输入: real.json + execution.json + cache/limit_band.json + exec_policy.json
// 输出: research/daily_report.json + output/daily_dual.json（今日快照，可审计）
const fs = require("fs"), path = require("path");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const F = require("./exec_filter.js");
function load(p, fb) { try { return JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return fb; } }
const real = load(path.join(DIR, "real.json"), {});
const exe = load(path.join(DIR, "execution.json"), { positions: [] });
const policy = load(path.join(DIR, "exec_policy.json"), { mode: "unknown" });
const k = real["sh510300_qfq"] || [];
const c = k.map(r => r.c);
const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i - 199, i + 1).reduce((a, b) => a + b, 0) / 200);
const mom20 = c.map((v, i) => i < 20 ? null : v / c[i - 20] - 1);
const i = c.length - 1;
const last = k[i] || { d: "unknown", c: 0 };
const gate = { close: +((last.c) || 0).toFixed(3), ma200:(ma200[i] == null ? null : +ma200[i].toFixed(3)), above: ma200[i] == null ? null : last.c > ma200[i], slope_up: (ma200[i] == null || ma200[i - 20] == null) ? null : ma200[i] > ma200[i - 20], mom20: mom20[i] == null ? null : +mom20[i].toFixed(4) };
  const inPool = !!(gate.above && gate.slope_up);  // T3：mom20移出触发（154突破日100%恒真），诊断字段保留
const positions = (exe.positions || []).map(p => ({ symbol: (p.symbol || "").replace(".SH", "").replace(".SZ", ""), qty: p.qty, price: p.current || p.entry, stop: p.stop_now || p.init_stop, date: last.d }));
const RUNIT = (exe.r_unit) || 1e4;
const NAV = (exe.nav) || 1e6;
const dual = F.dualCaliber(positions, NAV, RUNIT);
const ticket = F.ticket6({ noNaked: true, unitOk: true, sideLocked: true, triggered: inPool, mult: 1.0, dualPass: dual.stopR <= 8 && dual.expPct <= 0.80 });
const histPath = path.join(ROOT, "output", "daily_history.jsonl");
let histPast = [];
try {
  const rawH = fs.readFileSync(histPath, "utf8");
  for (const ln of rawH.split("\n")) { if (!ln.trim()) continue; try { histPast.push(JSON.parse(ln)); } catch (e) { console.log("[daily] history skip bad line"); } }
} catch (e) { histPast = []; }
histPast = histPast.filter(h => h.date !== last.d);
const trailGs = histPast.slice(-19).map(h => h.gapR).concat([dual.gapR]); // 注: 按run记录数取20(非交易日历; 调度含周末, 约当14交易日, 口径差记录在案)
const breach = { gap_gt21: dual.gapR > 21, stop_gt8: dual.stopR > 8, trail20_gap12: trailGs.filter(g => g > 12).length, trail20_n: trailGs.length, warming: trailGs.length < 20 };
// R9-A12 + R9-A9 (2026-09-27): 运行体征(主症状pipeline_missing + data_stale/stage_failed下钻) + lag
let stagesInfo = null;
try { stagesInfo = JSON.parse(fs.readFileSync(path.join(ROOT, "output", "stages.json"), "utf8")); } catch (e) {}
const _todayD = new Date().toISOString().slice(0, 10);
const _sd = Math.round((Date.parse(_todayD) - Date.parse(last.d)) / 86400000);
const _staleDays = isNaN(_sd) ? 99 : Math.max(0, _sd);
const _tails = {}; for (const kk in real) { const a = real[kk]; if (a && a.length) _tails[kk] = a[a.length - 1].d; }
const _stageBad = (stagesInfo && stagesInfo.stages ? stagesInfo.stages : []).filter(s => !s.ok).map(s => s.stage);
const _prevDone = !!(stagesInfo && stagesInfo.chain_done);
const pipe = { pipeline_missing: !_prevDone, data_stale_days: _staleDays, stage_failed: _stageBad, lag: { date: last.d, stale_days: _staleDays, tails: _tails } };
// P-4观测位(2026-10-06): J末日corr读execution.corr(生产闸同源), 只打印不判定。
const corrObs = (exe.corr && exe.corr.max120 != null) ? { max120: exe.corr.max120, tier: exe.corr.tier || 0 } : { max120: null, tier: null };
const report = {
  date: last.d, policy: policy.mode || "unknown",
  gate, in_pool: inPool,
  positions_n: positions.length, dual,
  ticket_go: ticket.go, ticket: ticket.ticket.map(t => ({ k: t.k, pass: t.pass })),
  const_true: [1, 2, 3, 5], // A4(2026-09-27): 六问中四问恒真(noNaked/unitOk/sideLocked/mult字面量)，界面按app.js:1990同类口径显示，不删问
  action: inPool && ticket.go ? "WATCH_NEXT_OPEN" : "HOLD_CASH",
  breach, pipe, corr: corrObs,
  note: "前者监控态：只打印不拦截，超12R连续20日或单日超21R才复核。研究用，非投资建议。",
  generated_at: new Date().toISOString(),
};
fs.writeFileSync(path.join(DIR, "daily_report.json"), JSON.stringify(report, null, 2));
fs.mkdirSync(path.join(ROOT, "output"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "output", "daily_dual.json"), JSON.stringify(report, null, 2));
histPast.push({ date: report.date, above: gate.above, in_pool: inPool, positions_n: positions.length, gapR: dual.gapR, stopR: dual.stopR, expPct: dual.expPct, ticket_go: ticket.go, action: report.action });
fs.writeFileSync(histPath, histPast.map(h => JSON.stringify(h)).join("\n") + "\n");

// ---- 人工推送通道 ----
// 此前 kill/promotion 只靠人读 console 打印（无持久化、无醒目标记）。这里把触发条件落成
// output/alerts.jsonl —— 本地终端唯一的「推送」形态：持久告警行，前端状态条据此亮灯。
try {
  const alertPath = path.join(ROOT, "output", "alerts.jsonl");
  let prev = [];
  try { prev = fs.readFileSync(alertPath, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l)); } catch (e) { prev = []; }
  const fired = [];
  if (breach.gap_gt21) fired.push({ kind: "gap_gt21", detail: "跌停口径 " + dual.gapR + "R > 21R" });
  if (breach.stop_gt8) fired.push({ kind: "stop_gt8", detail: "止损口径 " + dual.stopR + "R > 8R" });
  if (pipe.pipeline_missing) fired.push({ kind: "pipeline_missing", detail: "上一链未完整(chain_done缺失)" });
  if (pipe.data_stale_days > 1) fired.push({ kind: "data_stale", detail: "尾日落后" + pipe.data_stale_days + "天" });
  for (const s of pipe.stage_failed) fired.push({ kind: "stage_failed", detail: "阶段失败:" + s });
  if (!breach.warming && breach.trail20_gap12 >= 20) fired.push({ kind: "trail20_gap12", detail: "连续 20 日跌停口径 >12R" });
  const fresh = fired.filter(f => !prev.some(p => p.date === report.date && p.kind === f.kind));
  if (fresh.length) fs.appendFileSync(alertPath, fresh.map(f => JSON.stringify(Object.assign({ date: report.date }, f))).join("\n") + "\n");
  console.log("[daily] alerts: " + (fired.length ? fired.map(f => f.kind).join(",") + "（已落 output/alerts.jsonl）" : "无触发"));
} catch (e) { console.log("[daily] alerts skip: " + String(e.message).slice(0, 60)); }

console.log("[daily] " + report.date + " gate_above=" + gate.above + " pool=" + inPool + " pos=" + positions.length + " exp=" + (dual.expPct * 100).toFixed(1) + "% gapR=" + dual.gapR + " stopR=" + dual.stopR + " GO=" + ticket.go + " action=" + report.action + " corrMax=" + corrObs.max120 + " tier=" + corrObs.tier);
module.exports = { report };
