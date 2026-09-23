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
const inPool = !!(gate.above && gate.slope_up && gate.mom20 != null && gate.mom20 > 0);
const positions = (exe.positions || []).map(p => ({ symbol: (p.symbol || "").replace(".SH", "").replace(".SZ", ""), qty: p.qty, price: p.current || p.entry, stop: p.stop_now || p.init_stop, date: last.d }));
const RUNIT = (exe.r_unit) || 1e4;
const NAV = (exe.nav) || 1e6;
const dual = F.dualCaliber(positions, NAV, RUNIT);
const ticket = F.ticket6({ noNaked: true, unitOk: true, sideLocked: true, triggered: inPool, mult: 1.0, dualPass: dual.gapR <= 6 && dual.stopR <= 6 && dual.expPct <= 0.80 });
const report = {
  date: last.d, policy: policy.mode || "unknown",
  gate, in_pool: inPool,
  positions_n: positions.length, dual,
  ticket_go: ticket.go, ticket: ticket.ticket.map(t => ({ k: t.k, pass: t.pass })),
  action: inPool && ticket.go ? "WATCH_NEXT_OPEN" : "HOLD_CASH",
  note: "前者监控态：只打印不拦截，超12R连续20日或单日超20R才复核。研究用，非投资建议。",
  generated_at: new Date().toISOString(),
};
fs.writeFileSync(path.join(DIR, "daily_report.json"), JSON.stringify(report, null, 2));
fs.mkdirSync(path.join(ROOT, "output"), { recursive: true });
fs.writeFileSync(path.join(ROOT, "output", "daily_dual.json"), JSON.stringify(report, null, 2));
console.log("[daily] " + report.date + " gate_above=" + gate.above + " pool=" + inPool + " pos=" + positions.length + " exp=" + (dual.expPct * 100).toFixed(1) + "% gapR=" + dual.gapR + " stopR=" + dual.stopR + " GO=" + ticket.go + " action=" + report.action);
module.exports = { report };
