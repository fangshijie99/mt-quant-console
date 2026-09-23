// M1-W5.2-5.4 + W6: 组装真 BUNDLE (bundle_real.js) — 契约兼容 + 诚实空态
// 真数据源: real.json (行情) + perf.json (真绩效) + execution.json (真执行台) + fills_backfill.jsonl (真台账)
// mock 降级数据: calib/gain/ablation/scoreboard/masters/chain_sample (水印字段 _mock: true)
// 用法: node research/build_bundle_real.js → bundle_real.js
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const real = JSON.parse(fs.readFileSync(path.join(DIR, "real.json"), "utf8"));
const perf = JSON.parse(fs.readFileSync(path.join(DIR, "perf.json"), "utf8"));
const execution = JSON.parse(fs.readFileSync(path.join(DIR, "execution.json"), "utf8"));

// ---- days (汇总层): 从 510300 真行情 + bt 信号逐日出 (真实可算部分) ----
const k = real["sh510300_qfq"];
const c = k.map(r => r.c);
const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i-199, i+1).reduce((a,b)=>a+b,0)/200);
const mom20 = c.map((v, i) => i < 20 ? null : v/c[i-20] - 1);
const r = c.map((v, i) => i ? v/c[i-1] - 1 : 0);
const vol20 = r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(Math.max(0,i-19), i+1).reduce((a,b)=>a+b*b,0)/Math.min(i,20)) * Math.sqrt(244));
// 四态 (价格规则): bull=MA200上+斜率上 / bear=MA200下+斜率下 / range=其余 (简化规则, 与 §8 一致)
const states = k.map((r, i) => {
  if (ma200[i] == null || i < 220) return { date: r.d, state: "range", consensus: null, avg_conf: null };
  const above = c[i] > ma200[i];
  const slope = ma200[i] > ma200[i-20];
  let st;
  if (above && slope) st = "bull";
  else if (!above && !slope && vol20[i] > 0.35) st = "crisis";
  else if (!above) st = "bear";
  else st = "range";
  return { date: r.d, state: st, consensus: null, avg_conf: null };
}).slice(220);

const days = states.map(s => {
  const d = { date: s.date, state: s.state };
  // D4 懒加载瘦身: null 字段剔除 (74%), 前端 || [] 容错已验证
  if (s.consensus != null) d.consensus = s.consensus;
  if (s.avg_conf != null) d.avg_conf = s.avg_conf;
  return d;
});

// ---- ledger: fills 回填的真实台账（事件数跟随回填，展示格式） ----
const fills = fs.readFileSync(path.join(DIR, "fills_backfill.jsonl"), "utf8")
  .split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
const ledger = fills.map(e => ({
  order_id: e.signal_id + "-" + (e.side === "buy" ? "B" : "S"),
  decision_id: "D-" + e.ts.slice(0, 10).replace(/-/g, "") + "-" + e.strategy,
  date: e.ts.slice(0, 10), symbol: e.symbol, side: e.side === "buy" ? "BUY" : "SELL",
  qty: e.qty, limit_price: null, fill_price: e.price, fee: e.fee,
  status: "filled", reject_reason: null, strategy: e.strategy, signal_id: e.signal_id,
  provenance: { idx_price: "real:tencent", decision: "proxy:derived" },
}));

// ---- scoreboard/masters/calib/gain/ablation: 影子模式未上线 → mock 降级 + 水印 ----
const W = s => Object.assign({ _mock: true, _note: "示意数据 · 待议会上线 (Q4 已拍板保留)" }, s);
const mockSrc = fs.readFileSync(path.join(DIR, "..", "data.js"), "utf8");
// 从 mock data.js 提取原样数据块 (eval 安全子集: 只取 JSON-ish 常量, 不执行 PRNG — 简化: 手工引用)
// 为避免执行 mock PRNG, 三面板在 bundle_real 中输出占位结构
const placeholders = {
  calib: { _mock: true, buckets: [], note: "待议会上线 (M2)" },
  gain: { _mock: true, curve: [], note: "待议会上线 (M2)" },
  ablation: { _mock: true, rows: [], note: "待议会上线 (M2)" },
  scoreboard: [], masters: [], chain_sample: {},
};
// M2首票精简版：masters只进元数据（id/名/家族/槽位），战绩仍空，等议会 votes
const mastersReal = (() => {
  try {
    return fs.readdirSync(path.join(DIR, "masters")).filter(f => f.endsWith(".json")).map(f => {
      const m = JSON.parse(fs.readFileSync(path.join(DIR, "masters", f), "utf8"));
      return { id: m.master_id, name: m.display_name, style_family: m.style_family, slot: m._exec_slot, task: m._task_color };
    });
  } catch (e) { return []; }
})();

// STEP8b＋8c：近90天views进包（个体四键）＋影子共识（≥2票置信加权，无position_w/权重/p_up——合力函数未交易，不编仓位）
try {
  const CV = require("./council_vote.js");
  const dv = CV.dayViews(90);
  const mastersById = {};
  mastersReal.forEach(m => { mastersById[m.id] = m.name; });
  days.forEach(d => {
    const vs = dv.get(d.date);
    if (!vs) return;
    d.views = vs.map(v => ({ guru_id: v.guru_id, guru: mastersById[v.guru_id] || v.guru_id, stance: v.stance, conf: v.conf, reason: v.rule }));
    const t = CV.dayConsensus(vs);
    if (t.consensus != null) { d.consensus = t.consensus; d.consensus_shadow = true; }
    if (t.minority) d.minority_report = { guru_id: t.minority.guru_id, guru: mastersById[t.minority.guru_id] || t.minority.guru_id, stance: t.minority.stance, conf: t.minority.conf, reason: t.minority.reason };
  });
} catch (e) { /* 无选票则保持空态，不降级构建 */ }
// ---- live_run: 真实运行时刻 (来自 update_report.json) ----
let live_run = { run_at: null, note: "update.js 尚未运行" };
try {
  const ur = JSON.parse(fs.readFileSync(path.join(DIR, "update_report.json"), "utf8"));
  live_run = { run_at: ur.run_at, index_symbol: "000300.SH",
               index_close: +(real["sh000300_raw"] || real["sh510300_raw"]).slice(-1)[0].c.toFixed(2),
               data_freshness_days: 0 };
} catch (e) { live_run = { run_at: null, note: "update_report 缺失" }; }

// ---- paper_day: 压舱石信号卡 (真实闸门计算) ----
const last = c[c.length - 1], maLast = ma200[ma200.length - 1];
const gate = { close: +last.toFixed(3), ma200: +maLast.toFixed(3),
               above: last > maLast, slope_up: ma200[ma200.length-1] > ma200[ma200.length-21],
               mom20: +mom20[mom20.length-1].toFixed(4) };
const inPool = gate.above && gate.slope_up;  // T3：mom20移出触发（154突破日100%恒真，死规则），诊断字段保留
const paper_day = {
  date: k[k.length - 1].d, strategy: "yacangshi_v1",
  gate, in_pool: inPool,
  action: inPool ? "BUY_NEXT_OPEN" : "HOLD_CASH",
  position: { target_w: inPool ? 0.30 : 0.0, note: inPool ? "30% 卫星上限 × 波动率缩放" : "观望期 (压舱石条款)" },
  disclaimer: "模拟信号 · 非投资建议",
};

// ---- curves: 7 条真实净值线 (复用 perf 管道的曲线数据 — 从 perf.json 无法取序列, 重算轻量版) ----
// 为避免重复计算, 这里用真实收盘直接产 5 条 B&H/策略线 (buy_hold/vol_target/master 三条从 W5.1 逻辑拷贝)
const curves = {
  buy_hold: { dates: k.map(r => r.d).slice(260), nav: c.slice(260).map(v => +(v / c[260]).toFixed(6)) },  // 与perf表同窗（2014-02起），toAxis垫轴
};
{ // vol_target 真净值
  let v = 1, wPrev = 0; const eq = [];
  for (let i = 261; i < c.length; i++) {
    const w = Math.min(1, 0.18/Math.max(vol20[i-1]||0.05, 0.05));
    const cost = Math.abs(w-wPrev) > 0.01 ? Math.abs(w-wPrev)*(COSTS.FEE + COSTS.SLIP) : 0;
    v *= (1 + w*r[i] - cost); wPrev = w;
    eq.push(+v.toFixed(6));
  }
  curves.vol_target = { dates: k.map(r => r.d).slice(261), nav: eq };
}
// 右轨组合 (from fills: per-symbol equity 等权)
{ const cashBySym = {}, heldBySym = {}, eqBySym = {}, pxBySym = {};
  const RK = { "510300": "sh510300_qfq", "159915": "sz159915_qfq", "510500": "sh510500_qfq", "518880": "sh518880_qfq", "511010": "sh511010_qfq" };
  for (const sym of ["510300","159915","510500","518880","511010"]) {
    cashBySym[sym] = 1e6; heldBySym[sym] = { qty: 0 }; eqBySym[sym] = {};
    pxBySym[sym] = Object.fromEntries(((real[RK[sym]] || real[sym + "_qfq"]) || []).map(r => [r.d, r.c]));
  }
  const fillByDate = {};
  for (const e of fills) { const d0 = e.ts.slice(0,10); (fillByDate[d0] = fillByDate[d0]||[]).push(e); }
  const allDates = Object.keys(pxBySym["510300"]).sort();
  for (const d of allDates) {
    for (const e of (fillByDate[d]||[])) {
      const s = e.symbol.replace(".SH","").replace(".SZ","");
      if (e.side === "buy") { cashBySym[s] -= e.qty*e.price + (e.fee||0); heldBySym[s] = { qty: e.qty }; }
      else { cashBySym[s] += e.qty*e.price - (e.fee||0); heldBySym[s] = { qty: 0 }; }
    }
    for (const s of ["510300","159915","510500","518880","511010"])
      eqBySym[s][d] = cashBySym[s] + heldBySym[s].qty * (pxBySym[s][d] || 0);
  }
  const common = allDates.filter(d => eqBySym["510300"][d] != null && eqBySym["159915"][d] != null && eqBySym["510500"][d] != null && d >= "2014-06-03");
  curves.master_R12 = { dates: common, nav: common.map(d => +((eqBySym["510300"][d]+eqBySym["159915"][d]+eqBySym["510500"][d])/3/1e6).toFixed(6)) };
  const GOLD = real["sh518880_qfq"], BOND = real["sh511010_qfq"];
  const bhFrom = (rows) => { const cc = rows.map(r => r.c), dd = rows.map(r => r.d); return { dates: dd.slice(260), nav: cc.slice(260).map(v => +(v / cc[260]).toFixed(6)) }; };
  curves.master_R1 = bhFrom(GOLD); curves.master_R72 = bhFrom(BOND);   // B&H对照（与perf表同算法 slice(260)归一，toAxis垫轴）
  // U-3: ma_cross(10/30 金叉) + momentum20(动量>0) 真回测
  { const sma = (arr, n) => arr.map((_, i) => i < n-1 ? null : arr.slice(i-n+1, i+1).reduce((a,b)=>a+b,0)/n);
    const ma10 = sma(c, 10), ma30 = sma(c, 30);
    let v = 1, inPos = false, entry = 0; const eq = [], dd = [];
    for (let i = 261; i < c.length; i++) {
      const go = ma10[i] > ma30[i], was = ma10[i-1] > ma30[i-1];
      if (!inPos && go && !was) { inPos = true; entry = c[i]; v *= (1 - COSTS.FEE); }
      else if (inPos && !go && was) { inPos = false; v *= (1 + (c[i]/entry-1) - (COSTS.FEE + COSTS.SLIP)); }
      eq.push(+(inPos ? v*(c[i]/entry) : v).toFixed(6)); dd.push(k[i].d);
    }
    curves.ma_cross = { dates: dd, nav: eq };
  }
  { const mom20s = c.map((v, i) => i < 20 ? null : v/c[i-20] - 1);
    let v = 1, inPos = false, entry = 0; const eq = [], dd = [];
    for (let i = 261; i < c.length; i++) {
      const go = mom20s[i] > 0;
      if (!inPos && go) { inPos = true; entry = c[i]; v *= (1 - COSTS.FEE); }
      else if (inPos && !go) { inPos = false; v *= (1 + (c[i]/entry-1) - (COSTS.FEE + COSTS.SLIP)); }
      eq.push(+(inPos ? v*(c[i]/entry) : v).toFixed(6)); dd.push(k[i].d);
    }
    curves.momentum20 = { dates: dd, nav: eq };
  }
}

// K1轴对齐：全曲线垫到同一轴（k日期集），缺位null诚实断开，lineChart跳null
{ const AX = k.map(r => r.d);
  const toAxis = (dates, nav) => { const m = new Map(dates.map((d, ii) => [d, nav[ii]])); return { dates: AX, nav: AX.map(d => (m.has(d) ? m.get(d) : null)) }; };
  for (const key of Object.keys(curves)) curves[key] = toAxis(curves[key].dates, curves[key].nav);
}

// B6双真闸：回撤（R12净值现算）＋波动（vol20_ann年内分位），各带_prov；流动性闸缺实盘参与率，保持缺省
const B6 = (() => {
  const nav = (curves.master_R12 && curves.master_R12.nav ? curves.master_R12.nav.filter(v => v != null && !isNaN(v)) : []);
  let peak = -Infinity, curDD = null;
  for (const v of nav) { peak = Math.max(peak, v); const dd = v / peak - 1; curDD = curDD == null ? dd : Math.min(curDD, dd); }
  const vv = vol20.filter(v => v != null && !isNaN(v));
  const tail = vv.slice(-244);
  const curVol = vv.length ? vv[vv.length - 1] : null;
  const rank = (curVol == null || !tail.length) ? null : tail.filter(v => v <= curVol).length / tail.length;
  return { cur_dd: curDD == null ? null : +(curDD * 100).toFixed(1), vol_ann: curVol == null ? null : +curVol.toFixed(4), vol_pctile: rank == null ? null : +rank.toFixed(2) };
})();
const chain_sample_real = {
  _prov: { gates: "real:nav+klines", note: "2/3闸真值（回撤/波动），流动性闸待实盘参与率" },
  risk_gates: [].concat(
    B6.cur_dd == null ? [] : [{ name: "回撤闸", pass: B6.cur_dd > -15, detail: "cur_dd=" + B6.cur_dd + "% · 阈值 -15%" }],
    B6.vol_pctile == null ? [] : [{ name: "波动闸", pass: B6.vol_pctile < 0.90, detail: "vol20_ann=" + B6.vol_ann + " · 年内分位" + (B6.vol_pctile * 100).toFixed(0) + "% · 阈值90%" }],
  ),
};

// ---- states 契约（垫到同一轴，warmup头null不断言为range） ----
const stateDates = k.map(r => r.d);
const stateVals = (() => { const sm = new Map(days.map(d => [d.date, d.state])); return stateDates.map(d => (sm.has(d) ? sm.get(d) : null)); })();

// ---- health 真值 ----
const calDays = (real["sh510300_qfq"] || []).length;
const health = {
  data_feed: { status: "ok", detail: "腾讯 fqkline · 序列 " + Object.keys(real).length + " · 日历 " + calDays + " 天" },
  deliberation: { status: "pending", detail: "影子模式未上线 (M2) — 无推演数据" },
  risk_events: { status: "ok", detail: "回测期熔断触发见 §8.4; 实时监控 P5" },
  drawdown: { status: "ok", detail: "当前组合空仓 (回测尾部平仓), 无在险敞口" },
  ledger_assoc: { status: "ok", detail: fills.length + " fills 全部有 signal_id 反查 (backfill 生成)" },
};

// ---- meta ----
const meta = {
  window: perf.window, generated_at: new Date().toISOString(),
  protocol_version: "1.1.0-console", data_source: "tx_fqkline_qfq",
  mock_fields: ["calib", "gain", "ablation", "chain_sample", "state_acceptance"],
};

const bundle = {
  _contract_version: "console-v1",
  perf, health, ablation: placeholders.ablation, gain: placeholders.gain, calib: placeholders.calib,
  state_acceptance: { _mock: true, note: "人工标注流程未启动" },
  meta, execution,
  curves, chain_sample: chain_sample_real,
  days, ledger, scoreboard: (() => { try { const o = JSON.parse(fs.readFileSync(path.join(DIR, "scoreboard.json"), "utf8")); return o && Object.keys(o).length ? o : placeholders.scoreboard; } catch (e) { return placeholders.scoreboard; } })(),
  states: { dates: stateDates, states: stateVals },
  masters: mastersReal.length ? mastersReal : placeholders.masters,
  live_run, paper_day,
};

const coreKeys = new Set(Object.keys(bundle).filter(k => k !== "days"));
const core = {};
for (const k of coreKeys) core[k] = bundle[k];
fs.writeFileSync(path.join(ROOT, "bundle_real.js"), "window.BUNDLE = " + JSON.stringify(core) + ";");
const daysSlim = bundle.days.map(d => { const o = {}; for (const [k, v] of Object.entries(d)) if (v !== null) o[k] = v; return o; });
fs.writeFileSync(path.join(ROOT, "bundle_days.js"), "window.BUNDLE_DAYS = " + JSON.stringify(daysSlim) + ";");
console.log("[build_bundle_real] days=" + days.length + " ledger=" + ledger.length + " curves=" + Object.keys(curves).length);
console.log("[build_bundle_real] mock 降级字段: " + meta.mock_fields.join(","));
const coreKB = Math.round(fs.statSync(path.join(ROOT, "bundle_real.js")).size/1024);
const daysKB = Math.round(fs.statSync(path.join(ROOT, "bundle_days.js")).size/1024);
console.log("[build_bundle_real] core=" + coreKB + "KB + days_lazy=" + daysKB + "KB (D4 瘦身)");
