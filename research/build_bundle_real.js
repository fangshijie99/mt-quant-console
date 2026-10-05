// M1-W5.2-5.4 + W6: 组装真 BUNDLE (bundle_real.js) — 契约兼容 + 诚实空态
// 真数据源: real.json (行情) + perf.json (真绩效) + execution.json (真执行台) + fills_backfill.jsonl (真台账)
// mock 降级数据: calib/gain/ablation/scoreboard/masters (水印字段 _mock: true；chain_sample 为真值 risk_gates，不在此列）
// 用法: node research/build_bundle_real.js → bundle_real.js
const fs = require("fs"), path = require("path");
if (require.main === module) { // N3仓内替代(2026-09-27): 上游guard跳过日下游不重建(任务切换被拒0x80070005，目标等价)
  try { const _ur = JSON.parse(fs.readFileSync(path.join(__dirname, "update_report.json"), "utf8")); const _bj = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); if (_ur.skipped && _ur.date === _bj) { console.log("[guard-skip] 上游今日跳过，下游不重建"); process.exit(0); } } catch (e) {} }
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
// PAPER-LEDGER进包 (2026-10-06, 纸面自动状态条数据源): output/paper_ledger.jsonl 三纸面fills, 只读展示, 缺文件则空数组诚实降级。
const paperLedger = (() => { try { return fs.readFileSync(path.join(ROOT, "output", "paper_ledger.jsonl"), "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l)); } catch (e) { console.log("[build] paper_ledger缺失 → 纸面自动状态条空态"); return []; } })();
const ledger = fills.map(e => ({
  order_id: e.signal_id + "-" + (e.side === "buy" ? "B" : "S"),
  decision_id: "D-" + e.ts.slice(0, 10).replace(/-/g, "") + "-" + e.strategy,
  date: e.ts.slice(0, 10), symbol: e.symbol, side: e.side === "buy" ? "BUY" : "SELL",
  qty: e.qty, limit_price: null, fill_price: e.price, fee: e.fee,
  status: "filled", reject_reason: null, strategy: e.strategy, signal_id: e.signal_id,
  provenance: { idx_price: "real:tencent", decision: "proxy:derived" },
}));

// ---- scoreboard/masters/calib/gain/ablation: 影子模式未上线 → mock 降级 + 水印 ----
const W = s => Object.assign({ _mock: true, _note: "示意数据 · 面板生产者未实现（与议会是否上线无关；议会已上线）" }, s);
// C7 修复（2026-09-23）：删除 `const mockSrc = fs.readFileSync(path.join(DIR,"..","data.js"))` ——
// 死读：该变量全文件再无引用，却让每次构建白读一份封存 mock，并给人「bundle 里掺了 mock 源」的错觉。
// 三面板在 bundle_real 中输出占位结构（不执行 mock PRNG）：
const placeholders = {
  // ⚠ 归因纠正（2026-09-24）：原写「待议会上线 (M2)」是错误归因 —— 议会早已上线（11 大师、
  //   votes 全历史）。这三块缺的是【面板生产者本身未实现】，与议会是否上线无关。
  calib: { _mock: true, buckets: [], note: "校准面板生产者未实现（非议会问题）" },
  gain: { _mock: true, curve: [], note: "轮数网格生产者未实现（非议会问题）" },
  ablation: { _mock: true, rows: [], note: "消融面板生产者未实现（非议会问题）" },
  scoreboard: [], masters: [],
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

// ---- STEP8 共用前置：一次 require + 一次全样本回放 ----
// （此前 require("./council_vote.js") 出现 3 次、dayViews 被调 3 次：4000 + 90 + 90）
let CV = null, dvAll = null, dv90 = null;
const mastersById = {};
mastersReal.forEach(m => { mastersById[m.id] = m.name; });
try {
  CV = require("./council_vote.js");
  dvAll = CV.dayViews(4000);                 // 全样本（Map，插入序）
  dv90 = new Map([...dvAll].slice(-90));     // 明细层：近 90 日
} catch (e) { console.log("[build] council 不可用 → views/chain 保持空态: " + String(e.message).slice(0, 60)); }

// ---- STEP8b：近 90 日 views 进包（个体四键 + 派生 weight/p_up/avg_conf/nonzero_views_top8）----
if (dv90) days.forEach(d => {
    const vs = dv90.get(d.date);
    if (!vs) return;
    d.views = vs.map(v => {
      const dir = v.stance === "long" ? 1 : v.stance === "short" ? -1 : 0;
      return { guru_id: v.guru_id, guru: mastersById[v.guru_id] || v.guru_id, stance: v.stance, conf: v.conf, reason: v.rule,
               weight: +(dir * v.conf).toFixed(3),                 // 定义式：立场方向 × 置信度（README 术语表已有该定义）
               p_up: +(0.5 + dir * v.conf * 0.5).toFixed(3) };      // 明示映射 0.5±conf/2；大师不自报概率，非自报值
    });
    // 可诚实产出的派生字段（纯计算，不编造）：
    //   avg_conf = 当日 views 置信均值（原 states 里恒 null → 从不落地）
    //   nonzero_views_top8 = 非 flat 表态按 conf 排序前 8（无 weight 字段，故按 conf 排，不冒称 |weight|）
    d.avg_conf = +(vs.reduce((s, v) => s + v.conf, 0) / vs.length).toFixed(3);
    const nz = vs.filter(v => v.stance !== "flat").sort((a, b) => b.conf - a.conf).slice(0, 8);
    // 与 views[] 逐字同构（含 weight/p_up）—— 此前只给 4 键，导致前端 (+v.p_up).toFixed(2) 渲染出 NaN
    if (nz.length) d.nonzero_views_top8 = nz.map(v => {
      const dir = v.stance === "long" ? 1 : v.stance === "short" ? -1 : 0;
      return { guru_id: v.guru_id, guru: mastersById[v.guru_id] || v.guru_id, stance: v.stance, conf: v.conf, rule: v.rule,
               weight: +(dir * v.conf).toFixed(3), p_up: +(0.5 + dir * v.conf * 0.5).toFixed(3) };
    });
});

// ---- STEP8c：聚合字段覆盖【全样本】（明细 views 限 90 天，聚合标量覆盖全样本）----
// 若不这样拆，consensus / minority_report / consensus_track 只能在「议会近乎全程弃权」的
// 近 90 天里找 → 永远为空。全样本实有 825 天可产共识、645 天可产少数派（代价 +约 90KB）。
// consensus_shadow 一律 true —— 合力函数从未交易，全部是影子读数，非交易依据。
if (CV && dvAll) {
  const byDate = new Map(days.map(d => [d.date, d]));
  for (const [date, vs] of dvAll) {
    const d = byDate.get(date);
    if (!d) continue;
    const t = CV.dayConsensus(vs);
    if (t.consensus != null) {
      d.consensus = t.consensus;
      d.consensus_shadow = true;
      const track = []; let sw = 0, sa = 0;
      for (const v of vs) {
        const dir = v.stance === "long" ? 1 : v.stance === "short" ? -1 : 0;
        if (!dir) continue;
        sw += v.conf; sa += dir * v.conf; track.push(+(sa / sw).toFixed(3));
      }
      if (track.length) d.consensus_track = track;
    }
    if (t.minority) d.minority_report = { guru_id: t.minority.guru_id, guru: mastersById[t.minority.guru_id] || t.minority.guru_id, stance: t.minority.stance, conf: t.minority.conf, reason: t.minority.reason };
  }
}

// ---- STEP8d：逐日可诚实派生字段（真实来源，非编造）----
//   position_w  ← 压舱石影子回放逐日持仓权重（yacangshi_backtest.series，真实策略仓位）
//   risk_halt   ← exec_policy kill_switch（跌停口径单日>21R 或连续 20 日>12R）
//   N15注记（2026-09-24，实测）：阈值按组合级跌停口径标定；单标的序列 3074 天 gapR 峰值 7.61R、
//   零超12R天 → 若喂单标的，risk_halt 恒 false（结构性哑火）。
//   N15b修正（2026-10-02）：risk_halt 改喂J组合 shared-1M 序列（pf.js eq.gapR，同 R 单位，阈值不动），
//   灯在组合侧真实可点亮；position_w 仍用压舱石单标的（持仓权重本就是单标的口径）。
//   P-4备注（2026-10-06）：此处pf调用保持corrGate缺省（实际历史口径）；熔断/纸面看的才是corrGate生产口径，两灯各看各的账，不混读。
//   decision_id / session_id / rounds / rounds_used / roster / consensus_track / chain
//   ⚠ chain.phases 一律不给 dur —— 规则投票没有「相位耗时」，不编。
try {
  const YB = require("./yacangshi_backtest.js");
  const ser = YB.series || [];
  const byDate = new Map(ser.map(s => [s.d, s]));
  const PJ = require("./pf.js").pf(["510300", "159915", "518880"],
    { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40, zisuan: false, fee: COSTS.FEE, slip: COSTS.SLIP, cashRate: 0.01, start: "2014-06-03" });
  const haltByDate = new Map(); const win = [];
  for (const e of (PJ.eq || [])) {
    const g = +e.gapR || 0;
    win.push(g > 12); if (win.length > 20) win.shift();
    haltByDate.set(e.d, (g > 21) || (win.length === 20 && win.every(Boolean)));
  }
  days.forEach(d => {
    const s = byDate.get(d.date);
    if (s) d.position_w = s.w;
    if (haltByDate.has(d.date)) d.risk_halt = haltByDate.get(d.date) === true;
  });
} catch (e) { console.log("[build] 压舱石回放/J组合不可用 → position_w/risk_halt 保持空态: " + String(e.message).slice(0, 60)); }

// G-LATCH前置（2026-10-02）：右轨组合净值序列（fills重放，三标的隔离户等权）需先于 STEP8e 存在，
// 逐日闸与 chain_sample 共用同一 R12 序列（此前逐日闸误用 510300 价格 ATH 回撤，口径断裂：工作区FAIL vs 风险视图PASS）。
const R12SER = (() => {
  const cashBySym = {}, heldBySym = {}, eqBySym = {}, pxBySym = {};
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
  const nav = common.map(d => +((eqBySym["510300"][d]+eqBySym["159915"][d]+eqBySym["510500"][d])/3/1e6).toFixed(6));
  const worst = []; { let pk = -Infinity, w = null; for (const v of nav) { if (v > pk) pk = v; const dd = v / pk - 1; w = w == null ? dd : Math.min(w, dd); worst.push(w); } }
  // PARK-PARITY overlay (2026-10-05, 转正包: 显示曲线与引擎停车parity) —— overlay法, 原replay/common/nav/worst四行一字未动。
  // 语义对齐 pf.js parkBond(sym511010, partRate0.05, volWin20): 闲置=三隔离户现金之和(510300+159915+510500);
  // 全市场单帽 cap=近20日债均量×0.05×昨收(三户合帽一次, 不各算各的, 否则3倍超载); 债收益 cNow/cPrev 均为当日收盘已知(无前视);
  // bonus=park×(bRet−CASH/244)累加/3e6进parkedNav; worst latch重算在新nav上(R12SER.worst即停车后, 逐日闸与chain_sample/B6自动变准)。
  const parkedNav = (() => {
    const bRows = real["sh511010_qfq"] || [];
    const bC = bRows.map(r => r.c), bV = bRows.map(r => r.v);
    const bPos = new Map(bRows.map((r, i) => [r.d, i]));
    const c2 = { "510300": 1e6, "159915": 1e6, "510500": 1e6 };
    const commonSet = new Set(common);
    const navByDate = new Map(common.map((d, i) => [d, nav[i]]));
    const out = []; let cum = 0;
    for (const d of allDates) {
      for (const e of (fillByDate[d] || [])) {
        const s = e.symbol.replace(".SH","").replace(".SZ","");
        if (s !== "510300" && s !== "159915" && s !== "510500") continue;
        if (e.side === "buy") c2[s] -= e.qty * e.price + (e.fee || 0);
        else c2[s] += e.qty * e.price - (e.fee || 0);
      }
      if (!commonSet.has(d)) continue;
      const idle = c2["510300"] + c2["159915"] + c2["510500"];
      let bRet = 0, cap = 0;
      const bi = bPos.get(d);
      if (bi != null && bi >= 1) {
        const cPrev = bC[bi - 1], cNow = bC[bi];
        if (cPrev && cNow) bRet = cNow / cPrev - 1;
        let vsum = 0, vcnt = 0;
        for (let kk2 = bi - 20; kk2 < bi; kk2++) if (kk2 >= 0 && bV[kk2] != null) { vsum += bV[kk2]; vcnt++; }
        const adv = vcnt ? vsum / vcnt : 0;
        cap = adv * 0.05 * cPrev;
        if (!(cap >= 0)) cap = 0;
      }
      const park = Math.min(idle, cap);
      cum += park * (bRet - COSTS.CASH / COSTS.YEAR);
      out.push(+((navByDate.get(d)) + cum / 3e6).toFixed(6));
    }
    return out;
  })();
  const parkedWorst = []; { let pk2 = -Infinity, w2 = null; for (const v of parkedNav) { if (v > pk2) pk2 = v; const dd = v / pk2 - 1; w2 = w2 == null ? dd : Math.min(w2, dd); parkedWorst.push(w2); } }
  return { dates: common, nav: parkedNav, worst: parkedWorst };
})();
const r12idx = new Map(R12SER.dates.map((dd2, ii) => [dd2, ii]));
// ---- STEP8e：chain / ID（仅对有 views 的日 = 近 90 日）----
if (dv90) {
  days.forEach((d, di) => {
    const vs = dv90.get(d.date);
    if (!vs) return;
    const id = "D-" + d.date.replace(/-/g, "") + "-council";
    d.decision_id = id;
    d.session_id = "S-" + d.date.replace(/-/g, "");
    d.rounds = 1; d.rounds_used = 1;               // 真相：规则投票是单轮
    d.roster = vs.map(v => v.guru_id);
    // 注：consensus / consensus_track / minority_report 已由 STEP8c 覆盖全样本，此处不再重复计算
    // 注：speeches 必须带 weight/p_up ——「质疑」相位按 |weight| 画发言条、「发言」相位显示 p↑，
    //     缺字段会渲染成 NaN（真浏览器实测 2026-09-23：链路的 14 位发言曾显示「p↑ NaN」）。
    //     派生式与 STEP8b 的 views 完全一致（0.5±dir·conf/2、dir·conf）。
    const speeches = vs.map(v => {
      const dir = v.stance === "long" ? 1 : v.stance === "short" ? -1 : 0;
      return { guru_id: v.guru_id, guru: mastersById[v.guru_id] || v.guru_id, stance: v.stance, conf: v.conf, reason: v.rule,
               weight: +(dir * v.conf).toFixed(3), p_up: +(0.5 + dir * v.conf * 0.5).toFixed(3) };
    });
    const nz = speeches.filter(s => s.stance !== "flat");
    const nL = nz.filter(s => s.stance === "long").length, nS = nz.length - nL;
    // 逐日风控闸（与 chain_sample 同口径：R12净值latch回撤 / 波动闸；latch口径=截至当日历史最深）
    const ki = 220 + di;
    const r12i = r12idx.get(d.date);
    const dd = r12i == null ? null : R12SER.worst[r12i];
    const v20 = vol20[ki];
    let vpct = null;
    if (v20 != null) { const w0 = Math.max(0, ki - 243); const arr = vol20.slice(w0, ki + 1).filter(x => x != null); vpct = arr.length ? arr.filter(x => x <= v20).length / arr.length : null; }
    const risk_gates = [
      { name: "回撤闸", pass: dd == null ? false : dd > -0.15, detail: "cur_dd=" + (dd == null ? "—" : (dd * 100).toFixed(0) + "%") + " · 阈值 -15%" },
      { name: "波动闸", pass: vpct == null ? false : vpct < 0.90, detail: "vol20_ann=" + (v20 == null ? "—" : v20.toFixed(4)) + " · 年内分位" + (vpct == null ? "—" : (vpct * 100).toFixed(0) + "%") + " · 阈值90%" },
    ];
    const flags = [];
    if (v20 != null && v20 > 0.35) flags.push("高波动（vol20_ann=" + v20.toFixed(3) + " > 0.35）");
    if (dd != null && dd < -0.20) flags.push("深度回撤（" + (dd * 100).toFixed(0) + "% < -20%）");
    if (mom20[ki] != null && mom20[ki] < -0.10) flags.push("下行动量（mom20=" + (mom20[ki] * 100).toFixed(1) + "%）");
    const chain = {
      decision_id: id, session_id: d.session_id,
      date: d.date, state: d.state, rounds: 1, rounds_used: 1,
      phases: [                                   // dur 一律不给（无真实耗时）
        { kind: "open",      title: "议题与数据快照（" + d.date + " · " + (d.state || "range") + "）" },
        { kind: "speech",    title: speeches.length + " 张卡逐条表态（单轮）" },
        { kind: "challenge", title: "立场冲突：" + nL + " 多 vs " + nS + " 空" },
        { kind: "redteam",   title: "红队压检（尾部风险）" },
        { kind: "vote",      title: "加权汇总" },
        { kind: "risk",      title: "风控闸" },
        { kind: "record",    title: "归档" },
      ],
      speeches, redteam_flags: flags, risk_gates,
    };
    // 内嵌当日摘要：UI 的 `cs = d.chain` 会从这里读 date/state/consensus/… （只带非空值）
    if (d.consensus != null) { chain.consensus = d.consensus; if (d.consensus_shadow) chain.consensus_shadow = true; }
    if (d.avg_conf != null) chain.avg_conf = d.avg_conf;
    if (d.position_w != null) chain.position_w = d.position_w;
    if (d.risk_halt != null) chain.risk_halt = d.risk_halt;
    if (d.minority_report) chain.minority_report = d.minority_report;
    d.chain = chain;
  });
}

// ---- live_run: 真实运行时刻 (来自 update_report.json) ----
let live_run = { run_at: null, note: "update.js 尚未运行" };
// R9-A1 (2026-09-27): 新鲜度实算(日历日差 = 构建日 - 最末bar日), 不再字面量0
const _tails = Object.values(real).map(a => a[a.length - 1].d).sort();
const _lastBar = _tails[_tails.length - 1];
const _todayD = new Date().toISOString().slice(0, 10);
const freshDays = Math.max(0, Math.round((Date.parse(_todayD) - Date.parse(_lastBar)) / 86400000));
try {
  const ur = JSON.parse(fs.readFileSync(path.join(DIR, "update_report.json"), "utf8"));
  live_run = { run_at: ur.run_at, index_symbol: "000300.SH",
               index_close: +(real["sh000300_raw"] || real["sh510300_raw"]).slice(-1)[0].c.toFixed(2),
               data_freshness_days: freshDays };
} catch (e) { live_run = { run_at: null, note: "update_report 缺失" }; }

// ---- paper_day: 压舱石信号卡 (真实闸门计算) ----
const last = c[c.length - 1], maLast = ma200[ma200.length - 1];
const gate = { close: +last.toFixed(3), ma200: +maLast.toFixed(3),
               above: last > maLast, slope_up: ma200[ma200.length-1] > ma200[ma200.length-21],
               mom20: +mom20[mom20.length-1].toFixed(4) };
const inPool = gate.above && gate.slope_up;  // T3：mom20移出触发（154突破日100%恒真，死规则），诊断字段保留

// 3 个声明字段的真实来源（与 ② 同思路：能派生的派生，不编）
let yc = null;
try { yc = require("./yacangshi_signal.js").computeSignal(k, { position: null }).card; } catch (e) { yc = null; console.log("[build] yacangshi_signal 不可用 → paper_day.orders 退化为空: " + String(e.message).slice(0, 60)); }
const NAV_PAPER = 1_000_000;
const ycInPool = yc ? yc.in_pool : inPool;
const ycW = yc ? (yc.position.target_w || 0) : (inPool ? 0.30 : 0);
// orders：压舱石只在周五动作且需在池 → 有真实待执行单才产，否则空数组（不编单）
const paperOrders = [];
// B7 回纸面压单(2026-09-24): execution.paper_mode.active 时压住 BUY 单(宪法连亏阈), 空数组+日志, 不编单.
const paperMode = !!(execution.paper_mode && execution.paper_mode.active);
if (paperMode) console.log("[build] 回纸面中(连亏" + execution.paper_mode.streak + "≥5) → paperOrders 压单");
if (yc && ycInPool && yc.action === "BUY_NEXT_MONDAY_OPEN" && !paperMode) {
  const px = +yc.gate.close, dist = Math.max(2 * (yc.gate.atr14 || 0), COSTS.DIST_FLOOR * px); // 注(2026-09-28 用户圈加注维持): 屏侧paperOrders建议手数保留地板(显示口径); 执行台已去地板, 见B1
  const qty = Math.floor((NAV_PAPER * ycW / Math.max(px, 1e-9)) / 100) * 100;
  paperOrders.push({ side: "buy", symbol: "510300.SH", qty, limit_price: +px.toFixed(3),
                     note: "压舱石周五触发 → 下周一开盘；止损 " + (+(px - dist).toFixed(3)),
                     exec_date: "下一交易日开盘" });
}
// freshness：各数据源的真实标注（不编来源；估值/基本面从未入模 → 如实标 proxy:price）
const paperFreshness = [
  { key: "price",        source: "real:tencent_qfq", age_days: freshDays },
  { key: "index",        source: "real:tencent_qfq", age_days: freshDays },
  { key: "valuation",    source: "proxy:price",      age_days: freshDays },
  { key: "fundamentals", source: "proxy:price",      age_days: freshDays },
];
// regime_whitelist：允许动作的 regime —— 由池条件（close>MA200 且斜率向上）决定，即 bull
const regimeWhitelist = ["bull"];
const paper_day = {
  date: k[k.length - 1].d, strategy: "yacangshi_v1",
  gate, in_pool: inPool,
  action: inPool ? "BUY_NEXT_OPEN" : "HOLD_CASH",  // 注: 与signal卡BUY_NEXT_MONDAY_OPEN同义(周五触发→下周一执行), 此处命名未统一, 勿当两种动作
  position: { target_w: yc ? +(yc.position.target_w || 0) : (inPool ? 0.30 : 0.0), note: inPool ? "30% 卫星上限 × 波动率缩放" : "观望期 (压舱石条款)" },
  orders: paperOrders, freshness: paperFreshness, regime_whitelist: regimeWhitelist,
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
// 右轨组合 (from fills: per-symbol equity 等权) —— 序列复用上游 R12SER（与逐日闸同一源，防口径再断裂）
curves.master_R12 = { dates: R12SER.dates, nav: R12SER.nav };
{ const GOLD = real["sh518880_qfq"], BOND = real["sh511010_qfq"];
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

// B6双真闸：回撤（R12净值现算，停车parity已做：parkedNav与引擎parkBond同口径）＋波动（vol20_ann年内分位），各带_prov；流动性闸缺实盘参与率，保持缺省
const B6 = (() => {
  const nav = (curves.master_R12 && curves.master_R12.nav ? curves.master_R12.nav.filter(v => v != null && !isNaN(v)) : []);
  // B6历史最大回撤(非当前回撤): running min只朝深处走, 恢复不清零 —— 闸语义为latch, 命名已正, 勿读成"今日回撤"
  let peak = -Infinity, ddWorst = null;
  for (const v of nav) { peak = Math.max(peak, v); const dd = v / peak - 1; ddWorst = ddWorst == null ? dd : Math.min(ddWorst, dd); }
  const vv = vol20.filter(v => v != null && !isNaN(v));
  const tail = vv.slice(-244);
  const curVol = vv.length ? vv[vv.length - 1] : null;
  const rank = (curVol == null || !tail.length) ? null : tail.filter(v => v <= curVol).length / tail.length;
  return { cur_dd: ddWorst == null ? null : +(ddWorst * 100).toFixed(1), vol_ann: curVol == null ? null : +curVol.toFixed(4), vol_pctile: rank == null ? null : +rank.toFixed(2) };
})();
const chain_sample_real = {
  _prov: { gates: "real:nav+klines", note: "2/3闸真值（回撤/波动），流动性闸待实盘参与率；chain_sample之名沿自旧议会采样，现为risk_gates真值" },
  risk_gates: [].concat(
    B6.cur_dd == null ? [] : [{ name: "回撤闸", pass: B6.cur_dd > -15, detail: "dd_worst(历史最大, latch)=" + B6.cur_dd + "% · 阈值 -15% · 非今日回撤" }],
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
  deliberation: (() => {
    const ch = days.filter(d => d.chain).length;
    const cs = days.filter(d => d.consensus != null).length;
    return {
      status: ch ? "warn" : "pending",
      detail: ch
        ? "链 " + ch + " 天（明细层，近 90 日）· 聚合层 consensus 覆盖 " + cs + " 天；但为单轮规则投票、非多轮审议，phases 无 dur"
        : "无推演数据",
    };
  })(),
  risk_events: { status: "ok", detail: "回测期熔断触发见 §8.4; 实时监控 P5" },
  drawdown: { status: "ok", detail: "当前组合空仓 (回测尾部平仓), 无在险敞口" },
  ledger_assoc: { status: "ok", detail: fills.length + " fills 全部有 signal_id 反查 (backfill 生成)" },
};

// ---- alerts：人工推送通道产物（output/alerts.jsonl，由 daily_report.js 落盘）----
const alerts = (() => {
  try {
    return fs.readFileSync(path.join(DIR, "..", "output", "alerts.jsonl"), "utf8")
      .split("\n").filter(l => l.trim()).map(l => JSON.parse(l)).slice(-20);
  } catch (e) { return []; }
})();

// ---- meta ----
// 自报字段清单：前端契约门据此校验「声明 vs 实产」，防止字段再次静默塌陷
// （这正是 days 曾从 14 字段塌到 5 字段、而契约门与测试都没拦住的根因）
const daysFieldCoverage = (() => {
  const keys = new Set();
  days.forEach(d => Object.keys(d).forEach(k => keys.add(k)));
  const out = {};
  [...keys].sort().forEach(k => { out[k] = days.filter(d => d[k] !== undefined).length; });
  return out;
})();
const meta = {
  window: perf.window, generated_at: new Date().toISOString(),
  protocol_version: "1.1.0-console", data_source: "tx_fqkline_qfq",
  mock_fields: ["calib", "gain", "ablation", "state_acceptance"],
  days_total: days.length,
  days_fields: daysFieldCoverage,                 // { 字段名: 覆盖天数 }
  paper_day_fields: Object.keys(paper_day).sort(),
};

const bundle = {
  _contract_version: "console-v1",
  perf, health, ablation: placeholders.ablation, gain: placeholders.gain, calib: placeholders.calib,
  state_acceptance: { _mock: true, note: "人工标注流程未启动" },
  meta, execution, alerts,
  curves, chain_sample: chain_sample_real,
  s1: (() => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, "output", "s1.json"), "utf8")); } catch (e) { return { _note: "s1.json缺失（链未跑s1步）" }; } })(), // S1入表(2026-09-27): 试验数与DSR进屏幕包，不动report.js §8源
  days, ledger, paper_ledger: paperLedger, scoreboard: (() => { try { const o = JSON.parse(fs.readFileSync(path.join(DIR, "scoreboard.json"), "utf8")); return o && Object.keys(o).length ? o : placeholders.scoreboard; } catch (e) { return placeholders.scoreboard; } })(),
  states: { dates: stateDates, states: stateVals },
  masters: mastersReal.length ? mastersReal : placeholders.masters,
  live_run, paper_day,
};

// 自报顶层键清单（供前端契约门校验「bundle 有没有掉键」；`meta` 与 bundle.meta 同引用）
bundle.meta.bundle_keys = Object.keys(bundle).sort();

const coreKeys = new Set(Object.keys(bundle).filter(k => k !== "days"));
const core = {};
for (const k of coreKeys) core[k] = bundle[k];
// T5教训(2026-09-27): 落盘前断言无连续?乱码，有则fail-loud不写盘
const coreStr = "window.BUNDLE = " + JSON.stringify(core) + ";";
if (/\?{3,}/.test(coreStr)) throw new Error("bundle含连续?乱码，拒绝落盘");
fs.writeFileSync(path.join(ROOT, "bundle_real.js"), coreStr);
const daysSlim = bundle.days.map(d => { const o = {}; for (const [k, v] of Object.entries(d)) if (v !== null) o[k] = v; return o; });
const daysStr = "window.BUNDLE_DAYS = " + JSON.stringify(daysSlim) + ";";
if (/\?{3,}/.test(daysStr)) throw new Error("bundle_days含连续?乱码，拒绝落盘");
fs.writeFileSync(path.join(ROOT, "bundle_days.js"), daysStr);
// V-STAMP(2026-10-02): 杀 document.write + Date.now 缓存杀手 —— bundle 版本戳按北京日期日切，
// 同日内二次加载走缓存，跨日重建自动刷新。index.html 两处 ?v=YYYY-MM-DD 由本构建重写。
try {
  const _bj = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const _ix = path.join(ROOT, "index.html");
  const _ht = fs.readFileSync(_ix, "utf8")
    .replace(/bundle_real\.js\?v=\d{4}-\d{2}-\d{2}/, "bundle_real.js?v=" + _bj)
    .replace(/bundle_days\.js\?v=\d{4}-\d{2}-\d{2}/, "bundle_days.js?v=" + _bj);
  fs.writeFileSync(_ix, _ht);
} catch (e) { console.log("[build_bundle_real] index.html 版本戳未更新: " + String(e.message).slice(0, 60)); }
console.log("[build_bundle_real] days=" + days.length + " ledger=" + ledger.length + " curves=" + Object.keys(curves).length);
console.log("[build_bundle_real] mock 降级字段: " + meta.mock_fields.join(","));
const coreKB = Math.round(fs.statSync(path.join(ROOT, "bundle_real.js")).size/1024);
const daysKB = Math.round(fs.statSync(path.join(ROOT, "bundle_days.js")).size/1024);
console.log("[build_bundle_real] core=" + coreKB + "KB + days_lazy=" + daysKB + "KB (D4 瘦身)");
