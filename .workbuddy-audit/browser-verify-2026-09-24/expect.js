// expect.js — 从 bundle → 期望值dump（Task A 真浏览器核对的地面真值）
// 用法: node expect.js   （只读，不写仓库任何文件）
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = "C:/Users/outlo/Desktop/mt-quant-console";
const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "bundle_real.js"), "utf8"), ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, "bundle_days.js"), "utf8"), ctx);
const B = ctx.window.BUNDLE;
const days = ctx.window.BUNDLE_DAYS || [];
const out = {};
out.core_keys = Object.keys(B).sort();
out.days_total = B.meta.days_total;
out.days_len_module = days.length;
out.meta_protocol = B.meta.protocol_version;
out.meta_contract = B._contract_version;
out.meta_generated_at = B.meta.generated_at;
out.meta_days_fields = B.meta.days_fields;
out.meta_paper_day_fields = B.meta.paper_day_fields;
out.mock_fields = B.meta.mock_fields;
out.curves_master_R12_dates_len = (B.curves.master_R12.dates || []).length;
out.execution = {
  nav: B.execution.nav, r_unit: B.execution.r_unit, r_cap: B.execution.r_cap,
  atr_etf: B.execution.atr_etf, atr_idx: B.execution.atr_idx,
  worst_exec: B.execution.worst_exec,
  positions_len: (B.execution.positions || []).length,
  ticket: (B.execution.ticket || []).map(t => ({ k: t.k, pass: t.pass })),
  r_ledger_trades: B.execution.r_ledger.trades,
  r_series_len: (B.execution.r_ledger.r_series || []).length,
  breakers: B.execution.breakers,
};
out.alerts_len = (B.alerts || []).length;
out.ledger_len = (B.ledger || []).length;
out.scoreboard_keys = Object.keys(B.scoreboard || {}).length;
out.masters_len = (B.masters || []).length;
out.live_run = B.live_run;
out.paper_day = B.paper_day;
out.paper_day_keys = Object.keys(B.paper_day || {}).sort();

// --- 研究实验室 · 分歧热力图期望 ---
const vDays = days.filter(d => d.views && d.views.length);
out.heat = {
  vDays_len: vDays.length,
  masters_per_day: vDays.length ? vDays[vDays.length - 1].views.length : 0,
  grid_cells_expected: vDays.length ? vDays.length * vDays[vDays.length - 1].views.length : 0,
  first_date: vDays.length ? vDays[0].date : null,
  last_date: vDays.length ? vDays[vDays.length - 1].date : null,
  colored_cols: vDays.filter(d => d.views.some(v => v.stance !== "flat"))
    .map(d => ({ date: d.date, n_long: d.views.filter(v => v.stance === "long").length,
                 n_short: d.views.filter(v => v.stance === "short").length,
                 who: d.views.filter(v => v.stance !== "flat").map(v => v.guru + ":" + v.stance + ":" + v.conf) })),
};
// --- 思维链路期望 ---
const withChain = days.filter(d => d.chain);
const lastChain = withChain.length ? withChain[withChain.length - 1].chain : null;
out.chain = {
  days_with_chain: withChain.length,
  last_chain_date: lastChain ? lastChain.date : null,
  phases_len: lastChain ? (lastChain.phases || []).length : 0,
  phases: lastChain ? (lastChain.phases || []).map(p => ({ title: p.title, kind: p.kind, dur: (p.dur === undefined ? "(absent)" : p.dur) })) : [],
  speeches_len: lastChain ? (lastChain.speeches || []).length : 0,
  rounds_used: lastChain ? lastChain.rounds_used : null,
  rounds: lastChain ? lastChain.rounds : null,
  last_day_rounds_used: days.length ? days[days.length - 1].rounds_used : null,
};
// --- days 字段覆盖抽样 ---
out.sample_last_day = days[days.length - 1];
out.states_len = (B.states.states || []).length;

fs.writeFileSync(require("path").join(__dirname, "expect.json"), JSON.stringify(out, null, 2), "utf8");
console.log("expect.json written: heat.vDays_len=" + out.heat.vDays_len + " masters=" + out.heat.masters_per_day +
  " colored_cols=" + out.heat.colored_cols.length + " | chain.phases=" + out.chain.phases_len +
  " chain.rounds_used=" + out.chain.rounds_used + " | worst.current=" + out.execution.worst_exec.current +
  " atr_etf=" + out.execution.atr_etf);
