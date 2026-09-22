/* ==========================================================================
   MT-QUANT Console · Mock bundle
   Deterministic fake data with the SAME keys the real web/bundle.js exposes
   (perf / health / ablation / state_acceptance / meta / curves /
    chain_sample / days / ledger / scoreboard / states / live_run / paper_day).
   Swap this file for the project's bundle.js and the app runs unchanged.
   ========================================================================== */
(function () {
  // --- seeded PRNG (mulberry32) — same shape every reload ---
  function rng(seed) {
    let t = seed >>> 0;
    return function () {
      t = (t + 0x6D2B79F5) >>> 0;
      let x = Math.imul(t ^ (t >>> 15), 1 | t);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  const N = 504; // ~2 trading years
  const start = new Date(2024, 9, 1);
  const dates = [];
  for (let i = 0, d = new Date(start); dates.length < N; d.setDate(d.getDate() + 1)) {
    const w = d.getDay();
    if (w !== 0 && w !== 6) dates.push(d.toISOString().slice(0, 10));
  }

  function walk(seed, drift, vol, start_price) {
    const r = rng(seed);
    const out = [start_price];
    for (let i = 1; i < N; i++) {
      const z = (r() + r() + r() + r() - 2) * 1.15;
      const step = drift + vol * z;
      out.push(Math.max(0.05, out[i - 1] * (1 + step)));
    }
    return out;
  }
  function norm(a) { const s = a[0]; return a.map(x => +(x / s).toFixed(4)); }

  // Underlyings
  const idx_close  = walk(11, 0.00035, 0.011, 3820);
  const etf_close  = walk(23, 0.00036, 0.0115, 3.85);
  const nav_bh     = norm(idx_close);
  const nav_ma     = norm(walk(41, 0.00042, 0.0105, 1));
  const nav_mom    = norm(walk(53, 0.00055, 0.0135, 1));
  const nav_voltgt = norm(walk(67, 0.00058, 0.0090, 1));
  const nav_r1     = norm(walk(79, 0.00062, 0.0088, 1));
  const nav_r12    = norm(walk(83, 0.00072, 0.0082, 1));
  const nav_r72    = norm(walk(97, 0.00074, 0.0094, 1));

  // Regime (four-state)
  const states = [];
  const sr = rng(7);
  let cur = "range", streak = 0;
  for (let i = 0; i < N; i++) {
    streak++;
    if (streak > 12 + Math.floor(sr() * 22)) {
      const pool = ["bull", "bear", "range", "crisis"];
      const w = [0.34, 0.22, 0.36, 0.08];
      let x = sr(), acc = 0, pick = "range";
      for (let k = 0; k < 4; k++) { acc += w[k]; if (x <= acc) { pick = pool[k]; break; } }
      cur = pick; streak = 0;
    }
    states.push(cur);
  }

  // Masters + scoreboard
  const masters = [
    ["ouneil",        "欧奈尔 · CANSLIM"],
    ["levermore",     "利弗莫尔 · 关键点"],
    ["minervini",     "米勒维尼 · SEPA"],
    ["darvas",        "达瓦斯 · 箱体"],
    ["soros",         "索罗斯 · 反身性"],
    ["graham",        "格雷厄姆 · 安全边际"],
    ["marks",         "马克斯 · 周期"],
    ["ogle",          "博格 · 指数成本"],
    ["druckenmiller", "德鲁肯米勒 · 宏观"],
    ["dalio",         "达利奥 · 全天候"],
    ["taleb",         "塔勒布 · 反脆弱"],
    ["buffett",       "巴菲特 · 长期质量"],
  ].map(([id, name]) => ({ id, name }));

  const gr = rng(101);
  const scoreboard = {};
  masters.forEach(m => {
    scoreboard[m.id] = {
      n: 40 + Math.floor(gr() * 90),
      hit_rate: +(0.46 + gr() * 0.22).toFixed(3),
      avg_conf: +(0.52 + gr() * 0.20).toFixed(3),
    };
  });

  const STANCE_REASON = {
    long:  "价格站上 MA150/200、20 日新高、vol_z 温和放大 → 趋势确认。",
    short: "回撤扩大且宏观读数偏离，安全边际不足，倾向降低暴露。",
    flat:  "读数处于历史中位，缺乏明确催化，维持中性。",
  };

  // Per-day master views — the mock analogue of run_day's `nonzero_views_top8`.
  // Stances lean toward the day's consensus but allow genuine dissent; every
  // downstream view (council edges, chain speeches, minority report) DERIVES
  // from these — nothing is drawn from a decorative random source.
  function mkViews(roster, consensus, seed) {
    const r = rng(seed);
    const views = roster.map(id => {
      const m = masters.find(x => x.id === id);
      const pLong = 0.5 + consensus * 0.34;                 // bias toward consensus sign
      const s = r();
      const stance = s < pLong * 0.62 ? "long" : s > pLong * 0.62 + 0.30 ? "short" : "flat";
      const conf = +(0.52 + r() * 0.38).toFixed(2);
      const p_up = +Math.max(0.05, Math.min(0.95, 0.5 + consensus * 0.3 + (r() - 0.5) * 0.24)).toFixed(2);
      const weight = +(stance === "long" ? conf : stance === "short" ? -conf : 0).toFixed(2);
      return { guru_id: id, guru: m.name, stance, conf, p_up, weight, reason: STANCE_REASON[stance] };
    });
    const top8 = views.filter(v => v.stance !== "flat")
      .sort((a, b) => Math.abs(b.weight) - Math.abs(a.weight)).slice(0, 8);
    return { views, top8 };
  }

  // R1→R12 consensus evolution converging on the day's realized consensus.
  function mkConsensusTrack(consensus, seed) {
    const tr = rng(seed);
    let x = (tr() - 0.5) * 0.3;
    const out = [];
    for (let k = 0; k < 11; k++) { x += (consensus - x) * 0.18 + (tr() - 0.5) * 0.12; out.push(+x.toFixed(3)); }
    out.push(+consensus.toFixed(3));
    return out;
  }

  // Minority report: the highest-confidence voice opposing the consensus sign.
  function mkMinority(views, consensus) {
    const opp = views.filter(v => (consensus > 0 && v.stance === "short") || (consensus < 0 && v.stance === "long"));
    const mr = opp.sort((a, b) => b.conf - a.conf)[0];
    if (!mr) return null;
    return {
      guru_id: mr.guru_id, guru: mr.guru, stance: mr.stance, conf: mr.conf,
      reason: mr.stance === "short"
        ? "尾部风险未定价：低 vol_z 是平静假象；建议保留现金缓冲而非顺势加仓。"
        : "多数人低估了趋势强度：读数已确认，过度对冲将拖累收益。",
      note: "共识连续 3 日反向且累计亏损达阈值时自动置顶（少数派报告）。",
    };
  }

  // Deliberation days (last 90) — each carries the real run_day contract keys:
  // decision_id/session_id/date/state/consensus/rounds_used/risk_halt/roster/
  // nonzero_views_top8/minority_report, plus a full per-day chain for replay.
  const days = [];
  const dr = rng(211);
  for (let k = 0; k < 90; k++) {
    const i = N - 90 + k;
    const c = +(dr() * 2 - 1).toFixed(3);
    const roster = masters.slice(0, 5 + Math.floor(dr() * 6)).map(m => m.id);
    const seed = 3000 + k;
    const { views, top8 } = mkViews(roster, c, seed);
    const day = {
      _seed: seed,
      decision_id: "C-" + dates[i].replace(/-/g, "") + "-R12",
      session_id: "S" + dates[i].replace(/-/g, "") + "R12",
      date: dates[i],
      rounds: 12,
      rounds_used: 12,
      state: states[i],
      consensus: c,
      avg_conf: +(0.55 + dr() * 0.30).toFixed(3),
      position_w: Math.max(0, Math.min(1, 0.5 + c * 0.45)).toFixed(3),
      risk_halt: dr() < 0.04,
      roster,
      views,
      nonzero_views_top8: top8,
      consensus_track: mkConsensusTrack(c, seed + 7),
    };
    day.minority_report = mkMinority(views, c);
    days.push(day);
  }

  // Full R12 chain per day (built from that day's real views).
  const CHAIN_PHASE_TEMPLATE = [
    { kind: "open",      title: "OPEN · 议题与数据快照" },
    { kind: "speech",    title: "SPEECH · R1 · 首轮立场" },
    { kind: "challenge", title: "CHALLENGE · R2 · 相互质疑" },
    { kind: "response",  title: "RESPONSE · R3 · 修订回应" },
    { kind: "speech",    title: "SPEECH · R4 · 二轮收敛" },
    { kind: "challenge", title: "CHALLENGE · R5 · 反方最强论证" },
    { kind: "response",  title: "RESPONSE · R6 · 让步与坚持" },
    { kind: "redteam",   title: "RED_TEAM · R7 · 红队压力测试" },
    { kind: "speech",    title: "SPEECH · R8 · 少数派复权" },
    { kind: "challenge", title: "CHALLENGE · R9 · 数据可信度" },
    { kind: "response",  title: "RESPONSE · R10 · 收敛确认" },
    { kind: "speech",    title: "SPEECH · R11 · 最终仓位倾向" },
    { kind: "vote",      title: "VOTE · R12 · 计票与共识" },
    { kind: "risk",      title: "RISK_OVERRIDE · 三道闸" },
    { kind: "record",    title: "RECORDED · 决策与关联 ID" },
  ];
  function mkChain(day) {
    const phases = CHAIN_PHASE_TEMPLATE.map(p => ({ kind: p.kind, title: p.title }));
    const r = rng(day._seed + 13);
    // Deterministic simulated per-phase latency (seconds) — drives the waterfall bars.
    phases.forEach(p => { p.dur = +(0.8 + r() * 3.4).toFixed(2); });
    const cur_dd = +(-2 - r() * 9).toFixed(1);
    const vol_z = +(0.4 + r() * 2.4).toFixed(2);
    const dd_pass = cur_dd > -15, vol_pass = vol_z < 3.0, liq_pass = !day.risk_halt;
    return {
      date: day.date, state: day.state, rounds: 12, rounds_used: day.rounds_used,
      decision_id: day.decision_id, session_id: day.session_id,
      consensus: day.consensus, avg_conf: day.avg_conf, position_w: day.position_w,
      risk_halt: day.risk_halt,
      speeches: day.views,
      consensus_track: day.consensus_track,
      minority_report: day.minority_report,
      phases,
      redteam_flags: [
        `回撤闸门：cur_dd = ${cur_dd}%，${dd_pass ? "未" : "已"}触发 halt。`,
        "数据可信度：估值字段仍为 price 代理（provenance=proxy:price）。",
        `反身性检查：市场处于 ${day.state}，均值回归概率 ${Math.round((0.5 + r() * 0.2) * 100)}%。`,
      ],
      risk_gates: [
        { name: "回撤闸",   pass: dd_pass,  detail: `cur_dd=${cur_dd}% · 阈值 -15%` },
        { name: "波动闸",   pass: vol_pass, detail: `vol_z=${vol_z} · 阈值 3.0` },
        { name: "流动性闸", pass: liq_pass, detail: liq_pass ? "参与率 < 0.15%" : "参与率超上限 · 已降档" },
      ],
    };
  }
  days.forEach(d => { d.chain = mkChain(d); });
  const chain_sample = days[days.length - 1].chain;

  // Ledger (filled + rejected)
  const lr = rng(404);
  const ledger = [];
  for (let k = 0; k < 42; k++) {
    const i = N - 90 + Math.floor(lr() * 90);
    const side = lr() > 0.5 ? "BUY" : "SELL";
    const px = idx_close[i] * (1 + (lr() - 0.5) * 0.004);
    const qty = Math.floor(100 + lr() * 900) * 100;
    const rejected = lr() < 0.14;
    const day = dates[i];
    const cid = "D" + day.replace(/-/g, "");
    ledger.push({
      order_id:   "O-" + cid + "-" + String(k).padStart(3, "0"),
      signal_id:  "S-" + cid + "-R12",
      decision_id:"C-" + cid + "-R12",
      date: day,
      symbol: lr() > 0.4 ? "510300.SH" : "000300.SH",
      side, qty,
      limit_price: +px.toFixed(3),
      fill_price: rejected ? null : +(px * (1 + (side === "BUY" ? 1 : -1) * 0.0008)).toFixed(3),
      fee: rejected ? 0 : +(qty * px * 0.00025).toFixed(2),
      slippage_bp: rejected ? 0 : +(4 + lr() * 8).toFixed(1),
      state: "filled",
      status: rejected ? "rejected" : "filled",
      reject_reason: rejected ? "参与率超上限 / 涨跌停" : null,
      position_before: +(0.35 + lr() * 0.45).toFixed(2),
      position_after:  +(0.35 + lr() * 0.45).toFixed(2),
      provenance: {
        idx_price: "real:tencent",
        valuation: "proxy:price",
        pe: lr() > 0.5 ? "real:pe_cache" : "proxy:price",
      },
    });
  }
  ledger.sort((a, b) => a.date < b.date ? 1 : -1);

  // Ablation (leave-one-out contribution)
  const ar = rng(505);
  const ablation = {};
  masters.forEach(m => {
    ablation[m.id] = {
      master: m.name,
      r_ret_delta: +((ar() - 0.35) * 0.09).toFixed(4),
      sharpe_delta: +((ar() - 0.35) * 0.42).toFixed(3),
      mdd_delta:   +((ar() - 0.55) * 0.03).toFixed(4),
    };
  });

  // Round-gain (rounds vs marginal info gain)
  const gain = [1, 2, 3, 5, 8, 12, 18, 24, 36, 72].map(r => ({
    rounds: r,
    gain: +(0.09 * Math.log(1 + r) / Math.log(1 + 72)).toFixed(4),
    cost_min: +(r * 0.42).toFixed(1),
  }));

  // Calibration curve
  const calib = [];
  for (let b = 0; b < 10; b++) {
    const pred = (b + 0.5) / 10;
    const actual = Math.max(0, Math.min(1, pred + (rng(600 + b)() - 0.5) * 0.14));
    calib.push({ bin: +pred.toFixed(2), actual: +actual.toFixed(2), n: 20 + Math.floor(rng(700 + b)() * 180) });
  }

  // Meta params (state → position mapping)
  const meta = {
    bull:   { slope: 0.62, intercept: 0.12, cap: 1.00, floor: 0.30 },
    bear:   { slope: 0.38, intercept: 0.02, cap: 0.45, floor: 0.00 },
    range:  { slope: 0.45, intercept: 0.15, cap: 0.65, floor: 0.15 },
    crisis: { slope: 0.18, intercept: 0.00, cap: 0.20, floor: 0.00 },
    _train: { alpha: 0.0, n_real: 338, n_proxy: 166, source: "consensus_history.jsonl" },
  };

  // State acceptance metrics
  const state_acceptance = {
    labeled_days: 1512,
    agreement_with_manual: 0.887,
    hysteresis_days_avg: 21.4,
    flip_count: 34,
    crisis_recall: 0.72,
  };

  // Performance (test window)
  function perfNav(nav, seedOffset) {
    const r = rng(900 + seedOffset);
    let peak = 1, mdd = 0;
    for (let i = 0; i < nav.length; i++) {
      peak = Math.max(peak, nav[i]);
      mdd = Math.min(mdd, nav[i] / peak - 1);
    }
    const total = nav[nav.length - 1] / nav[0] - 1;
    const years = nav.length / 244;
    const cagr = Math.pow(1 + total, 1 / years) - 1;
    return {
      ret: +total.toFixed(4),
      cagr: +cagr.toFixed(4),
      sharpe: +(0.6 + r() * 1.5).toFixed(2),
      mdd: +mdd.toFixed(4),
      calmar: +((cagr) / Math.abs(mdd || 0.01)).toFixed(2),
      turnover: +(r() * 4.2).toFixed(2),
    };
  }
  const perf = {
    window: { start: dates[0], end: dates[N - 1], trading_days: N },
    strategies: {
      buy_hold:    perfNav(nav_bh, 1),
      ma_cross:    perfNav(nav_ma, 2),
      momentum20:  perfNav(nav_mom, 3),
      vol_target:  perfNav(nav_voltgt, 4),
      master_R1:   perfNav(nav_r1, 5),
      master_R12:  perfNav(nav_r12, 6),
      master_R72:  perfNav(nav_r72, 7),
    },
  };

  // Health report
  const health = {
    data_feed:      { status: "ok",   detail: "腾讯在线 · 备用东财 · 缓存新鲜度 1d" },
    deliberation:   { status: "ok",   detail: "R12 引擎 100% 完成，无中断" },
    risk_events:    { status: "ok",   detail: "触发 111 / 35594 = 0.31%（阈值 5%）" },
    drawdown:       { status: "ok",   detail: "cur_dd = -4.1%（halt 阈值 -15%）" },
    ledger_assoc:   { status: "warn", detail: "12 条 order 无 signal_id 反查（等待 bootstrap）" },
  };

  // Live run (last snapshot)
  const live_run = {
    run_at: new Date().toISOString(),
    index_symbol: "000300.SH",
    index_close: +idx_close[N - 1].toFixed(2),
    index_chg_pct: +(((idx_close[N - 1] / idx_close[N - 2]) - 1) * 100).toFixed(2),
    etf_symbol: "510300.SH",
    etf_close: +etf_close[N - 1].toFixed(3),
    etf_chg_pct: +(((etf_close[N - 1] / etf_close[N - 2]) - 1) * 100).toFixed(2),
    state: states[N - 1],
    position_w: days[days.length - 1].position_w,
    data_source: "real:tencent",
    cache_bump: { "000300.SH": { rows: 300, last: dates[N - 1] }, "510300.SH": { rows: 300, last: dates[N - 1] } },
  };

  // Paper day (today's decision card)
  const last = days[days.length - 1];
  const paper_day = {
    date: last.date,
    execute_hint_date: dates[N - 1],
    state: last.state,
    consensus: last.consensus,
    avg_conf: last.avg_conf,
    position_w: last.position_w,
    rounds_used: 12,
    risk_halt: false,
    regime_whitelist: last.roster,
    regime_latest: last.state,
    consensus_history_days: 358,
    orders: [
      { symbol: "510300.SH", side: "BUY",  qty: 1200, limit_price: +etf_close[N - 1].toFixed(3), est_notional: +(1200 * etf_close[N - 1]).toFixed(2), note: "T+1 挂单，参与率 < 0.15%" },
    ],
    freshness: [
      { key: "000300.SH", source: "real:tencent",   last: dates[N - 1], age_days: 0 },
      { key: "510300.SH", source: "real:tencent",   last: dates[N - 1], age_days: 0 },
      { key: "valuation", source: "proxy:price",    last: dates[N - 1], age_days: 0 },
      { key: "pe",        source: "real:pe_cache",  last: dates[N - 3], age_days: 2 },
    ],
  };

  // ------------------------------------------------------------------
  const BUNDLE = {
    perf, health, ablation, gain, calib, state_acceptance, meta,
    curves: {
      buy_hold:    { dates, nav: nav_bh },
      ma_cross:    { dates, nav: nav_ma },
      momentum20:  { dates, nav: nav_mom },
      vol_target:  { dates, nav: nav_voltgt },
      master_R1:   { dates, nav: nav_r1 },
      master_R12:  { dates, nav: nav_r12 },
      master_R72:  { dates, nav: nav_r72 },
    },
    chain_sample, days, ledger, scoreboard,
    states: { dates, states },
    masters,
    live_run, paper_day,
  };

  window.BUNDLE = BUNDLE;
})();
