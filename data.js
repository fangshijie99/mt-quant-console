/* ==========================================================================
   MT-QUANT Console · Mock bundle — DEPRECATED 2026-09-23
   D2已拆自动回落：index.html不再加载本文件，仅留作离线开发占位。
   真包路径：research/build_bundle_real.js → bundle_real.js + bundle_days.js。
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

  // =================================================================
  // EXECUTION 契约扩展（策略脊线落地层）
  // 说明：真实 bundle.js 目前没有"单位/止损/敞口/R记账"字段——这一块是
  //   为"执行台"视图新增的 seeded 派生块，全部由上面的 close 序列 + 固定种子
  //   计算，内部自洽（可复算）。ATR 是"价格波动代理"（无真实高低价），
  //   provenance 一律标 proxy，不冒充交易所 ATR / 实盘风控。
  // =================================================================
  const NAV = 1_000_000;          // 名义净值（mock）
  const R_UNIT = NAV * 0.01;      // 1R = 1% 净值风险预算
  const R_CAP = 8;                // mock 值：镜像真实接口。真实口径见 research/build_execution.js
                                  //（硬顶=8R，依据 exec_policy.json 2026-09-23 重议结论；6R 是目标/缩量线）
                                  // ⚠ 本文件 DEPRECATED，数字不构成权威 —— 勿引它当政策证据。
  // 价格波动代理 ATR：20 日收益率标准差 ×现价×1.6（把日σ放大为近似日波幅）
  function atrVol(a, i, n = 20) {
    let sum = 0, sum2 = 0, m = 0;
    for (let k = i - n + 1; k <= i; k++) { if (k < 1 || k >= a.length) continue; const r = Math.log(a[k] / a[k - 1]); sum += r; sum2 += r * r; m++; }
    if (m < 2) return +(a[i] * 0.012).toFixed(4);
    const sd = Math.sqrt(Math.max(0, sum2 / m - (sum / m) ** 2));
    return +(a[i] * sd * 1.6).toFixed(4);
  }
  function buildPos(o) {
    const s = o.series, dts = o.dates, atr = o.atr, side = o.side;
    const atrStop = o.stopMult * atr;                         // ATR 初始风险距离（如 2ATR）
    const riskDist = o.risk_dist || atrStop;                   // 逻辑止损仓可覆盖为论点距离
    const unitQty = Math.max(100, Math.floor((R_UNIT / riskDist) / 100) * 100);
    const qty = unitQty * o.units;
    const current = s[s.length - 1];
    const init_stop = side === "long" ? o.entry - atrStop : o.entry + atrStop;
    let hi = -Infinity, lo = Infinity; const path = [], chanLine = [];
    for (let k = o.entryIdx; k < s.length; k++) {
      hi = Math.max(hi, s[k]); lo = Math.min(lo, s[k]);
      path.push(+s[k].toFixed(3)); chanLine.push(+((side === "long" ? hi - 3 * atr : lo + 3 * atr)).toFixed(3));
    }
    const chandelier = chanLine[chanLine.length - 1];
    const stop_now = o.stop_kind === "logic" ? o.logic_stop
      : (side === "long" ? Math.max(init_stop, chandelier) : Math.min(init_stop, chandelier));
    const dir = side === "long" ? 1 : -1;
    const cur_R  = +((dir * (current - o.entry)) / riskDist).toFixed(2);        // 浮动 R
    const open_R = +((dir * (current - stop_now)) / riskDist).toFixed(2);       // 当前仍在险的 R
    return {
      symbol: o.symbol, bucket: o.bucket, side, stop_kind: o.stop_kind,
      entry: +o.entry.toFixed(3), entry_date: dts[o.entryIdx], units: o.units, unit_r: 1,
      atr, stop_dist: +riskDist.toFixed(3), init_stop: +init_stop.toFixed(3), chandelier: +chandelier.toFixed(3),
      stop_now: +stop_now.toFixed(3), current: +current.toFixed(3), qty, notional: +(qty * current).toFixed(0),
      cur_R, open_R: Math.max(0, open_R), dist_stop_atr: +((dir * (current - stop_now)) / atr).toFixed(2),
      path, chan: chanLine, dates: dts.slice(o.entryIdx),
    };
  }
  const etfA = atrVol(etf_close, N - 1), idxA = atrVol(idx_close, N - 1);
  const eLast = etf_close[N - 1], iLast = idx_close[N - 1];
  const e38 = etf_close[N - 38], e12 = etf_close[N - 12], e130 = etf_close[N - 130];
  const leftLogic = +(e130 * 0.86).toFixed(3);                // 价值仓论点破位价（入场 −14%）
  const positions = [
    buildPos({ symbol: "510300.SH", series: etf_close, dates, atr: etfA, side: "short", bucket: "right", stop_kind: "price", entryIdx: N - 38, entry: e38, stopMult: 2, units: 1 }),
    buildPos({ symbol: "510300.SH", series: etf_close, dates, atr: etfA, side: "long",  bucket: "right", stop_kind: "price", entryIdx: N - 12, entry: e12, stopMult: 2, units: 1 }),
    buildPos({ symbol: "510300.SH", series: etf_close, dates, atr: etfA, side: "long",  bucket: "left",  stop_kind: "logic", entryIdx: N - 130, entry: e130, stopMult: 2, units: 1, logic_stop: leftLogic, risk_dist: +(e130 - leftLogic).toFixed(3) }),
  ];
  const open_R_total = +positions.reduce((s, p) => s + p.open_R, 0).toFixed(2);
  const exposure_pct = +(positions.reduce((s, p) => s + p.notional, 0) / NAV).toFixed(3);
  // 熔断：账户日/周盈亏 = Σ qty×Δ价 ÷ 净值；连亏尾计数取自 R 账本
  function acctMove(bars) { let mv = 0; positions.forEach(p => { const s = p.symbol === "510300.SH" ? etf_close : idx_close; mv += p.qty * (s[N - 1] - s[N - 1 - bars]); }); return +(mv / NAV).toFixed(4); }
  const rxp = rng(8888); const r_trades = [];
  for (let k = 0; k < 24; k++) { const isWin = rxp() < 0.40; r_trades.push({ date: dates[N - 60 + k * 2], R: isWin ? +(0.8 + rxp() * rxp() * 6).toFixed(2) : -+(0.3 + rxp() * 0.8).toFixed(2) }); }
  let xstreak = 0; for (let k = r_trades.length - 1; k >= 0; k--) { if (r_trades[k].R < 0) xstreak++; else break; }
  const wins = r_trades.filter(t => t.R > 0).map(t => t.R), losses = r_trades.filter(t => t.R <= 0).map(t => t.R);
  const avgWin = wins.length ? wins.reduce((a, b) => a + b, 0) / wins.length : 0;
  const avgLoss = losses.length ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
  const block20 = r_trades.slice(-20);
  let runMax = 0, run = 0; r_trades.forEach(t => { run = t.R < 0 ? run + 1 : 0; runMax = Math.max(runMax, run); });
  // A 股最坏可成交价折算：跌停(10%)下的真实亏损 → 反推合规手数，与 ATR 手数取小
  const limit_pct = 0.10;
  const qty_atr = Math.max(100, Math.floor((R_UNIT / (2 * etfA)) / 100) * 100);
  const qty_limit = Math.max(100, Math.floor((R_UNIT / (eLast * limit_pct)) / 100) * 100);
  const worst_exec = {
    symbol: "510300.SH", current: +eLast.toFixed(3), atr: etfA, limit_pct,
    worst_price: +(eLast * (1 - limit_pct)).toFixed(3),
    qty_atr, qty_limit, qty_reco: Math.min(qty_atr, qty_limit),
    loss_at_worst_atr: +(qty_atr * eLast * limit_pct).toFixed(0),
    loss_at_worst_reco: +(Math.min(qty_atr, qty_limit) * eLast * limit_pct).toFixed(0),
    binding: qty_limit < qty_atr ? "limit" : "atr",
  };
  const etf20hi = Math.max(...etf_close.slice(N - 21, N - 1));
  const ticket = [
    { k: "1", q: "会不会让我亏时越亏越多（负凸性）？", v: "非裸卖期权 / 未加杠杆摊平", pass: true },
    { k: "2", q: "单笔风险算成 Unit 了吗？", v: "Unit " + qty_atr.toLocaleString() + " 份 ≈ 1R（1% 净值）", pass: true },
    { k: "3", q: "属左仓还是右仓？止损语言锁死了吗？", v: "右仓 · 价格止损(2ATR)，禁改", pass: true },
    { k: "4", q: "机械触发命中了吗（突破 20 日高）？", v: "现价 " + eLast.toFixed(3) + (eLast >= etf20hi ? " ≥" : " <") + " 20日高 " + etf20hi.toFixed(3), pass: eLast >= etf20hi },
    { k: "5", q: "判读乘数给几档（只 0.5 / 1.0）？", v: "共识 " + (last.consensus > 0 ? "偏多" : "偏空") + " → " + (Math.abs(last.consensus) > 0.35 ? "1.0" : "0.5"), pass: true },
    { k: "6", q: "A股最坏可成交价折算后仓位合规吗？", v: "跌停 10% 下 1R 限 " + qty_limit.toLocaleString() + " 份 < ATR 手数 → 降仓", pass: false },
  ];
  const execution = {
    _prov: { atr: "proxy:close-vol", sizing: "seeded:mock", note: "执行台字段为策略层派生 mock，非交易所 ATR / 实盘风控回传" },
    nav: NAV, r_unit: R_UNIT, r_cap: R_CAP, atr_etf: etfA, atr_idx: idxA,
    positions, portfolio: { open_R_total, at_risk_pct: +(open_R_total / R_CAP).toFixed(3), exposure_pct },
    breakers: { day_move: acctMove(1), week_move: acctMove(5), losing_streak: xstreak, day_limit: -0.02, week_limit: -0.06 },
    r_ledger: { trades: r_trades, win_rate: +(wins.length / r_trades.length).toFixed(3), avg_win: +avgWin.toFixed(2), avg_loss: +avgLoss.toFixed(2), payoff: avgLoss ? +(avgWin / -avgLoss).toFixed(2) : 0, expectancy: +(r_trades.reduce((a, b) => a + b.R, 0) / r_trades.length).toFixed(3), max_consec_loss: runMax, block20: { n: block20.length, E: +(block20.reduce((a, b) => a + b.R, 0) / block20.length).toFixed(3) } },
    worst_exec, ticket,
    buckets: { right: positions.filter(x => x.bucket === "right").length, left: positions.filter(x => x.bucket === "left").length, right_R: +positions.filter(x => x.bucket === "right").reduce((s, x2) => s + x2.open_R, 0).toFixed(2), left_R: +positions.filter(x => x.bucket === "left").reduce((s, x2) => s + x2.open_R, 0).toFixed(2) },
  };

  // ------------------------------------------------------------------
  const BUNDLE = {
    perf, health, ablation, gain, calib, state_acceptance, meta, execution,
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
