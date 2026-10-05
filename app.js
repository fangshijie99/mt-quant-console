/* ==========================================================================
   MT-QUANT Console · App  (v4 · trading terminal)
   Fixed-viewport cockpit. Primary screen = 行情+决策一体工作台: a tiled
   workspace (price + regime bands + trade markers + drawdown / position
   strips · decision column · bottom blotter tabs). Research + operation
   screens are stacked views. Reads window.BUNDLE only — no build, no fetch.
   Honesty rule: draw ONLY what the bundle contract supports (NAV lines,
   regime bands, ledger trade markers, position/drawdown, divergence). The
   涨跌 color toggle recolors price semantics ONLY; regime/health/provenance
   stay fixed so a market phase or PASS is never re-read as P&L.
   ========================================================================== */
(function () {
  const B  = window.BUNDLE || {};
  // D1: days 异步到达后重绘当前视图（首屏 boot 时 days 必空，到了不重画就永远空）
  window.__onDaysLoaded = function () {
    B.days = window.BUNDLE.days || [];
    // ⚠ days 是懒加载的：boot 时它必然为空，所以「days 内容校验」必须放在这里，
    //   不能放进 boot 门（否则每次启动都红屏，且与 745KB 懒加载包的到达时机竞态）。
    const derr = daysError();
    if (derr) { paintContractFail(derr); return; }
    try { if (typeof go === "function" && typeof state !== "undefined" && state.view) go(state.view); } catch (e) {}
  };
  // ---- D2 数据源状态 (M1: 顶部横幅已删 → 改为「数据源」视图表格) ----
  window.__dataSourceState = function () {
    if (!window.BUNDLE || !window.BUNDLE.perf) {
      return { mode: "FAIL", rows: [["状态", "数据加载失败 — 界面为空壳"]] };
    }
    const meta = window.BUNDLE.meta || {};
    const mockFields = meta.mock_fields || [];
    const mode = mockFields.length ? "REAL_WITH_MOCK" : "REAL";
    const rows = [
      ["运行模式", mockFields.length ? "真实数据 · " + mockFields.length + " 个面板为示意" : "全部真实数据"],
      ["行情来源", meta.data_source || "tx_fqkline_qfq (腾讯)"],
      ["复权口径", "前复权 (qfq)，股息已进价格不另加 (T2b)"],
      ["数据窗口", ((meta.window && meta.window.start) || "?") + " ~ " + ((meta.window && meta.window.end) || "?") + " · " + ((meta.window && meta.window.trading_days) || "?") + " 交易日"],
      ["契约版本", meta.protocol_version || "未标注"],
      ["生成的时刻", meta.generated_at || "未标注"],
      ["示意面板", mockFields.join(", ") || "无"],
      ["回测台账", "fills_backfill.jsonl · " + (B.ledger || []).length + " 事件 · 重放可复算"],
      ["免责", "模拟运行 · 非投资建议"],
    ];
    return { mode: mode, rows: rows };
  };
  const $  = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));

  function el(tag, attrs = {}, ...kids) {
    const n = document.createElement(tag);
    for (const k in attrs) {
      const v = attrs[k];
      if (v == null || v === false) continue;
      if (k === "class") n.className = v;
      else if (k === "html") n.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") n.addEventListener(k.slice(2), v);
      else n.setAttribute(k, v);
    }
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      n.appendChild(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return n;
  }

  const fmtPct = (x, d = 1) => (x == null || isNaN(x)) ? "—"
    : (x >= 0 ? "+" : "") + (x * 100).toFixed(d) + "%";
  const fmtNum  = (x, d = 2) => (x == null || isNaN(x)) ? "—" : (+x).toFixed(d);
  const fmtDate = s => (s || "").slice(0, 10);
  const cssColor = v => v.startsWith("var")
    ? (getComputedStyle(document.documentElement).getPropertyValue(v.slice(4, -1)).trim() || "#888")
    : v;

  const STATE_CN = { bull: "牛市", bear: "熊市", range: "震荡", crisis: "危机" };
  const STANCE_CN = { long: "看多", short: "看空", flat: "中性" };
  const stanceChip = st => st === "long" ? "up" : st === "short" ? "down" : "range";

  function stateChip(s) {
    return el("span", { class: "chip " + (s || "range") }, el("i", { class: "dot" }), STATE_CN[s] || s);
  }
  function provBadge(text) {
    const kind = ((text || "").startsWith("real") || (text || "").startsWith("tx_")) ? "real"
              : (text || "").startsWith("cache")  ? "cache"
              : (text || "").startsWith("stale")  ? "stale"
              : "proxy";
    return el("span", { class: "prov " + kind }, text);
  }

  /* ================= Detail drawer (trace step / decision-day / master) ================= */
  function openDrawer(title, subtitle, build) {
    const ov = $("#drawer-overlay"), body = $("#drawer-body"), tt = $("#drawer-title"), st = $("#drawer-sub");
    if (!ov) return;
    tt.textContent = title || "详情";
    st.textContent = subtitle || "";
    st.style.display = subtitle ? "" : "none";
    body.innerHTML = "";
    if (typeof build === "function") build(body); else if (build) body.appendChild(build);
    ov.classList.add("on");
  }
  function closeDrawer() { const ov = $("#drawer-overlay"); if (ov) ov.classList.remove("on"); }

  /* ================= Bottom status bar (data-link glance layer) ================= */
  function renderStatus() {
    const bar = $("#statusstrip"); if (!bar) return;
    bar.innerHTML = "";
    const health = B.health || {}, lv = B.live_run || {}, last = (B.days || []).at(-1) || {};
    const hv = Object.values(health);
    const bad = hv.some(h => h.status === "fail"), warn = hv.some(h => h.status === "warn");
    const fresh = (B.paper_day && B.paper_day.freshness) || [];
    const hasFresh = !!(B.paper_day && B.paper_day.freshness);
    const worst = fresh.reduce((m, f) => Math.max(m, f.age_days || 0), 0);

    const item = (jump, dotCls, k, v) => {
      const n = el("span", jump ? { class: "st link", role: "button", tabindex: "0" } : { class: "st" });
      if (dotCls != null) n.appendChild(el("i", { class: "sdot " + dotCls }));
      n.appendChild(el("span", { class: "k" }, k));
      if (v != null && v !== "") n.appendChild(el("b", { class: "v" }, v));
      if (jump) {
        n.addEventListener("click", () => go(jump));
        n.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(jump); } });
      }
      return n;
    };
    const sep = () => el("span", { class: "sep" });

    bar.appendChild(item("risk", bad ? "bad" : warn ? "warn" : "ok", "系统健康", bad ? "异常" : warn ? "注意" : "OK"));
    bar.appendChild(sep());
    bar.appendChild(item("live-fresh", !hasFresh ? "warn" : worst > 1 ? "warn" : "ok", "数据新鲜度", !hasFresh ? "未知" : worst > 0 ? "滞后 " + worst + "d" : "实时"));
    bar.appendChild(sep());
    const reg = item("workspace", null, "状态"); reg.appendChild(stateChip(lv.state || last.state || "range"));
    bar.appendChild(reg);
    bar.appendChild(sep());
    bar.appendChild(item("chain", null, "共识", last.consensus == null ? "—" : (+last.consensus).toFixed(3)));
    bar.appendChild(sep());
    bar.appendChild(last.risk_halt == null
      ? item("risk", null, "风控", "—")
      : item("risk", last.risk_halt ? "bad" : "ok", "风控", last.risk_halt ? "HALT" : "通过"));
    // 人工推送通道：output/alerts.jsonl → bundle.alerts（由 daily_report.js 落盘）
    const al = B.alerts || [];
    if (al.length) {
      bar.appendChild(sep());
      bar.appendChild(item("alert", "bad", "告警", al.length + " 条 · 最近 " + String(al[al.length - 1].date || "").slice(5)));
    }
    bar.appendChild(el("span", { class: "grow" }));
    const rt = el("span", { class: "rt" });
    rt.appendChild(provBadge(B.meta?.data_source || lv.data_source || "unknown"));
    if (lv.run_at) rt.appendChild(document.createTextNode(" · " + String(lv.run_at).slice(11, 16) + "Z"));
    bar.appendChild(rt);
  }

  /* ================= Market ticker (row 2) ================= */
  let clockTimer = null;
  function renderTicker() {
    const tk = $("#ticker"); if (!tk) return;
    tk.innerHTML = "";
    tk.classList.remove("marquee");
    const p = B.paper_day || {}, lv = B.live_run || {}, perf = B.perf?.strategies?.master_R12 || {};
    const last = (B.days || []).at(-1) || {};
    const roller = el("div", { class: "tk-roller" });
    const track = el("div", { class: "tk-track" });
    const tkItem = (cls, ...kids) => el("div", { class: "tk " + (cls || "") }, ...kids);

    // index quote + a live connection pulse (UI status indicator, not market data)
    const idxUp = (lv.index_chg_pct || 0) >= 0;
    track.appendChild(tkItem("", el("span", { class: "pulse", title: "数据链路在线" }),
      el("span", { class: "sym" }, lv.index_symbol || "000300"),
      el("span", { class: "px" }, fmtNum(lv.index_close, 2)),
      el("span", { class: "chg " + (lv.index_chg_pct == null ? "" : idxUp ? "up" : "down") }, lv.index_chg_pct == null ? "—" : fmtPct(lv.index_chg_pct / 100, 2))));

    const etfUp = (lv.etf_chg_pct || 0) >= 0;
    track.appendChild(tkItem("", el("span", { class: "sym" }, lv.etf_symbol || "510300"),
      el("span", { class: "px" }, fmtNum(lv.etf_close, 3)),
      el("span", { class: "chg " + (lv.etf_chg_pct == null ? "" : etfUp ? "up" : "down") }, lv.etf_chg_pct == null ? "—" : fmtPct(lv.etf_chg_pct / 100, 2))));

    track.appendChild(tkItem("metric", el("span", { class: "k" }, "状态"),
      el("span", {}, stateChip(lv.state || last.state || "range"))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "共识"),
      el("span", { class: "v" }, last.consensus == null ? "—" : (+last.consensus).toFixed(3))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "目标仓位"),
      el("span", { class: "v" }, (() => { const w = p.position_w ?? last.position_w; return w == null ? "—" : (+w * 100).toFixed(0) + "%"; })())));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "R12 累计"),
      el("span", { class: "v", style: "color:var(--" + (perf.ret >= 0 ? "up" : "down") + ")" }, fmtPct(perf.ret, 1))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "Sharpe"),
      el("span", { class: "v" }, fmtNum(perf.sharpe, 2))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "最大回撤"),
      el("span", { class: "v" }, fmtPct(perf.mdd, 1))));

    // local wall clock — genuinely live, no fabricated market ticks
    const clock = el("span", { class: "v" }, "--:--:--");
    track.appendChild(tkItem("metric clock", el("span", { class: "k" }, "本地"), clock));
    const tickClock = () => { const d = new Date(); clock.textContent = [d.getHours(), d.getMinutes(), d.getSeconds()].map(x => String(x).padStart(2, "0")).join(":"); };
    tickClock(); clearInterval(clockTimer); clockTimer = setInterval(tickClock, 1000);

    track.appendChild(tkItem("grow", el("span", {}, "SIM · 研究推演 · 不构成投资建议")));

    roller.appendChild(track);
    tk.appendChild(roller);
    // marquee only when content overflows (hover to pause; disabled under reduced-motion)
    if (roller.scrollWidth > tk.clientWidth + 2) {
      const dup = track.cloneNode(true);
      dup.setAttribute("aria-hidden", "true");
      roller.appendChild(dup);
      tk.classList.add("marquee");
    }
  }

  /* ================= View registry ================= */
  const VIEWS = [
    { id: "workspace",   title: "交易工作台", icon: "⊞", group: "交易", eyebrow: "Workspace", layout: "ws",
      subtitle: "行情与决策一体：净值+市场状态背景+成交标记+回撤/仓位带 · 右列决策卡（共识仪表 · 目标仓位 · 三道闸 · 贡献度 · 新鲜度） · 底部挂单/成交/持仓分栏。" },
    { id: "execution",   title: "执行台", icon: "⚔", group: "交易", eyebrow: "Execution",
      subtitle: "把决策变成合规的单：事前敞口 R 仪表盘 · 熔断灯 · Unit 仓位计算器（含 A股最坏可成交价折算降仓） · 持仓风险生命周期 + 吊灯止损阶梯 · R 记账 · 20 笔样本块 · 盘前 6 问 GO/NO-GO · 左/右仓桶隔离。" },
    { id: "datasrc",    title: "数据源", icon: "▣", group: "系统", eyebrow: "DataSource",
      subtitle: "数据契约与运行模式：行情来源/复权口径/窗口/契约版本/示意面板清单 — 每日 17:15 自动刷新。" },
    { id: "performance", title: "净值与绩效", icon: "◎", group: "交易", eyebrow: "Backtest",
      subtitle: "离线回测视角：R12 主链路对照基准与消融策略、全策略绩效表、大师战绩与月度热力——评估系统整体收益质量。" },
    { id: "council",     title: "推演图谱", icon: "✳", group: "研究", eyebrow: "Council",
      subtitle: "多空天平点名表决：每位大师一行、共用一条中轴，条向本方延伸（多→右 · 空→左），长度∝置信度、颜色=立场；顶部=多/空合计权重占比，⚖ 合力行=净共识。点击查看个体观点与战绩。" },
    { id: "chain",       title: "思维链路", icon: "≡", group: "研究", eyebrow: "Chain of Thought",
      subtitle: "回放一整轮 R12 推演：OPEN → SPEECH → CHALLENGE → RED_TEAM → VOTE → RISK → RECORDED（树/列表/表格三视图）。" },
    { id: "lab",         title: "研究实验室", icon: "⚗", group: "研究", eyebrow: "Research Lab",
      subtitle: "离一求多消融、轮数信息增益、置信度校准与大师分歧热力——理解组合从何处来。" },
    { id: "ledger",      title: "交易台账", icon: "≣", group: "运行", eyebrow: "Ledger",
      subtitle: "决策 → 信号 → 委托 的段式关联 ID，逐条可反查。含成交与拒单，附溯源标记。" },
    { id: "risk",        title: "风控与元数据", icon: "⚑", group: "运行", eyebrow: "Risk & Meta",
      subtitle: "三道风险闸、系统健康五轴体检、共识→仓位映射，以及市场四态标注的验收指标。" },
  ];

  const state = { view: "workspace" };

  function buildRail() {
    const nav = $("#nav"); if (!nav) return;
    nav.innerHTML = "";
    const groups = VIEWS.reduce((m, v) => ((m[v.group] = m[v.group] || []).push(v), m), {});
    for (const g of Object.keys(groups)) {
      nav.appendChild(el("div", { class: "grp-title" }, g));
      for (const v of groups[g]) {
        const item = el("a", { class: "item", href: "#" + v.id, "data-v": v.id, title: v.title },
          el("span", { class: "ico" }, v.icon),
          el("span", { class: "label" }, v.title));
        item.addEventListener("click", e => { e.preventDefault(); go(v.id); });
        nav.appendChild(item);
      }
    }
  }

  // Terminal view: fixed header + (workspace tiling | scrolling body)
  function viewShell(v) {
    const main = $("#main"); main.innerHTML = "";
    const view = el("div", { class: "view", id: "view-" + v.id });
    const vh = el("header", { class: "viewhead" });
    vh.appendChild(el("div", { class: "vh-t" }, el("span", { class: "vh-ico" }, v.icon), v.title));
    if (v.eyebrow) vh.appendChild(el("span", { class: "vh-e" }, v.eyebrow));
    const meta = el("div", { class: "meta" });
    vh.appendChild(meta);
    view.appendChild(vh);
    const body = el("div", { class: v.layout === "ws" ? "ws" : "vw-body" });
    view.appendChild(body);
    main.appendChild(view);
    return { view, body, meta };
  }

  // meta line lives in the viewhead; renderers fill it (hero arg = the .meta container)
  function heroMeta(metaEl, pairs) {
    if (!metaEl) return;
    metaEl.innerHTML = "";
    pairs.forEach(([k, val]) => metaEl.appendChild(el("span", {}, k + " ", el("b", {}, val))));
  }
  function setHeroMeta(metaEl, pairs) { heroMeta(metaEl, pairs); }

  function section(parent, title, note) {
    const s = el("div", { class: "section" });
    const h = el("div", { class: "sec-head" });
    h.appendChild(el("h2", {}, title));
    if (note) h.appendChild(el("span", { class: "note" }, note));
    h.appendChild(el("span", { class: "rule" }));
    s.appendChild(h);
    parent.appendChild(s);
    return s;
  }

  function card(title, metaText, bodyClass) {
    const c = el("section", { class: "card hover" });
    if (title) {
      const hd = el("header");
      hd.appendChild(el("h3", {}, title));
      if (metaText) hd.appendChild(el("span", { class: "meta" }, metaText));
      c.appendChild(hd);
    }
    const b = el("div", { class: "body " + (bodyClass || "") });
    c.appendChild(b);
    return { c, b };
  }

  // Workspace pane (fills its grid area, internal scroll)
  function panel(title, area, headNodes) {
    const root = el("section", { class: "panel " + (area ? "area-" + area : "") });
    const hd = el("div", { class: "p-hd" });
    if (title) hd.appendChild(el("h3", {}, title));
    (headNodes || []).forEach(n => hd.appendChild(n));
    root.appendChild(hd);
    const bd = el("div", { class: "p-bd" });
    root.appendChild(bd);
    return { root, hd, bd };
  }

  function kpi(label, value, o = {}) {
    const k = el("div", { class: "kpi" });
    if (o.accent) k.setAttribute("data-accent", o.accent);
    k.appendChild(el("div", { class: "label" }, el("i", { class: "tick" }), label));
    k.appendChild(el("div", { class: "value" + (o.valueCls ? " " + o.valueCls : "") }, value));
    if (o.delta || o.foot) {
      const f = el("div", { class: "foot" });
      if (o.delta) f.appendChild(el("div", { class: "delta " + (o.deltaCls || "") }, o.delta));
      if (o.foot)  f.appendChild(el("div", {}, o.foot));
      k.appendChild(f);
    }
    return k;
  }

  function meterRow(name, pct, valText, kind) {
    const r = el("div", { class: "mrow " + (kind || "") });
    r.appendChild(el("div", { class: "name" }, name));
    const bar = el("div", { class: "bar" });
    bar.appendChild(el("i", { style: "width:" + Math.max(2, Math.min(100, pct)) + "%" }));
    r.appendChild(bar);
    r.appendChild(el("div", { class: "val" }, valText));
    return r;
  }

  function field(k, v, cls) { return el("div", { class: "field" }, el("span", { class: "k" }, k), el("span", { class: "v " + (cls || "") }, v)); }

  /* ================= Canvas line chart (bands + markers + fixed domain) ================= */
  function lineChart(canvas, series, opts = {}) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const cw = Math.max(280, rect.width), ch = Math.max(80, rect.height);
    canvas.width = cw * dpr; canvas.height = ch * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const W = cw, H = ch;
    const pad = opts.pad || { l: 42, r: 12, t: 10, b: 18 };
    const count = opts.count || (series[0] ? series[0].values.length : 1);

    const all = series.flatMap(s => s.values.filter(v => v != null && !isNaN(v)));
    if (!all.length) return null;
    let lo = Math.min(...all), hi = Math.max(...all);
    if (opts.ymin != null) lo = opts.ymin;
    if (opts.ymax != null) hi = opts.ymax;
    if (opts.ymin == null && opts.ymax == null) { const span = hi - lo || Math.abs(hi) || 1; lo -= span * 0.08; hi += span * 0.08; }
    if (hi === lo) hi = lo + 1;

    const cs = getComputedStyle(document.documentElement);
    const gridCol = (cs.getPropertyValue("--line") || "#232C3A").trim();
    const axCol   = (cs.getPropertyValue("--txt-mute") || "#606B7C").trim();
    const baseCol = (cs.getPropertyValue("--line-hi") || "#2E3A4C").trim();

    const plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;
    const xs = i => pad.l + plotW * (i / (count - 1 || 1));
    const ys = v => pad.t + plotH * (1 - (v - lo) / (hi - lo));

    ctx.clearRect(0, 0, W, H);

    // ---- Regime background bands (fixed semantic colors) ----
    if (opts.bands && opts.bands.labels && opts.bands.colors) {
      const labels = opts.bands.labels, cols = opts.bands.colors;
      const step = plotW / (count - 1 || 1);
      let i = 0;
      while (i < labels.length && i < count) {
        let j = i; while (j + 1 < labels.length && j + 1 < count && labels[j + 1] === labels[i]) j++;
        const col = cols[labels[i]];
        if (col) {
          const x0 = Math.max(pad.l, pad.l + i * step - step / 2);
          const x1 = Math.min(W - pad.r, pad.l + j * step + step / 2);
          ctx.fillStyle = col; ctx.fillRect(x0, pad.t, Math.max(0, x1 - x0), plotH);
        }
        i = j + 1;
      }
    }

    // ---- Grid + y labels ----
    ctx.strokeStyle = gridCol; ctx.lineWidth = 1;
    ctx.font = "10px 'JetBrains Mono', monospace"; ctx.fillStyle = axCol;
    for (let k = 0; k < 5; k++) {
      const y = pad.t + plotH * k / 4;
      ctx.beginPath(); ctx.moveTo(pad.l, y + .5); ctx.lineTo(W - pad.r, y + .5); ctx.stroke();
      const v = hi - (hi - lo) * k / 4;
      ctx.fillText(v.toFixed(opts.decimals ?? 2), 4, y + 3);
    }
    if (!opts.noBaseline && lo < 1 && hi > 1) {
      const y = ys(1);
      ctx.strokeStyle = baseCol; ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(pad.l, y + .5); ctx.lineTo(W - pad.r, y + .5); ctx.stroke();
      ctx.setLineDash([]);
    }

    // ---- Series (line / area) ----
    for (const s of series) {
      ctx.strokeStyle = s.color; ctx.lineWidth = s.width || 1.6; ctx.lineJoin = "round";
      ctx.beginPath();
      let started = false;
      for (let i = 0; i < s.values.length; i++) {
        const v = s.values[i];
        if (v == null || isNaN(v)) { started = false; continue; }
        const x = xs(i), y = ys(v);
        if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();
      if (s.fill) {
        ctx.lineTo(xs(s.values.length - 1), ys(lo));
        ctx.lineTo(xs(0), ys(lo));
        ctx.closePath();
        ctx.fillStyle = s.fill; ctx.fill();
      }
    }

    // ---- Trade markers (buy/sell triangles on the primary series) ----
    if (opts.markers && opts.markers.length) {
      const base = (series[0] && series[0].values) || [];
      for (const m of opts.markers) {
        if (m.i == null || m.i < 0 || m.i >= base.length) continue;
        const v = base[m.i]; if (v == null || isNaN(v)) continue;
        const x = xs(m.i), y = ys(v), r = 3.6;
        ctx.fillStyle = m.color;
        ctx.beginPath();
        if (m.dir === "buy") { ctx.moveTo(x, y - r); ctx.lineTo(x - r, y - r - 6); ctx.lineTo(x + r, y - r - 6); }
        else { ctx.moveTo(x, y + r); ctx.lineTo(x - r, y + r + 6); ctx.lineTo(x + r, y + r + 6); }
        ctx.closePath(); ctx.fill();
      }
    }

    // ---- Focus (persistent selected-day) + crosshair (hover) verticals ----
    function vline(idx, color, dash, cap) {
      if (idx == null || idx < 0 || idx >= count) return;
      const x = xs(idx);
      ctx.save();
      ctx.strokeStyle = color; ctx.lineWidth = 1;
      if (dash) ctx.setLineDash(dash);
      ctx.beginPath(); ctx.moveTo(x + .5, pad.t); ctx.lineTo(x + .5, H - pad.b); ctx.stroke();
      ctx.setLineDash([]);
      if (cap) {
        ctx.fillStyle = color;
        ctx.beginPath(); ctx.arc(x + .5, pad.t + 1, 2.4, 0, Math.PI * 2); ctx.fill();
      }
      ctx.restore();
    }
    const csAccent = (cs.getPropertyValue("--accent") || "#4F8CFF").trim();
    const csTxtHi  = (cs.getPropertyValue("--txt-hi") || "#EEF1F5").trim();
    vline(opts.focus, csAccent, null, true);
    if (opts.crosshair != null && opts.crosshair !== opts.focus) vline(opts.crosshair, csTxtHi, [3, 3], false);

    // ---- x labels ----
    ctx.fillStyle = axCol;
    const ticks = Math.min(6, count || 6);
    for (let k = 0; k < ticks; k++) {
      const i = Math.round(((count || 1) - 1) * k / (ticks - 1 || 1));
      const lbl = (opts.dates && opts.dates[i] != null) ? (opts.rawX ? String(opts.dates[i]) : String(opts.dates[i]).slice(2, 10)) : "";
      const w = ctx.measureText(lbl).width;
      ctx.fillText(lbl, Math.min(W - pad.r - w, Math.max(pad.l, xs(i) - w / 2)), H - 4);
    }

    return { W, H, pad, count, dates: opts.dates, xs, ys, series, lo, hi };
  }

  function toRgba(c, a) {
    if (c[0] === "#") { const n = parseInt(c.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; }
    return c.replace("rgb(", "rgba(").replace(")", "," + a + ")");
  }

  function areaStrip(canvas, values, colorVar, opts) {
    const col = cssColor("var(" + colorVar + ")");
    return lineChart(canvas, [{ color: col, values, width: 1.1, fill: toRgba(col, .20) },],
      Object.assign({ noBaseline: true, decimals: 1 }, opts));
  }

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---- Draggable workspace gutters (decision column width + chart/blotter row split) ---- */
  function makeResizable(ws) {
    if (!ws || !window.matchMedia("(min-width:1180px)").matches) return;
    ws.style.position = "relative";
    let colw = clamp(+(PREF.get("wscol", 360)) || 360, 280, 640);
    let rowf = clamp(+(PREF.get("wsrow", 0.6078)) || 0.6078, 0.4, 0.8);
    const gv = el("div", { class: "gut gut-v", title: "拖动调整决策列宽" });
    const gh = el("div", { class: "gut gut-h", title: "拖动调整净值/账本高度" });
    ws.appendChild(gv); ws.appendChild(gh);
    function apply() {
      ws.style.gridTemplateColumns = `minmax(0, 1fr) ${colw}px`;
      ws.style.gridTemplateRows = `${rowf}fr ${1 - rowf}fr`;
      const w = ws.clientWidth, h = ws.clientHeight;
      gv.style.left = (w - colw) + "px"; gv.style.top = "0"; gv.style.height = h + "px";
      gh.style.top = (h * rowf) + "px"; gh.style.left = "0"; gh.style.width = (w - colw) + "px";
    }
    function drag(axis) {
      return e => {
        e.preventDefault();
        const r = ws.getBoundingClientRect();
        const move = ev => {
          if (axis === "v") colw = clamp(r.right - ev.clientX, 280, 640);
          else rowf = clamp((ev.clientY - r.top) / (r.height || 1), 0.4, 0.8);
          apply();
        };
        const up = () => {
          window.removeEventListener("pointermove", move); window.removeEventListener("pointerup", up);
          PREF.set("wscol", colw); PREF.set("wsrow", rowf); document.body.style.cursor = "";
        };
        window.addEventListener("pointermove", move); window.addEventListener("pointerup", up);
      };
    }
    gv.addEventListener("pointerdown", drag("v"));
    gh.addEventListener("pointerdown", drag("h"));
    requestAnimationFrame(apply);
    apply();
  }

   /* ================= Renderers ================= */
   const RENDER = {};

   /* ---- 大跌日UI预警 (R9-A12) ----
      从 B.states 提取 crisis + bear 日期，
      渲染可点击预警条：点击跳转到对应决策日。 */
   function renderCrashAlert(body, dayList, dayByDate, dateIdx, todayDate, setFocus) {
     const states = B.states || {};
     const sDates = states.dates || [];
     const sStates = states.states || [];
     // 收集最近 60 日内的 crisis + bear 日期
     const alertDates = [];
     const cutoff = Math.max(0, sDates.length - 60);
     for (let i = cutoff; i < sDates.length; i++) {
       const s = sStates[i];
       if (s === 'crisis' || s === 'bear') alertDates.push({ date: sDates[i], state: s });
     }
     // 去重（dayList 中的 bear/crisis 日期可能已存在于 states 中）
     const seen = new Set();
     const unique = [];
     alertDates.forEach(d => { if (!seen.has(d.date)) { seen.add(d.date); unique.push(d); } });
     // 取最近 30 个
     const recent = unique.slice(-30);
     const root = el("section", { class: "panel crash-alert" });
     const hd = el("div", { class: "p-hd" });
     hd.appendChild(el("h3", {}, "大跌预警"));
      if (recent.length) hd.appendChild(el("span", { class: "meta" }, recent.length + " 个预警日（近60日）"));
      hd.appendChild(el("span", { class: "meta" }, "历史分布回放 · 非预测"));
      root.appendChild(hd);
      const bd = el("div", { class: "p-bd crash-bd" });
      if (!recent.length) {
       bd.appendChild(el("div", { class: "empty" }, "近60日无大跌预警"));
     } else {
       recent.forEach(d => {
         const day = dayByDate[d.date] || {};
         const isCrisis = d.state === 'crisis';
         const row = el("div", { class: "crash-row " + (isCrisis ? "crisis" : "bear"), title: d.date + " · " + (STATE_CN[d.state] || d.state) });
         row.appendChild(el("span", { class: "crash-date mono" }, d.date.slice(5)));
         row.appendChild(el("span", { class: "chip " + (isCrisis ? "crisis" : "bear") }, STATE_CN[d.state] || d.state));
         if (day.consensus != null) row.appendChild(el("span", { class: "crash-cons" }, "共识 " + (+day.consensus).toFixed(3)));
         if (day.position_w != null) row.appendChild(el("span", { class: "crash-pos" }, ((+day.position_w) * 100).toFixed(0) + "%"));
         row.onclick = () => { if (dateIdx[d.date] != null) setFocus(dateIdx[d.date]); };
         bd.appendChild(row);
       });
     }
      root.appendChild(bd);
      return { root };
    }

    /* ---- WORKSPACE · 行情 + 决策一体（可切换决策日 / 市场状态游标） ---- */
   let wsApi = null;   // keyboard hooks into the live workspace instance

  RENDER.workspace = function (body, meta) {
    const dates = (B.curves?.master_R12?.dates) || [];
    const count = dates.length;
    const dateIdx = {}; dates.forEach((d, i) => dateIdx[d] = i);
    const p = B.paper_day || {}, lv = B.live_run || {};
    const dayList = (B.days || []).slice();
    const dayByDate = {}; dayList.forEach(d => dayByDate[d.date] = d);
    const _dayIdxRaw = dayList.map(d => dateIdx[d.date]);
      const _dayIdxSkipped = _dayIdxRaw.length - _dayIdxRaw.filter(i => i != null).length;
      if (_dayIdxSkipped > 0) console.warn("[K3] ??? " + _dayIdxSkipped + " ???????, ???");
      const dayIdxs = dayList.map(d => dateIdx[d.date]).filter(i => i != null).sort((a, b) => a - b);
    const todayDate = (dayList.at(-1) || {}).date;
    const perf = B.perf?.strategies?.master_R12 || {};
    const lastDay = dayList.at(-1) || {};

    let focusIdx = dateIdx[todayDate] != null ? dateIdx[todayDate] : count - 1;

    // ---- Chart pane ----
    const chartPanel = panel(null, "chart", [
      el("h3", {}, (lv.etf_symbol || "510300.SH")),
      el("span", { class: "meta" }, (B.perf?.window?.start || "") + " → " + (B.perf?.window?.end || "")),
    ]);
    const cbd = chartPanel.bd;
    cbd.style.cssText = "display:flex;flex-direction:column;min-height:0;overflow:hidden";

    // decision-day scrubber (the "market optionality" control)
    const scrub = el("div", { class: "scrub" });
    const mv = (d) => { const pos = dayIdxs.indexOf(focusIdx); const np = Math.max(0, Math.min(dayIdxs.length - 1, (pos < 0 ? dayIdxs.length - 1 : pos) + d)); setFocus(dayIdxs[np]); };
    const prev = el("button", { class: "btn sm ghost", title: "上一决策日 (k / ←)" }, "◀");
    const next = el("button", { class: "btn sm ghost", title: "下一决策日 (j / →)" }, "▶");
    prev.onclick = () => mv(-1); next.onclick = () => mv(1);
    const daySel = el("select", { class: "scrub-sel", title: "选择决策日 / 市场状态" });
    dayList.slice().reverse().forEach(d => daySel.appendChild(el("option", { value: d.date }, d.date + " · " + (STATE_CN[d.state] || d.state))));
    const todayBtn = el("button", { class: "btn sm" }, "回到今日");
    todayBtn.onclick = () => setFocus(dateIdx[todayDate] != null ? dateIdx[todayDate] : count - 1);
    const scrubState = el("span", { class: "scrub-state" });
    scrub.appendChild(prev); scrub.appendChild(daySel); scrub.appendChild(next);
    scrub.appendChild(scrubState); scrub.appendChild(el("span", { class: "grow" })); scrub.appendChild(todayBtn);
    cbd.appendChild(scrub);

    // legend / series toggles + provenance overlay
    const seriesMap = [
      { key: "master_R12", label: "R12 净值", color: "var(--c1)", on: true,  width: 2.2 },
      { key: "buy_hold",   label: "买入持有", color: "var(--txt-mute)", on: true, width: 1.1 },
      { key: "vol_target", label: "vol_target", color: "var(--c2)", on: false },
      { key: "master_R72", label: "国债B&H", color: "var(--c4)", on: false },
    ];
    const enabled = new Set(seriesMap.filter(s => s.on).map(s => s.key));

    const priceWrap = el("div", { class: "chart" });
    priceWrap.style.cssText = "position:relative;flex:1 1 auto;min-height:150px;height:auto";
    const pc = el("canvas"); priceWrap.appendChild(pc);
    const tip = el("div", { class: "tooltip" }); priceWrap.appendChild(tip);

    const legend = el("div", { class: "chart-bar" });
    const regKey = [["bull", "--bull"], ["bear", "--bear"], ["range", "--range"], ["crisis", "--crisis"]]
      .map(([k, cv]) => el("span", { class: "muted", style: "display:inline-flex;align-items:center;gap:5px" },
        el("i", { style: "width:10px;height:8px;border-radius:2px;background:var(" + cv + ");opacity:.8" }), STATE_CN[k]));
    legend.appendChild(el("span", { class: "muted", style: "letter-spacing:.04em" }, "状态带"));
    regKey.forEach(n => legend.appendChild(n));
    legend.appendChild(el("span", { style: "width:1px;height:14px;background:var(--line);margin:0 2px" }));
    seriesMap.forEach(s => {
      const b = el("button", { class: "btn sm " + (enabled.has(s.key) ? "primary" : "ghost") },
        el("span", { class: "swatch", style: "background:" + s.color }), s.label);
      b.onclick = () => {
        if (enabled.has(s.key)) enabled.delete(s.key); else enabled.add(s.key);
        b.classList.toggle("primary", enabled.has(s.key));
        b.classList.toggle("ghost", !enabled.has(s.key));
        draw();
      };
      legend.appendChild(b);
    });
    // provenance badges derived from freshness + live data source
    const provGroup = el("span", { class: "prov-group" });
    const provSeen = new Set();
    (p.freshness || []).forEach(f => { if (!provSeen.has(f.source)) { provSeen.add(f.source); provGroup.appendChild(provBadge(f.key + ":" + f.source)); } });
    if (!provSeen.has(lv.data_source) && lv.data_source) provGroup.appendChild(provBadge("live:" + lv.data_source));
    legend.appendChild(provGroup);

    // drawdown + position strips
    const ddWrap = el("div", { class: "uw" }); const ddCv = el("canvas"); ddWrap.appendChild(ddCv);
    ddWrap.appendChild(el("div", { class: "tag" }, "回撤 underwater · R12"));
    const posWrap = el("div", { class: "uw" }); posWrap.style.borderTop = "1px solid var(--line)"; const posCv = el("canvas"); posWrap.appendChild(posCv);
    posWrap.appendChild(el("div", { class: "tag" }, "目标仓位带 · 近 90 决策日"));

    cbd.appendChild(legend);
    cbd.appendChild(priceWrap);
    cbd.appendChild(ddWrap);
    cbd.appendChild(posWrap);
    body.appendChild(chartPanel.root);

    // ---- 大跌日UI预警 (R9-A12) ----
    const crisisPanel = renderCrashAlert(body, dayList, dayByDate, dateIdx, todayDate, setFocus);
    body.appendChild(crisisPanel.root);

    // ---- 操作简报 (SIM, 只读解读：全字段取自bundle真数, 不编数不下单) ----
    (function renderBrief() {
      const pd = B.paper_day || {}, ex = B.execution || {};
      const bk = ex.breakers_J || ex.breakers || {}, pm = ex.paper_mode || {};
      const today = dayByDate[todayDate] || {}, pos = ex.positions || [];
      const cons = today.consensus == null ? null : +today.consensus;
      let adv;
      if (today.risk_halt) adv = "不动作（熔断日只观察）";
      else if (pm.active) adv = "不新开（回纸面保护中，连亏" + (pm.streak ?? "—") + "≥5）";
      else if (pos.length) adv = "持有" + pos.length + "笔，止损位看执行台";
      else if (pd.in_pool) adv = "出现入池信号（SIM不下单），待开盘价确认";
      else adv = "观望（" + (STATE_CN[today.state] || today.state || "—") + "，无信号）";
      const root = el("section", { class: "panel brief" });
      const hd = el("div", { class: "p-hd" });
      hd.appendChild(el("h3", {}, "操作简报"));
      hd.appendChild(el("span", { class: "meta" }, "SIM · 只读解读 · 非投资建议"));
      root.appendChild(hd);
      const bd = el("div", { class: "p-bd" });
      bd.appendChild(field("信号", pd.gate ? ("MA200" + (pd.gate.above ? "上" : "下") + " · " + (pd.action || "—")) : "—"));
      bd.appendChild(field("仓位", pos.length ? pos.map(p => (p.symbol || "—") + " " + (+p.qty || 0).toLocaleString()).join(" / ") : "空仓"));
      bd.appendChild(field("共识", cons == null ? "—（弃权）" : cons.toFixed(3) + (today.consensus_shadow ? " · 影子" : "")));
      bd.appendChild(field("熔断", (today.risk_halt ? "HALT" : "通过") + " · 日" + fmtPct(bk.day_move, 2) + " 周" + fmtPct(bk.week_move, 2)));
      bd.appendChild(field("相关/停车", "corr tier" + (ex.corr?.tier ?? "—") + " · 停车" + (ex.park?.notional != null ? "¥" + money(ex.park.notional) : "—")));
      bd.appendChild(field("建议", adv));
      root.appendChild(bd);
      body.appendChild(root);
    })();

    // ---- 建议v2 (SIM投研解读器: 信号解读/归因/风险翻译/情景推演; 全取bundle真数, 找不到源就"—";
    //   禁品种选择与买卖时机指令, 禁"必涨稳赚"类表述) ----
    (function renderAdvice2() {
      const pd = B.paper_day || {}, ex = B.execution || {}, pf = B.perf || {};
      const R12 = (pf.strategies || {}).master_R12 || {}, ATT = R12.attribution || {};
      const today = dayByDate[todayDate] || {}, pos = ex.positions || [];
      const root = el("section", { class: "panel advice" });
      const hd = el("div", { class: "p-hd" });
      hd.appendChild(el("h3", {}, "操作建议"));
      hd.appendChild(el("span", { class: "meta" }, "SIM · 投研解读 · 非投资建议"));
      root.appendChild(hd);
      const bd = el("div", { class: "p-bd" });
      bd.appendChild(field("信号解读",
        (pd.gate ? ("MA200" + (pd.gate.above ? "上" : "下")) : "—") + " · " + (pd.in_pool ? "在池" : "池外") +
        " · " + (pd.action || "—") + " · 挂单" + ((pd.orders || []).length) + "笔"));
      bd.appendChild(field("归因",
        "R12 CAGR" + fmtPct(R12.cagr, 1) + " · beta" + fmtNum(ATT.beta, 2) +
        " · alpha" + fmtPct(ATT.alpha_cagr, 1) + " · R²" + fmtNum(ATT.r2, 2)));
      bd.appendChild(field("风险翻译",
        (R12.mdd == null ? "回撤—" : ("MDD" + fmtPct(R12.mdd, 1) + "→每100万最多亏" + Math.round(-R12.mdd * 100) + "万")) +
        " · 熔断" + (today.risk_halt ? "HALT" : "通过")));
      if (pos.length) {
        const sc = pos.map(p => {
          const px = +p.current || +p.entry || 0, q = +p.qty || 0;
          if (!px || !q) return (p.symbol || "—") + " 价格缺失不推演";
          const y = Math.round(q * px * 0.02);
          return (p.symbol || "—") + " ±2%→" + (y >= 0 ? "+" : "−") + "¥" + Math.abs(y).toLocaleString();
        }).join(" / ");
        bd.appendChild(field("情景推演", sc + "（确定性数学，非预测）"));
      } else {
        bd.appendChild(field("情景推演", "空仓无推演标的；下次入池条件：收盘站上MA200且斜率向上"));
      }
      root.appendChild(bd);
      body.appendChild(root);
    })();

    const _ledgerTotal = (B.ledger || []).length;
      const markers = (B.ledger || []).filter(r => r.status === "filled" && dateIdx[r.date] != null)
      .map(r => ({ i: dateIdx[r.date], dir: r.side === "BUY" ? "buy" : "sell", date: r.date,
        color: cssColor("var(--" + (r.side === "BUY" ? "up" : "down") + ")") }));
      if (_ledgerTotal > markers.length) console.warn("[K2] ?? " + (_ledgerTotal - markers.length) + " ???????, ???");
      const kDrop = _ledgerTotal - markers.length, dDrop = dayList.length - dayIdxs.length;
      if (kDrop > 0 || dDrop > 0) legend.appendChild(el("span", { class: "muted", style: "margin-left:8px" }, "K2成交丢弃" + kDrop + " · K3决策日丢弃" + dDrop));

    let mPrice = null;
    function draw(hoverIdx) {
      const cols = {
        bull:   toRgba(cssColor("var(--bull)"), .12),
        bear:   toRgba(cssColor("var(--bear)"), .12),
        range:  toRgba(cssColor("var(--range)"), .09),
        crisis: toRgba(cssColor("var(--crisis)"), .14),
      };
      const enSeries = seriesMap.filter(s => enabled.has(s.key)).map(s => ({
        color: cssColor(s.color), values: B.curves?.[s.key]?.nav || [], width: s.width || 1.5 }));
      mPrice = lineChart(pc, enSeries, {
        count, dates, decimals: 2,
        bands: { labels: B.states?.states || [], colors: cols },
        markers, focus: focusIdx, crosshair: hoverIdx,
      });
      const nav = B.curves?.master_R12?.nav || [];
      let peak = 0; const dd = nav.map(v => { if (v == null || isNaN(v)) return null; peak = Math.max(peak, v); return (v / peak - 1) * 100; });
      const ddMin = dd.reduce((m, v) => (v == null || isNaN(v)) ? m : Math.min(m, v * 1.1), -1);
      areaStrip(ddCv, dd, "down", { count, dates, ymin: ddMin, ymax: 0, focus: focusIdx, crosshair: hoverIdx });
      const pos = new Array(count).fill(null);
      dayList.forEach(d => { if (dateIdx[d.date] != null) pos[dateIdx[d.date]] = (+d.position_w) * 100; });
      areaStrip(posCv, pos, "accent", { count, dates, ymin: 0, ymax: 100, decimals: 0, focus: focusIdx, crosshair: hoverIdx });
      if (!pos.some(v => v != null && !isNaN(v))) posWrap.appendChild(el("div", { class: "empty" }, "暂无仓位数据（该日无净共识，不编数）"));
    }

    // shared crosshair: one handler drives all three strips + aligned tooltip
    function idxFromEvent(e, canvas) {
      if (!mPrice) return null;
      const r = canvas.getBoundingClientRect();
      const { pad, count: cnt, W } = mPrice;
      let i = Math.round((e.clientX - r.left - pad.l) / ((W - pad.l - pad.r) || 1) * (cnt - 1));
      return Math.max(0, Math.min(cnt - 1, i));
    }
    function nearestDayIdx(i) {
      if (!dayIdxs.length) return focusIdx;
      let best = dayIdxs[0];
      for (const di of dayIdxs) if (Math.abs(di - i) < Math.abs(best - i)) best = di;
      return best;
    }
    function onMove(e) {
      const i = idxFromEvent(e, pc); if (i == null) return;
      draw(i);
      const lines = [dates[i] || ""];
      seriesMap.filter(s => enabled.has(s.key)).forEach(s => {
        lines.push(s.label + "  " + fmtNum(B.curves?.[s.key]?.nav?.[i], 3));
      });
      let peak = 0; for (let k = 0; k <= i; k++) peak = Math.max(peak, (B.curves?.master_R12?.nav || [])[k] || 0);
      const nv = (B.curves?.master_R12?.nav || [])[i];
      if (nv != null) lines.push("回撤  " + ((nv / peak - 1) * 100).toFixed(1) + "%");
      const d = dayByDate[dates[i]];
      if (d) lines.push("目标仓位  " + (d.position_w == null ? "—" : ((+d.position_w) * 100).toFixed(0) + "%") + " · 共识 " + (d.consensus == null ? "—" : (+d.consensus).toFixed(3)));
      const stt = (B.states?.states || [])[i];
      if (stt) lines.push("状态  " + (STATE_CN[stt] || stt));
      if (d) lines.push("点击选中该决策日");
      tip.textContent = lines.join("\n");
      tip.classList.add("on");
      const r = pc.getBoundingClientRect();
      const mx = e.clientX - r.left;
      tip.style.left = Math.min(r.width - (tip.offsetWidth || 150) - 6, Math.max(6, mx + 12)) + "px";
      tip.style.top = "8px";
    }
    function onClick(e) {
      const i = idxFromEvent(e, pc); if (i == null) return;
      const m = markers.find(mm => Math.abs(mm.i - i) <= 2);
      setFocus(m && dateIdx[m.date] != null ? dateIdx[m.date] : nearestDayIdx(i));
    }
    const stackMove = e => onMove(e);
    [priceWrap, ddWrap, posWrap].forEach(w => w.addEventListener("mousemove", stackMove));
    [priceWrap, ddWrap, posWrap].forEach(w => w.addEventListener("mouseleave", () => { tip.classList.remove("on"); draw(); }));
    [priceWrap, ddWrap, posWrap].forEach(w => w.addEventListener("click", onClick));
    priceWrap.style.cursor = "crosshair"; ddWrap.style.cursor = "crosshair"; posWrap.style.cursor = "crosshair";

    // ---- Decision pane (right column) — repaints on focus change ----
    const dec = panel("决策", "decision", [el("span", { class: "meta dec-scope" }, "")]);
    dec.bd.style.padding = "var(--s3)";
    dec.bd.style.display = "grid"; dec.bd.style.gap = "var(--s3)"; dec.bd.style.alignContent = "start";

    function paintDecision(day) {
      dec.bd.innerHTML = "";
      const isToday = day.date === todayDate;
      dec.hd.querySelector(".dec-scope").textContent = (day.decision_id || "—") + (isToday ? " · 今日" : " · 查看");
      const chain = day.chain || {};
      const cons = day.consensus == null ? null : +day.consensus, posW = day.position_w == null ? null : +day.position_w;

      // gauge + target exposure
      const gauge = el("div", { class: "gauge" });
      gauge.appendChild(el("div", { class: "mid" }));
      gauge.appendChild(el("div", { class: "pin", style: "left:" + (cons == null ? 50 : Math.max(1, Math.min(99, (cons + 1) / 2 * 100))) + "%" + (cons == null ? ";display:none" : ""), title: cons == null ? "无共识数据（该日未产出净共识）" : "共识" }));
      gauge.appendChild(el("div", { class: "sc" }, el("span", {}, "-1"), el("span", {}, "空"), el("span", {}, "+1 多")));
      const decHead = el("div", {},
        el("div", { class: "label", style: "display:flex;align-items:center;gap:8px;font-family:var(--mono);font-size:var(--fs-micro);text-transform:uppercase;letter-spacing:.04em;color:var(--txt-mute)" },
          (isToday ? "今日暴露 · " : "查看日 · ") + day.date, stateChip(day.state),
          day.risk_halt ? el("span", { class: "chip fail" }, "HALT") : null),
        el("div", { style: "display:flex;align-items:baseline;gap:10px;margin-top:4px" },
          el("span", { class: "num", style: "font-size:30px;font-weight:600;color:var(--txt-hi);line-height:1" }, (posW == null ? "—" : (posW * 100).toFixed(0) + "%")),
          el("span", { class: "muted" }, "共识 " + (cons == null ? "—" : cons.toFixed(3)) + " · conf " + fmtNum(day.avg_conf, 2))),
        gauge);
      dec.bd.appendChild(decHead);

      // order ticket (today only) vs historical record
      if (isToday) {
        const o = (p.orders || [])[0];
        const ticket = el("div", { class: "signal", style: "padding:var(--s3)" });
        ticket.appendChild(el("div", {}, el("span", { class: "chip " + (o && o.side === "BUY" ? "up" : "down") }, (o?.side || "HOLD")),
          el("span", { class: "muted", style: "margin-left:8px" }, o ? o.symbol : "目标仓位已达成 · 无挂单")));
        if (o) ticket.appendChild(el("div", { style: "margin-top:8px" },
          field("数量", o.qty.toLocaleString()), field("限价", fmtNum(o.limit_price, 3)),
          field("名义额", "¥" + fmtNum(o.est_notional, 0)), field("执行", p.execute_hint_date || "T+1")));
        dec.bd.appendChild(ticket);
      } else {
        const rec = el("div", { class: "signal", style: "padding:var(--s3)" });
        rec.appendChild(el("div", { class: "muted", style: "font-size:var(--fs-xs)" }, "历史决策日 · 委托/新鲜度为今日快照，此处展示该日记录"));
        rec.appendChild(el("div", { style: "margin-top:8px" },
          field("轮数", (day.rounds_used || day.rounds) == null ? "—" : (day.rounds_used || day.rounds) + " 轮"),
          field("共识→暴露", day.consensus == null || day.position_w == null ? "—（无净共识数据）" : (+day.consensus).toFixed(3) + " → " + ((+day.position_w) * 100).toFixed(0) + "%"),
          field("参与大师", day.roster == null ? "—" : day.roster.length + " 位"),
          field("decision_id", day.decision_id || "—")));
        dec.bd.appendChild(rec);
      }

      // risk gates (count varies by data, was hardcoded "three")
      const gatesWrap = el("div", { class: "stack" });
      gatesWrap.appendChild(el("div", { class: "dw-h" }, "风险闸（" + (chain.risk_gates || []).length + "道）"));
      (chain.risk_gates || []).forEach(g => {
        const k = el("div", { class: "gate", "data-pass": String(!!g.pass), style: "padding:8px var(--s3)" });
        k.appendChild(el("div", { style: "display:flex;align-items:center;gap:8px" },
          el("span", { class: "name" }, g.name),
          el("span", { class: "result " + (g.pass ? "pass" : "fail"), style: "font-size:var(--fs-sm);margin:0 0 0 auto" }, g.pass ? "PASS" : "FAIL")));
        k.appendChild(el("div", { class: "reason" }, g.detail));
        gatesWrap.appendChild(k);
      });
      dec.bd.appendChild(gatesWrap);

      // council contribution mini
      const contrib = el("div", {});
      contrib.appendChild(el("div", { class: "dw-h", style: "margin-bottom:6px" }, "共识贡献 · Top"));
      const top = (day.nonzero_views_top8 || []).slice(0, 6);
      const totAbs = (day.views || []).reduce((s, v) => s + Math.abs(v.weight || 0), 0) || 1;
      top.forEach(v => {
        const row = el("div", { class: "speech", "data-stance": v.stance, style: "cursor:pointer;grid-template-columns:92px 1fr auto" });
        row.appendChild(el("div", { class: "who" }, v.guru.split(" · ")[0]));
        row.appendChild(el("div", { class: "stance" }, el("span", { class: "chip " + stanceChip(v.stance) }, STANCE_CN[v.stance]),
          el("span", { class: "muted", style: "margin-left:6px" }, "权重 " + (+v.weight).toFixed(2))));
        row.appendChild(el("div", { class: "conf" }, "conf " + (+v.conf).toFixed(2)));
        row.onclick = () => openMasterDetail(v, Math.abs(v.weight || 0) / totAbs);
        contrib.appendChild(row);
      });
      if (!top.length) contrib.appendChild(el("div", { class: "empty" }, "该日无非零观点"));
      dec.bd.appendChild(contrib);

      // freshness (today only)
      if (isToday && (p.freshness || []).length) {
        const fr = el("div", {});
        fr.appendChild(el("div", { class: "dw-h", style: "margin-bottom:6px" }, "数据新鲜度"));
        const frl = el("div", { class: "fresh" });
        p.freshness.forEach(x => frl.appendChild(el("div", { class: "frow" },
          el("span", { class: "k" }, x.key), provBadge(x.source),
          el("span", { style: "color:" + (x.age_days <= 1 ? "var(--txt-dim)" : x.age_days <= 3 ? "var(--range)" : "var(--crisis)") + ";font-family:var(--mono);font-size:var(--fs-xs)" }, x.age_days + "d"))));
        fr.appendChild(frl);
        dec.bd.appendChild(fr);
      }

      // replay link
      const rp = el("button", { class: "btn sm ghost", style: "justify-self:start" }, "≡ 在思维链路查看 " + day.date);
      rp.onclick = () => { go("chain"); setTimeout(() => { const s = $("#chain-day"); if (s) { s.value = day.date; s.dispatchEvent(new Event("change")); } }, 80); };
      dec.bd.appendChild(rp);
    }

    function setFocus(i) {
      if (i == null) return;
      focusIdx = i;
      const day = dayByDate[dates[i]] || lastDay;
      daySel.value = day.date;
      scrubState.innerHTML = "";
      scrubState.appendChild(stateChip(day.state));
      scrubState.appendChild(el("span", { class: "muted", style: "margin-left:8px" }, "共识 " + (day.consensus == null ? "—" : (+day.consensus).toFixed(3)) + " · 仓位 " + (day.position_w == null ? "—" : ((+day.position_w) * 100).toFixed(0) + "%")));
      paintDecision(day);
      setHeroMeta(meta, [
        ["查看日", day.date + (day.date === todayDate ? " (今日)" : "")],
        ["状态", STATE_CN[day.state] || day.state],
        ["共识", day.consensus == null ? "—" : (+day.consensus).toFixed(3)],
        ["目标暴露", day.position_w == null ? "—" : ((+day.position_w) * 100).toFixed(0) + "%"],
      ]);
      draw();
    }
    daySel.onchange = () => { if (dateIdx[daySel.value] != null) setFocus(dateIdx[daySel.value]); };

    body.appendChild(dec.root);

    // ---- Bottom blotter (tabs: 挂单 / 成交 / 持仓) ----
    const blot = panel("账本", "blotter");
    const tabs = el("div", { class: "tabs" });
    const tabsBody = el("div", { class: "p-bd" });
    tabsBody.style.padding = "0";
    let tab = "orders";
    const tabDefs = [["orders", "挂单"], ["fills", "成交"], ["positions", "持仓"]];
    function paintTabs() { $$("button", tabs).forEach((b, i) => b.classList.toggle("on", tabDefs[i][0] === tab)); }
    function renderTab() {
      tabsBody.innerHTML = "";
      if (tab === "orders") {
        const rows = p.orders || [];
        if (!rows.length) { tabsBody.appendChild(el("div", { class: "empty" }, "无挂单 · 目标仓位已达成（T+1）")); paintTabs(); return; }
        const t = el("table", { class: "dt" });
        t.appendChild(el("thead", {}, el("tr", {}, el("th", {}, "标的"), el("th", {}, "方向"), el("th", { class: "num" }, "数量"), el("th", { class: "num" }, "限价"), el("th", { class: "num" }, "名义额"), el("th", {}, "备注"), el("th", {}, "溯源"))));
        const tb = el("tbody");
        rows.forEach(r => tb.appendChild(el("tr", {},
          el("td", { class: "mono" }, r.symbol),
          el("td", {}, el("span", { class: "chip " + (r.side === "BUY" ? "up" : "down") }, r.side)),
          el("td", { class: "num" }, r.qty.toLocaleString()),
          el("td", { class: "num" }, fmtNum(r.limit_price, 3)),
          el("td", { class: "num" }, "¥" + fmtNum(r.est_notional, 0)),
          el("td", { class: "muted" }, r.note),
          el("td", {}, provBadge("real:tencent")))));
        t.appendChild(tb); tabsBody.appendChild(t);
      } else if (tab === "fills") {
        tabsBody.appendChild(ledgerTable((B.ledger || []).filter(r => r.status === "filled").slice(0, 40)));
      } else {
        const rows = dayList.slice(-14).reverse();
        const t = el("table", { class: "dt" });
        t.appendChild(el("thead", {}, el("tr", {},
          el("th", {}, "决策日"), el("th", {}, "状态"), el("th", { class: "num" }, "共识"),
          el("th", { class: "num" }, "置信"), el("th", { class: "num" }, "目标暴露"), el("th", {}, "风控"))));
        const tb = el("tbody");
        rows.forEach(d => {
          const tr = el("tr", { class: "click", tabindex: "0", "data-focus": d.date });
          if (d.date === dates[focusIdx]) tr.style.background = "var(--accent-dim)";
          tr.appendChild(el("td", { class: "mono" }, d.date));
          tr.appendChild(el("td", {}, stateChip(d.state)));
          tr.appendChild(el("td", { class: "num" }, d.consensus == null ? "—" : (+d.consensus).toFixed(3)));
          tr.appendChild(el("td", { class: "num" }, d.avg_conf == null ? "—" : (+d.avg_conf).toFixed(2)));
          tr.appendChild(el("td", { class: "num" }, d.position_w == null ? "—" : ((+d.position_w) * 100).toFixed(0) + "%"));
          tr.appendChild(el("td", {}, d.risk_halt == null ? el("span", { class: "muted" }, "—") : el("span", { class: "chip " + (d.risk_halt ? "fail" : "pass") }, d.risk_halt ? "HALT" : "通过")));
          const pick = () => { if (dateIdx[d.date] != null) setFocus(dateIdx[d.date]); };
          tr.addEventListener("click", pick);
          tr.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); pick(); } });
          tb.appendChild(tr);
        });
        t.appendChild(tb);
        tabsBody.appendChild(el("div", { class: "muted", style: "padding:6px var(--s3)" }, "契约字段为目标暴露（state→position 映射结果），非逐标的持仓；点行选中该决策日。"));
        tabsBody.appendChild(t);
      }
      paintTabs();
    }
    tabDefs.forEach(([k, lbl]) => {
      const b = el("button", {}, lbl);
      b.onclick = () => { tab = k; renderTab(); };
      tabs.appendChild(b);
    });
    blot.hd.appendChild(tabs);
    blot.root.replaceChild(tabsBody, blot.bd);
    body.appendChild(blot.root);
    renderTab();

    // expose keyboard API + resizable gutters
    wsApi = {
      move: mv,
      today: () => setFocus(dateIdx[todayDate] != null ? dateIdx[todayDate] : count - 1),
      rerenderTabs: renderTab,
    };

    draw();                                   // synchronous first paint
    setFocus(focusIdx);                        // prime scrubber + decision pane
    makeResizable(chartPanel.root.parentElement);
    return { redraw: draw };
  };

  function openMasterDetail(v, contrib) {
    const sc = B.scoreboard?.[v.guru_id] || {};
    openDrawer(v.guru, (v.stance ? STANCE_CN[v.stance] : "") + " · 权重 " + (+v.weight).toFixed(2), body => {
      const kv = el("div", { class: "dw-kv" });
      [["当日立场", STANCE_CN[v.stance] || v.stance],
        ["置信度", (+v.conf).toFixed(2)],
        ["上涨概率 p↑", v.p_up == null ? "—" : (+v.p_up).toFixed(2)],
        ["决策权重", v.weight == null ? "—" : (+v.weight).toFixed(2)],
        ["对共识贡献", (contrib == null ? "—" : (contrib * 100).toFixed(1) + "%")],
        ["历史样本", (sc.n ?? "—") + ""],
        ["命中率", ((sc.hit_rate || 0) * 100).toFixed(1) + "%"],
        ["历史均置信", fmtNum(sc.avg_conf, 2)]].forEach(([k, val]) =>
        kv.appendChild(el("span", { class: "k" }, k), el("span", { class: "v" }, String(val))));
      body.appendChild(kv);
      body.appendChild(el("div", { class: "dw-h" }, "论据"));
      body.appendChild(el("div", { class: "dw-note" }, v.reason || "—"));
      body.appendChild(el("div", { class: "dw-note", style: "color:var(--txt-mute);margin-top:4px" }, "命中 = 观点方向与 20 日实际涨跌一致（scoreboard 契约）。"));
    });
  }

  /* ---- PERFORMANCE (净值与绩效 · 离线回测 / 多策略对照) ---- */
  RENDER.performance = function (sec, hero) {
    const S = B.perf?.strategies || {};
    const perf = S.master_R12 || {}, bh = S.buy_hold || {};
    const alpha = (perf.ret != null && bh.ret != null) ? perf.ret - bh.ret : null;
    heroMeta(hero, [
      ["窗口", (B.perf?.window?.start || "—") + " → " + (B.perf?.window?.end || "—")],
      ["交易日", (B.perf?.window?.trading_days || "?") + ""],
      ["基准", "买入持有 buy_hold"],
      ["数据源", B.meta?.data_source || B.live_run?.data_source || "—"],
    ]);

    const s1 = section(sec, "回测关键指标", "R12 主链路 · 同数据同费用同撮合 · 离线窗口");
    const grid = el("div", { class: "grid g4" });
    grid.appendChild(kpi("累计收益 R12", fmtPct(perf.ret, 1), {
      accent: "up", valueCls: perf.ret >= 0 ? "up" : "down", delta: "CAGR " + fmtPct(perf.cagr, 1), deltaCls: perf.cagr >= 0 ? "up" : "down" }));
    grid.appendChild(kpi("超额 vs 买入持有", fmtPct(alpha, 1), {
      accent: alpha >= 0 ? "up" : "down", valueCls: alpha >= 0 ? "up" : "down", foot: "基准 " + fmtPct(bh.ret, 1) }));
    grid.appendChild(kpi("Sharpe（年化）", fmtNum(perf.sharpe, 2), { accent: "violet", foot: "最大回撤 " + fmtPct(perf.mdd, 1) }));
    grid.appendChild(kpi("Calmar", fmtNum(perf.calmar, 2), { accent: "info", foot: "换手 " + fmtNum(perf.turnover, 2) + "×" }));
    s1.appendChild(grid);

    const s2 = section(sec, "净值曲线", "对照基准与消融策略");
    const row = el("div", { class: "grid g-2-1" });

    const eq = card("累计净值", (B.perf?.window?.trading_days || "?") + " 交易日", "flush");
    const chartWrap = el("div", { class: "chart" });
    const cv = el("canvas"); chartWrap.appendChild(cv);
    eq.b.appendChild(chartWrap);

    const seriesMap = [
      { key: "master_R12", label: "R12 主链路", color: "var(--c1)", on: true,  width: 2.2 },
      { key: "vol_target", label: "vol_target", color: "var(--c2)", on: true },
      { key: "buy_hold",   label: "买入持有",   color: "var(--txt-mute)", on: true, width: 1.2 },
      { key: "master_R72", label: "国债B&H",   color: "var(--c5)", on: false },
      { key: "ma_cross",   label: "MA 交叉",    color: "var(--c6)", on: false },
      { key: "momentum20", label: "动量 20",    color: "var(--c3)", on: false },
    ];
    const enabled = new Set(seriesMap.filter(s => s.on).map(s => s.key));

    function draw() {
      const series = seriesMap.filter(s => enabled.has(s.key)).map(s => ({
        color: cssColor(s.color), values: B.curves?.[s.key]?.nav || [], width: s.width || 1.6 }));
      lineChart(cv, series, { count: B.curves?.master_R12?.nav?.length || 0, dates: B.curves?.master_R12?.dates, decimals: 2 });
      drawUnderwater();
    }
    const uwWrap = el("div", { class: "uw" });
    const uwCv = el("canvas"); uwWrap.appendChild(uwCv);
    uwWrap.appendChild(el("div", { class: "tag" }, "回撤 underwater · R12"));
    function drawUnderwater() {
      const nav = B.curves?.master_R12?.nav || [];
      let peak = 0; const dd = nav.map(v => { peak = Math.max(peak, v); return v / peak - 1; });
      const col = cssColor("var(--down)");
      lineChart(uwCv, [{ color: col, values: dd, width: 1, fill: toRgba(col, .22) }],
        { count: nav.length, dates: B.curves?.master_R12?.dates, decimals: 2, noBaseline: true });
    }

    const legend = el("div", { class: "legend" });
    seriesMap.forEach(s => {
      const b = el("button", { class: "btn sm " + (enabled.has(s.key) ? "primary" : "ghost") },
        el("span", { class: "swatch", style: "background:" + s.color }), s.label);
      b.onclick = () => {
        if (enabled.has(s.key)) enabled.delete(s.key); else enabled.add(s.key);
        b.classList.toggle("primary", enabled.has(s.key));
        b.classList.toggle("ghost", !enabled.has(s.key));
        draw();
      };
      legend.appendChild(b);
    });
    eq.b.appendChild(legend);
    eq.b.appendChild(uwWrap);
    row.appendChild(eq.c);

    const sb = card("大师战绩榜", "观点兑现率", "");
    const mt = el("div", { class: "meter" });
    Object.entries(B.scoreboard || {}).sort((a, b) => b[1].hit_rate - a[1].hit_rate).forEach(([id, s], i) => {
      const m = (B.masters || []).find(x => x.id === id);
      mt.appendChild(meterRow(String(i + 1).padStart(2, "0") + " · " + (m?.name || id).split(" · ")[0],
        Math.round(s.hit_rate * 100), (s.hit_rate * 100).toFixed(1) + "%", (s.n || 0) < 30 ? "insufficient" : (s.hit_rate >= 0.6 ? "pass" : "")));
    });
    sb.b.appendChild(mt);
    sb.b.appendChild(el("div", { class: "muted", style: "margin-top:10px" }, "命中 = 观点方向与 20 日实际涨跌一致；n<30 样本不足不判（insufficient）"));
    row.appendChild(sb.c);
    s2.appendChild(row);

    const s3 = section(sec, "策略对照", "全策略同窗绩效 · R12 高亮 · 契约 perf.strategies（R12 为独立户口径见§8.8，执行以执行台为准）");
    const sc = card(null, null, "flush");
    const t = el("table", { class: "dt" });
    t.appendChild(el("thead", {}, el("tr", {},
      el("th", {}, "策略"), el("th", { class: "num" }, "累计"), el("th", { class: "num" }, "CAGR"),
      el("th", { class: "num" }, "Sharpe"), el("th", { class: "num" }, "最大回撤"),
      el("th", { class: "num" }, "Calmar"), el("th", { class: "num" }, "换手"))));
    const tb = el("tbody");
    const NAME = { buy_hold: "买入持有", ma_cross: "MA 交叉", momentum20: "动量 20",
      vol_target: "vol_target", master_R1: "黄金B&H", master_R12: "R12 主链路", master_R72: "国债B&H" };
    Object.entries(S).forEach(([k, v]) => {
      const tr = el("tr", { "data-state": null });
      if (k === "master_R12") tr.style.background = "var(--accent-dim)";
      tr.appendChild(el("td", {}, el("span", { class: "mono" }, NAME[k] || k), k === "master_R12" ? el("span", { class: "chip accent", style: "margin-left:6px" }, "主链路") : null));
      tr.appendChild(el("td", { class: "num " + (v.ret >= 0 ? "up" : "down") }, fmtPct(v.ret, 1)));
      tr.appendChild(el("td", { class: "num" }, fmtPct(v.cagr, 1)));
      tr.appendChild(el("td", { class: "num" }, fmtNum(v.sharpe, 2)));
      tr.appendChild(el("td", { class: "num" }, fmtPct(v.mdd, 1)));
      tr.appendChild(el("td", { class: "num" }, fmtNum(v.calmar, 2)));
      tr.appendChild(el("td", { class: "num" }, fmtNum(v.turnover, 2) + "×"));
      tb.appendChild(tr);
    });
    t.appendChild(tb); sc.b.appendChild(t);
    sc.b.appendChild(el("div", { class: "muted", style: "padding:10px var(--s5)" },
      "超额 = R12 累计 − 买入持有累计；消融口径见研究实验室，逐策略净值可在上方图例叠加对照。"));
    {
      const curveStart = k => { const a = B.curves?.[k]?.nav || [], d = B.curves?.[k]?.dates || []; const i = a.findIndex(x => x != null); return i >= 0 ? d[i] : null; };
      const w0 = B.perf?.window?.start || "";
      const late = Object.keys(S).map(k => [k, curveStart(k)]).filter(([, d]) => d && w0 && d > w0);
      if (late.length) sc.b.appendChild(el("div", { class: "muted", style: "padding:0 var(--s5) 10px" },
        "⚠ 样本期不一致：表头窗口取自 buy_hold（" + w0 + " 起）；" + late.map(([k, d]) => (NAME[k] || k) + " 实起 " + d).join("、") +
        " —— 同表横向比较请注意各策略样本长度不同。"));
    }
    s3.appendChild(sc.c);

    const s4 = section(sec, "月度收益热力图", "R12 月环比 · 色相跟随涨跌方向开关");
    const mp = card(null, null, "");
    mp.b.appendChild(monthlyHeatmap());
    s4.appendChild(mp.c);

    draw();   // synchronous first paint
    return { redraw: draw };
  };

  function monthlyHeatmap() {
    const nav = B.curves?.master_R12?.nav || [];
    const dates = B.curves?.master_R12?.dates || [];
    const byMonth = {};
    dates.forEach((d, i) => { byMonth[d.slice(0, 7)] = nav[i]; });
    const months = Object.keys(byMonth).sort();
    const rows = {}; let prev = null;
    months.forEach(m => {
      const y = m.slice(0, 4);
      const ret = prev == null ? null : byMonth[m] / prev - 1;
      (rows[y] = rows[y] || {})[+m.slice(5, 7)] = ret;
      prev = byMonth[m];
    });
    const years = Object.keys(rows).sort();
    const maxAbs = Math.max(0.06, ...years.flatMap(y => Object.values(rows[y])).filter(v => v != null).map(Math.abs));
    const grid = el("div", { class: "mheat" });
    grid.appendChild(el("div", {}));
    for (let m = 1; m <= 12; m++) grid.appendChild(el("div", { class: "h" }, m + "月"));
    const up = cssColor("var(--up)"), down = cssColor("var(--down)");
    years.forEach(y => {
      grid.appendChild(el("div", { class: "y" }, y));
      for (let m = 1; m <= 12; m++) {
        const v = rows[y][m];
        const cell = el("div", { class: "c" }, v == null ? "" : (v * 100).toFixed(1));
        if (v != null) {
          const t = Math.min(1, Math.abs(v) / maxAbs);
          cell.style.background = toRgba(v >= 0 ? up : down, 0.16 + t * 0.55);
          cell.style.color = t > 0.55 ? "#fff" : "";
        }
        grid.appendChild(cell);
      }
    });
    return grid;
  }

  /* 大师分歧热力图：14 大师 × days[].views 全部可用窗口（真数据）。
     注意：当前窗口内绝大多数日子 14 位大师全 flat —— 稀疏本身就是事实，如实画出、不补。 */
  function divergenceHeatmap() {
    const days = (B.days || []).filter(d => d.views && d.views.length);
    if (!days.length) return el("div", { class: "empty" }, "契约 days[].views 为空 —— 不画格、不编数");
    const last = days[days.length - 1].views;
    const ids = last.map(v => v.guru_id);
    const label = {}; last.forEach(v => label[v.guru_id] = (v.guru || v.guru_id).split(" · ")[0]);
    const byDay = days.map(d => { const m = {}; d.views.forEach(v => m[v.guru_id] = v); return m; });
    const up = cssColor("var(--up)"), down = cssColor("var(--down)");
    const grid = el("div", { class: "mheat", style: "grid-template-columns:70px repeat(" + days.length + ",1fr);gap:1px" });
    // 表头：仅在「有非中性表态」的列标日期（本窗口仅 2 天，不会互相挤压）
    grid.appendChild(el("div", { class: "h" }, ""));
    days.forEach(d => grid.appendChild(el("div", { class: "h", style: "overflow:visible;white-space:nowrap;font-size:9px" },
      d.views.some(v => v.stance !== "flat") ? d.date.slice(5) : "")));
    ids.forEach(id => {
      grid.appendChild(el("div", { class: "y", title: label[id] }, label[id]));
      days.forEach((d, i) => {
        const v = byDay[i][id];
        const c = el("div", { class: "c", style: "padding:0;height:11px;border-radius:1px" });
        if (v) {
          if (v.stance === "long" || v.stance === "short") {
            c.style.background = toRgba(v.stance === "long" ? up : down, 0.30 + Math.min(1, Math.abs(+v.conf)) * 0.60);
          }
          c.title = d.date + " · " + label[id] + " · " + v.stance + " · conf " + (+v.conf).toFixed(2) + " · " + (v.reason ?? v.rule ?? "—");
        }
        grid.appendChild(c);
      });
    });
    return grid;
  }

  /* ---- COUNCIL (推演图谱 · 多空天平 diverging ballot) ----
     Design idea, from a human's point of view: a committee decision is a
     roll-call, not a hairball. The old SVG version never rendered at all —
     el() used document.createElement, so every <circle>/<line>/<text> became
     an HTMLUnknownElement in the xhtml namespace (zero-size, invisible). This
     version is pure HTML/CSS (no namespace trap) and reads like a ballot:
     ONE ROW PER MASTER on a shared center spine. A bar grows toward the
     master's side (看多 right / 看空 left), its LENGTH ∝ conviction (conf) on
     one geometric scale so any two rows compare; color = stance; a top beam
     shows the 多/空 weight split and a bold ⚖ row shows the NET consensus on
     the same scale — a net bar far shorter than the member bars is the visual
     proof the committee is split. Rows sort bullish→bearish into a ladder. */
  RENDER.council = function (sec, hero) {
    const dayList = (B.days || []).slice(-30).reverse();
    const up = cssColor("var(--up)"), down = cssColor("var(--down)"),
          flatCol = cssColor("var(--flat)");
    const stanceTxt = st => STANCE_CN[st] || st;

    const s1 = section(sec, "多空天平", "每位大师一行、共用一条中轴 · 条向本方延伸(多→右 · 空→左)，长度∝置信度(同一尺度可直接比较) · 颜色=立场 · 名字后小字=历史命中率 · ⚖ 合力行=净共识(净条短于成员条即分歧) · dalio/bogle/steenbarger 全样本恒flat=常驻弃权（规则所致，非缺席）");
    const bar = el("div", { class: "toolbar" });
    bar.appendChild(el("label", {}, "决策日"));
    const sel = el("select", { id: "council-day" });
    dayList.forEach(d => sel.appendChild(el("option", { value: d.date }, d.date)));
    bar.appendChild(sel);
    const tally = el("div", { class: "progress" }, "");
    bar.appendChild(tally);
    s1.appendChild(bar);

    const c = card(null, null, "flush");
    const host = el("div", { class: "cf-bal" });
    c.b.appendChild(host);
    s1.appendChild(c.c);
    const detail = el("div", { class: "callout", style: "margin-top:var(--s5)" });
    s1.appendChild(detail);

    function render(day) {
      setHeroMeta(hero, [["决策日", day.date], ["发言者", (day.views || []).length + " 位"],
        ["状态", STATE_CN[day.state] || day.state], ["共识", day.consensus == null ? "—" : (+day.consensus).toFixed(3)]]);
      const views = (day.views || []).slice();
      const hasCons = day.consensus != null;
      const cons = hasCons ? +day.consensus : 0;
      const nL = views.filter(v => v.stance === "long").length;
      const nS = views.filter(v => v.stance === "short").length;
      const nF = views.filter(v => v.stance === "flat").length;
      const wL = views.reduce((s, v) => s + (v.stance === "long" ? Math.abs(v.weight || 0) : 0), 0);
      const wS = views.reduce((s, v) => s + (v.stance === "short" ? Math.abs(v.weight || 0) : 0), 0);
      const totAbs = views.reduce((s, v) => s + Math.abs(v.weight || 0), 0) || 1;
      const hasW = views.some(v => v.weight != null);
      const contribOf = v => (!hasW || v.stance === "flat") ? null : Math.abs(v.weight || 0) / totAbs;
      tally.innerHTML = "";
      if (!views.length) {
        // 聚合值（consensus）覆盖全样本，但逐位明细 views 仅载近 90 日 → 历史日有共识、无明细。
        // 不能显示「多 0 / 空 0 / 中 0」（会被读成「无人发言」），要如实说明。
        tally.appendChild(el("span", { class: "tg" }, el("span", { class: "muted" }, "该日无逐位明细（views 仅载近 90 日）")));
      } else {
        tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${up}` }, "多 " + nL)));
        tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${down}` }, "空 " + nS)));
        tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${flatCol}` }, "中 " + nF)));
      }
      tally.appendChild(el("span", { class: "tg" }, "共识" + (day.consensus_shadow ? "·影子 " : " "), hasCons ? el("b", { style: `color:${cons >= 0 ? up : down}` }, (cons >= 0 ? "+" : "") + cons.toFixed(3)) : el("b", {}, "—")));
      host.innerHTML = "";

      // ---- diverging cell: bar grows from the neutral spine toward the master's stance ----
      // length ∝ conviction (conf); a shared geometric scale so any two rows compare directly.
      function pull(strength, stance) {
        const s = clamp(strength, 0, 1);
        const side = stance === "long" ? "r" : stance === "short" ? "l" : "";
        const c = el("div", { class: "cf-cell" });
        if (side) c.appendChild(el("i", { class: "cf-bar " + stance + " " + side,
          style: `width:${(s * 50).toFixed(2)}%;opacity:${(0.5 + s * 0.5).toFixed(2)}` }));
        return c;
      }

      // ---- top tug-of-war beam: 多/空合计|权重|占比（契约无 weight 时不画，不编 0%）----
      const lean = el("div", { class: "cf-lean" });
      const beam = el("div", { class: "cf-beam" });
      if (!hasW) {
        beam.appendChild(el("span", { class: "tag", style: "color:var(--txt-mute)" },
          "契约 views 无 weight 字段（仅 guru_id/stance/conf/rule）→ 不画多空梁，避免伪 0%／0%"));
      } else {
        const tot = (wL + wS) || 1;
        beam.appendChild(el("i", { class: "long", style: `width:${(wL / tot * 100).toFixed(1)}%` }));
        beam.appendChild(el("i", { class: "short", style: `width:${(wS / tot * 100).toFixed(1)}%` }));
        beam.appendChild(el("span", { class: "tag l", style: `color:${up}` }, "多方 " + Math.round(wL / tot * 100) + "%"));
        beam.appendChild(el("span", { class: "tag r", style: `color:${down}` }, Math.round(wS / tot * 100) + "% 空方"));
      }
      lean.appendChild(beam);
      host.appendChild(lean);

      // ---- shared axis ruler (same 3-col grid → aligns with every row's cell) ----
      host.appendChild(el("div", { class: "cf-scale" },
        el("div", { class: "cf-name-col" }),
        el("div", { class: "cf-axis" }, el("span", { class: "a0" }, "◀ 看空"), el("span", { class: "a50" }, "中性 · 条长∝置信"), el("span", { class: "a100" }, "看多 ▶")),
        el("div", { class: "cf-val-col" })));

      if (!views.length) {
        host.appendChild(el("div", { class: "empty" }, "该日无发言记录"));
        detail.innerHTML = "";
        return;
      }

      const rows = el("div", { class: "cf-rows" });
      // ---- ⚖ net-consensus row (same geometric scale → shorter bars read as “they cancel out”) ----
      if (hasCons) {
      const cStance = cons > 0.02 ? "long" : cons < -0.02 ? "short" : "flat";
      const crow = el("div", { class: "cf-row cons", title: "委员会加权净共识（同一尺度；净条明显短于成员条 = 分歧抵消）" });
      crow.appendChild(el("div", { class: "cf-name-col" }, el("span", { class: "nm" }, "⚖ 委员会合力")));
      crow.appendChild(pull(Math.abs(cons) / 0.9, cStance));
      crow.appendChild(el("div", { class: "cf-val-col", style: `color:${cons >= 0 ? up : down}` }, "共识 " + (cons >= 0 ? "+" : "") + cons.toFixed(2), el("span", { class: "muted" }, " ·影子")));
      rows.appendChild(crow);
      } else {
        rows.appendChild(el("div", { class: "muted", style: "padding:6px 0" }, "本日无有效共识（有效观点不足2票），只展示个体观点"));
      }

      // ---- member rows, sorted bullish→bearish by signed weight so the split reads as a ladder ----
      const sb = B.scoreboard || {};
      views.sort((a, b) => (b.weight || 0) - (a.weight || 0)).forEach(v => {
        const hr = sb[v.guru_id]?.hit_rate;
        const col = v.stance === "long" ? up : v.stance === "short" ? down : flatCol;
        const confPct = Math.round((v.conf || 0) * 100);
        const nameCol = el("div", { class: "cf-name-col" });
        nameCol.appendChild(el("i", { class: "cf-mark", style: `background:${col}` }));
        nameCol.appendChild(el("span", { class: "nm" }, v.guru.split(" · ")[0]));
        if (hr != null) nameCol.appendChild(el("span", { class: "hr" }, (hr * 100).toFixed(0) + "%"));
        const contrib = contribOf(v);
        const row = el("div", { class: "cf-row", tabindex: "0", role: "button",
          title: stanceTxt(v.stance) + " · 置信 " + confPct + "%" + (v.p_up == null ? "" : " · p↑ " + (+v.p_up).toFixed(2)) + (v.weight == null ? "" : " · 权重 " + (+v.weight).toFixed(2) + " · 贡献 " + (contribOf(v) == null ? "—" : (contribOf(v) * 100).toFixed(1) + "%")) },
          nameCol, pull((v.conf || 0) / 0.9, v.stance),
          el("div", { class: "cf-val-col" }, el("b", { style: `color:${col}` }, stanceTxt(v.stance)), " · " + confPct + "%" + (v.p_up == null ? "" : " · p↑" + (+v.p_up).toFixed(2))));
        row.addEventListener("click", () => openMasterDetail(v, contrib));
        row.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMasterDetail(v, contrib); } });
        rows.appendChild(row);
      });
      host.appendChild(rows);

      detail.innerHTML = "";
      detail.appendChild(el("div", { class: "t" }, "悬停聚焦单行并淡化其余 · 单击或回车查看大师论据详情"));
      detail.appendChild(el("div", { class: "muted" }, "每位大师一行，共用一条中轴线：条从中心向本方延伸，方向/颜色=立场(多=涨跌色 · 空=反向 · 中=灰，随开关翻转)，条长∝置信度(全部同一尺度 → 可直接比较长短)，名字后小字=scoreboard 历史命中率，行尾给出 立场·置信·看涨倾向 p↑。顶部梁=多/空合计|权重|占比；⚖ 合力行按同一尺度画净共识(净条短于成员条 = 各位信念相互抵消、委员会分歧大)。行按带符号权重 高→低 排序 → 看多在上、看空在下，分歧一眼可读。（纯 HTML/CSS 渲染，规避旧版 SVG 命名空间不显示的问题。）"));
    }

    sel.onchange = () => render(dayList.find(d => d.date === sel.value) || dayList[0]);
    render(dayList[0] || B.days?.at(-1) || { views: [] });
  };

  /* ================= Convergence chart (R1→R12 consensus: does the committee settle?) =================
     Purpose-built canvas (not the generic lineChart): zero baseline, area filled by the
     FINAL sign (bull/bear), per-round dots, a start→end delta readout, convergence
     annotations (last-3 swing). Painted synchronously (rAF never fires in the hidden tab). */
  function convergenceChart(canvas, track) {
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    const W = Math.max(300, rect.width), H = Math.max(120, rect.height);
    canvas.width = W * dpr; canvas.height = H * dpr;
    const ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!track || track.length < 2) return;

    const cs = getComputedStyle(document.documentElement);
    const gv = v => (cs.getPropertyValue(v) || "#888").trim();
    const lineCol = gv("--accent"), up = gv("--up"), down = gv("--down"),
          gridCol = gv("--line"), mute = gv("--txt-mute"), hi = gv("--txt-hi"), good = gv("--good");
    const pad = { l: 40, r: 16, t: 16, b: 24 };
    const n = track.length;
    let mx = 0; track.forEach(v => { if (Math.abs(v) > mx) mx = Math.abs(v); });
    mx = Math.max(0.2, mx * 1.12);
    const lo = -mx, hig = mx;
    const plotW = W - pad.l - pad.r, plotH = H - pad.t - pad.b;
    const xs = i => pad.l + plotW * (i / (n - 1));
    const ys = v => pad.t + plotH * (1 - (v - lo) / (hig - lo));

    ctx.font = "10px 'JetBrains Mono', monospace";
    [-mx, -mx / 2, 0, mx / 2, mx].forEach(v => {
      const y = Math.round(ys(v)) + 0.5;
      ctx.strokeStyle = v === 0 ? hi : gridCol;
      ctx.globalAlpha = v === 0 ? 0.35 : 1;
      ctx.setLineDash(v === 0 ? [4, 3] : []);
      ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
      ctx.setLineDash([]); ctx.globalAlpha = 1;
      ctx.fillStyle = mute; ctx.fillText(v.toFixed(1), 4, y + 3);
    });

    const fin = track[n - 1];
    const fillCol = fin >= 0 ? up : down;
    ctx.beginPath();
    ctx.moveTo(xs(0), ys(0));
    track.forEach((v, i) => ctx.lineTo(xs(i), ys(v)));
    ctx.lineTo(xs(n - 1), ys(0)); ctx.closePath();
    ctx.fillStyle = toRgba(fillCol, 0.10); ctx.fill();

    ctx.strokeStyle = lineCol; ctx.lineWidth = 2.2; ctx.lineJoin = "round";
    ctx.beginPath();
    track.forEach((v, i) => { const x = xs(i), y = ys(v); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); });
    ctx.stroke();
    track.forEach((v, i) => {
      ctx.beginPath(); ctx.arc(xs(i), ys(v), i === n - 1 ? 4 : 2.6, 0, Math.PI * 2);
      ctx.fillStyle = i === n - 1 ? fillCol : lineCol; ctx.fill();
    });

    ctx.fillStyle = mute; ctx.textAlign = "center";
    for (let i = 0; i < n; i++) ctx.fillText("R" + (i + 1), xs(i), H - 6);
    ctx.textAlign = "left";
    ctx.fillStyle = hi; ctx.fillText("R1 " + (track[0] >= 0 ? "+" : "") + track[0].toFixed(2), pad.l + 2, ys(track[0]) + (track[0] >= 0 ? 14 : -6));
    ctx.fillStyle = fillCol; ctx.textAlign = "right";
    const last = track[n - 1];
    ctx.fillText("R" + n + " " + (last >= 0 ? "+" : "") + last.toFixed(2) + " · 末 3 轮摆幅 " +
      Math.abs(track[n - 1] - track[n - 3]).toFixed(2), W - pad.r - 2, ys(last) + (last >= 0 ? -8 : 16));
    ctx.textAlign = "left";
  }

  /* ---- CHAIN (思维链路 · 收敛脊线 + 相位瀑布 + 三视图) ---- */
  RENDER.chain = function (sec, hero) {
    const dayList = (B.days || []).slice(-30).reverse();
    let csDay = dayList[0] || {};
    let cs = Object.assign({}, csDay.chain || B.chain_sample || {});
    for (const kk of ["consensus", "consensus_track"]) if (cs[kk] == null && csDay[kk] != null) cs[kk] = csDay[kk];
    const mrd0 = csDay.minority_report; if (cs.minority_report == null && mrd0 != null && mrd0.guru && mrd0.conf != null) cs.minority_report = mrd0;
    let mode = "tree";
    let treePhases = [];

    const stanceTxt = st => STANCE_CN[st] || st;
    const KIND = { open: "议题", speech: "发言", challenge: "质疑", response: "回应",
      redteam: "红队", vote: "计票", risk: "风控", record: "归档" };
    // 相位耗时：契约若未给 dur（规则投票没有「耗时」概念）→ 显示「—」，瀑布按等宽画并注明
    const hasDur = () => (cs.phases || []).some(p => p.dur != null);
    const durTxt = p => (p && p.dur != null) ? (+p.dur).toFixed(2) + "s" : "—";
    function stanceSplit() {
      const nf = (cs.speeches || []).filter(s => s.stance !== "flat");
      const L = nf.filter(s => s.stance === "long").length, S = nf.length - L;
      return { L, S, support: (L * (L - 1)) / 2 + (S * (S - 1)) / 2, oppose: L * S, nf: nf.length };
    }

    const s1 = section(sec, "收敛脊线 · 相位瀑布", "共识沿 14 卡逐条累加是否收敛 · 段宽 = 相位耗时占比（契约无耗时时按等宽画）· 点某段可定位到时间线");
    const c1 = card(null, null, "flush");
    const convWrap = el("div", { class: "conv-wrap" });
    const ccv = el("canvas"); convWrap.appendChild(ccv);
    const wfHost = el("div", { class: "wf-host" });
    c1.b.appendChild(convWrap); c1.b.appendChild(wfHost);
    s1.appendChild(c1.c);
    const recStrip = el("div", { class: "rec-strip" });
    s1.appendChild(recStrip);

    const sM = section(sec, "少数派报告", "反向 · 高置信自动置顶");
    const mp = card(null, null, "");
    sM.appendChild(mp.c);

    const s2 = section(sec, "推演轨迹", "同一轮 R12 的三种看法 · 树(时间线+耗时) / 列表(逐相位) / 表格(决策日) · 点击查看详情");
    const bar = el("div", { class: "toolbar" });
    bar.appendChild(el("label", {}, "决策日"));
    const sel = el("select", { id: "chain-day" });
    dayList.forEach(d => sel.appendChild(el("option", { value: d.date }, d.date)));
    bar.appendChild(sel);
    const seg = el("div", { class: "seg", id: "chain-mode" });
    [["tree", "树"], ["list", "列表"], ["table", "表格"]].forEach(([k, lbl]) => {
      const b = el("button", { class: k === mode ? "on" : "" }, lbl);
      b.onclick = () => setMode(k);
      seg.appendChild(b);
    });
    bar.appendChild(seg);
    const ctlWrap = el("span", { class: "ctl" });
    ctlWrap.appendChild(el("label", {}, "速度"));
    const speed = el("input", { type: "range", min: 200, max: 1600, value: 620, step: 100 });
    ctlWrap.appendChild(speed);
    const play = el("button", { class: "btn primary" }, "▶ 回放");
    const stop = el("button", { class: "btn" }, "■ 停止");
    ctlWrap.appendChild(play); ctlWrap.appendChild(stop);
    bar.appendChild(ctlWrap);
    const prog = el("div", { class: "progress" }, "");
    bar.appendChild(prog);
    s2.appendChild(bar);
    const view = el("div", { class: "chain-view" });
    s2.appendChild(view);

    function phaseBody(p) {
      const b = el("div");
      if (p.kind === "speech") {
        (cs.speeches || []).forEach(s => {
          const r = el("div", { class: "speech", "data-stance": s.stance });
          r.appendChild(el("div", { class: "who" }, s.guru.split(" · ")[0]));
          r.appendChild(el("div", { class: "stance" }, el("b", {}, stanceTxt(s.stance)), " · ", s.reason));
          r.appendChild(el("div", { class: "conf" }, "p↑ " + (s.p_up == null ? "—" : (+s.p_up).toFixed(2)) + " · conf " + (s.conf == null ? "—" : (+s.conf).toFixed(2))));
          b.appendChild(r);
        });
      } else if (p.kind === "redteam") {
        (cs.redteam_flags || []).forEach(f => b.appendChild(el("div", { class: "muted", style: "margin:5px 0" }, "· " + f)));
      } else if (p.kind === "risk") {
        const mt = el("div", { class: "meter" });
        (cs.risk_gates || []).forEach(g => {
          mt.appendChild(meterRow(g.name, g.pass ? 100 : 30, g.pass ? "PASS" : "FAIL", g.pass ? "pass" : "fail"));
          mt.appendChild(el("div", { class: "muted", style: "padding-left:104px;margin:-4px 0 6px" }, g.detail));
        });
        b.appendChild(mt);
      } else if (p.kind === "vote") {
        b.appendChild(el("div", { class: "muted" }, `计票：${(cs.speeches || []).length} 位发言者 · 多轮加权收敛至 consensus ${cs.consensus == null ? "—（无推演数据）" : (+cs.consensus).toFixed(3)}。`));
      } else if (p.kind === "record") {
        b.appendChild(el("div", { html:
          `decision <b class="mono">${cs.decision_id || "—"}</b> · state <b>${STATE_CN[cs.state] || cs.state}</b> · consensus <b class="mono">${cs.consensus == null ? "—" : (+cs.consensus).toFixed(3)}</b> · 目标仓位 <b class="mono">${cs.position_w == null ? "—" : (+cs.position_w * 100).toFixed(0) + "%"}</b>${cs.risk_halt ? ' · <b style="color:var(--crisis)">RISK HALT</b>' : ""}` }));
      } else if (p.kind === "challenge") {
        const sp = stanceSplit();
        const spkRow = el("div", { class: "spokes" });
        (cs.speeches || []).filter(s => s.stance !== "flat").forEach(s =>
          spkRow.appendChild(el("span", { class: "spk", "data-stance": s.stance },
            s.guru.split(" · ")[0] + " " + ((+s.weight) >= 0 ? "+" : "") + (+s.weight).toFixed(2))));
        b.appendChild(spkRow);
        b.appendChild(el("div", { class: "muted" }, `相互质疑：非零立场 ${sp.nf} 位（多 ${sp.L} / 空 ${sp.S}）· 同向支持 ${sp.support} 对 · 反向反驳 ${sp.oppose} 对。`));
      } else if (p.kind === "response") {
        b.appendChild(el("div", { class: "muted" }, `让步与坚持：本日加权共识读数 ${cs.consensus == null ? "—" : (+cs.consensus).toFixed(3)} · 平均置信 ${cs.avg_conf == null ? "—" : (+cs.avg_conf).toFixed(2)}。`));
      } else if (p.kind === "open") {
        b.appendChild(el("div", { class: "muted" }, `议题：${B.live_run?.index_symbol || "标的"} 当日暴露推导 · 市场状态 ${STATE_CN[cs.state] || cs.state} · 参与 ${(cs.speeches || []).length} 位大师。`));
      } else {
        b.appendChild(el("div", { class: "muted" }, "（" + p.title + "）"));
      }
      return b;
    }
    function phaseSummary(p) {
      const sp = stanceSplit();
      return ({
        open: "议题与数据快照",
        speech: (cs.speeches || []).length + " 位发言",
        challenge: `支持 ${sp.support} · 反驳 ${sp.oppose} 对`,
        response: `共识读数 ${cs.consensus == null ? "—" : (+cs.consensus).toFixed(3)}`,
        redteam: (cs.redteam_flags || []).length + " 项压检",
        vote: `收敛至 ${cs.consensus == null ? "—" : (+cs.consensus).toFixed(3)}`,
        risk: (() => { const g = cs.risk_gates || []; if (!g.length) return "—"; const f = g.filter(x => !x.pass).length; return f ? f + " 闸 FAIL" : g.length + " 闸通过"; })(),
        record: cs.decision_id || "—",
      })[p.kind] || p.title;
    }

    function renderTree() {
      view.innerHTML = "";
      const tl = el("div", { class: "timeline" });
      const maxDur = Math.max(1, ...(cs.phases || []).map(p => p.dur || 0));
      (cs.phases || []).forEach((p, i) => {
        const phase = el("div", { class: "tl-phase on", "data-kind": p.kind });
        const wf = el("span", { class: "wf-bar" }, el("i", { style: "width:" + (hasDur() ? Math.max(6, ((p.dur || 0) / maxDur) * 100) : 100) + "%" }));
        phase.appendChild(el("div", { class: "head" },
          el("span", { class: "idx" }, "P" + String(i + 1).padStart(2, "0")),
          el("span", { class: "kt", "data-kind": p.kind }, KIND[p.kind] || p.kind),
          el("span", { class: "ttl" }, p.title),
          el("span", { class: "sum" }, phaseSummary(p)),
          el("span", { class: "dur" }, durTxt(p), wf)));
        const body = el("div", { class: "body" });
        body.appendChild(phaseBody(p));
        phase.appendChild(body);
        tl.appendChild(phase);
      });
      view.appendChild(tl);
      treePhases = $$(".tl-phase", tl);
      return treePhases;
    }

    function renderList() {
      view.innerHTML = "";
      const wrap = el("div", { class: "table-wrap" });
      const t = el("table", { class: "dt" });
      t.appendChild(el("thead", {}, el("tr", {},
        el("th", {}, "#"), el("th", {}, "相位"), el("th", {}, "类型"),
        el("th", { class: "num" }, "时长"), el("th", {}, "摘要"))));
      const tb = el("tbody");
      (cs.phases || []).forEach((p, i) => {
        const tr = el("tr", { class: "click", tabindex: "0" });
        tr.appendChild(el("td", { class: "mono" }, "P" + String(i + 1).padStart(2, "0")));
        tr.appendChild(el("td", {}, p.title));
        tr.appendChild(el("td", {}, el("span", { class: "kindtag" }, KIND[p.kind] || p.kind)));
        tr.appendChild(el("td", { class: "num" }, durTxt(p)));
        tr.appendChild(el("td", { class: "muted" }, phaseSummary(p)));
        const open = () => openDrawer(p.title, cs.date + " · 第 " + (i + 1) + " / " + (cs.phases || []).length + " 相位", body => {
          const kv = el("div", { class: "dw-kv" });
          [["相位类型", KIND[p.kind] || p.kind], ["相位耗时", durTxt(p)],
            ["决策日", cs.date], ["decision_id", cs.decision_id || "—"]].forEach(([k, v]) =>
            kv.appendChild(el("span", { class: "k" }, k), el("span", { class: "v" }, String(v))));
          body.appendChild(kv);
          body.appendChild(el("div", { class: "dw-h" }, "内容"));
          body.appendChild(phaseBody(p));
        });
        tr.addEventListener("click", open);
        tr.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); open(); } });
        tb.appendChild(tr);
      });
      t.appendChild(tb); wrap.appendChild(t); view.appendChild(wrap);
    }

    function renderTable() {
      view.innerHTML = "";
      const wrap = el("div", { class: "table-wrap" });
      const t = el("table", { class: "dt" });
      t.appendChild(el("thead", {}, el("tr", {},
        el("th", {}, "日期"), el("th", {}, "状态"), el("th", { class: "num" }, "共识"),
        el("th", { class: "num" }, "非零发言"), el("th", { class: "num" }, "相位总耗时"), el("th", {}, "风控"))));
      const tb = el("tbody");
      dayList.forEach(d => {
        const ch = d.chain || {};
        const total = (ch.phases || []).reduce((s, p) => s + (p.dur || 0), 0);
        const hd = (ch.phases || []).some(p => p.dur != null);   // 无耗时 → 「—」，不把缺省和写成 0.0s
        const nf = (d.views || []).filter(v => v.stance !== "flat").length;
        const tr = el("tr", { class: "click", tabindex: "0" });
        tr.appendChild(el("td", { class: "mono" }, d.date));
        tr.appendChild(el("td", {}, stateChip(d.state)));
        tr.appendChild(el("td", { class: "num" }, d.consensus == null ? "—" : (+d.consensus).toFixed(3)));
        tr.appendChild(el("td", { class: "num" }, nf));
        tr.appendChild(el("td", { class: "num" }, hd ? total.toFixed(1) + "s" : "—"));
        tr.appendChild(el("td", {}, d.risk_halt == null ? el("span", { class: "muted" }, "—") : el("span", { class: "chip " + (d.risk_halt ? "crisis" : "info") }, d.risk_halt ? "HALT" : "通过")));
        const open = () => openDrawer(d.date, (ch.decision_id || "") + " · 会话 " + (ch.session_id || ""), body => {
          const kv = el("div", { class: "dw-kv" });
          [["市场状态", STATE_CN[d.state] || d.state],
            ["加权共识", d.consensus == null ? "—" : (+d.consensus).toFixed(3)], ["平均置信", d.avg_conf == null ? "—" : (+d.avg_conf).toFixed(2)],
            ["目标仓位", d.position_w == null ? "—" : (+d.position_w * 100).toFixed(0) + "%"], ["轮数", d.rounds_used == null ? "—" : d.rounds_used + " 轮"],
            ["相位总耗时", hd ? total.toFixed(1) + "s" : "—"], ["风控", d.risk_halt == null ? "—" : d.risk_halt ? "HALT" : "通过"]].forEach(([k, v]) =>
            kv.appendChild(el("span", { class: "k" }, k), el("span", { class: "v" }, String(v))));
          body.appendChild(kv);
          if (d.minority_report) {
            body.appendChild(el("div", { class: "dw-h" }, "少数派"));
            body.appendChild(el("div", { class: "dw-note" },
              d.minority_report.guru + "（" + stanceTxt(d.minority_report.stance) + " · conf " + (+d.minority_report.conf).toFixed(2) + "）：" + d.minority_report.reason));
          }
          const btn = el("button", { class: "btn primary sm", style: "justify-self:start;margin-top:var(--s2)" }, "▶ 在时间线回放此日");
          btn.onclick = () => { closeDrawer(); sel.value = d.date; setMode("tree"); resolve(d.date); playAll(); };
          body.appendChild(btn);
        });
        tr.addEventListener("click", open);
        tr.addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); open(); } });
        tb.appendChild(tr);
      });
      t.appendChild(tb); wrap.appendChild(t); view.appendChild(wrap);
    }

    function renderView() { (mode === "tree" ? renderTree : mode === "list" ? renderList : renderTable)(); }

    function setMode(k) {
      mode = k;
      if (k !== "tree") clearInterval(chainTimer);
      ctlWrap.style.display = k === "tree" ? "" : "none";
      $$("button", seg).forEach((b, idx) => b.classList.toggle("on", ["tree", "list", "table"][idx] === k));
      renderView();
      prog.textContent = k === "tree" ? "静态展开 · 点 ▶ 回放" : k === "list" ? (cs.phases || []).length + " 个相位" : dayList.length + " 个决策日";
    }

    function playAll() {
      if (!treePhases.length || !$("#view-chain .tl-phase")) renderTree();
      const phases = treePhases;
      phases.forEach(n => n.classList.remove("on"));
      clearInterval(chainTimer);
      let i = 0;
      const tick = () => {
        if (i >= phases.length) { clearInterval(chainTimer); prog.textContent = "回放完成 · " + phases.length + " 相位"; return; }
        phases[i].classList.add("on");
        phases[i].scrollIntoView({ block: "nearest", behavior: "smooth" });
        prog.textContent = (i + 1) + " / " + phases.length;
        i++;
      };
      tick();
      chainTimer = setInterval(tick, +speed.value);
    }

    function renderMinority() {
      mp.b.innerHTML = "";
      const mr = cs.minority_report;
      if (!mr) { mp.b.appendChild(el("div", { class: "empty" }, "本日无反向高置信少数派")); return; }
      const r = el("div", { class: "speech", "data-stance": mr.stance });
      r.appendChild(el("div", { class: "who" }, mr.guru.split(" · ")[0]));
      r.appendChild(el("div", { class: "stance" }, el("b", {}, stanceTxt(mr.stance)), " · ", mr.reason,
        el("div", { class: "muted", style: "margin-top:4px" }, mr.note)));
      r.appendChild(el("div", { class: "conf" }, "conf " + (+mr.conf).toFixed(2)));
      mp.b.appendChild(r);
    }

    function drawTrack() { convergenceChart(ccv, cs.consensus_track || []); }

    function renderRecordStrip() {
      recStrip.innerHTML = "";
      const ph = cs.phases || [];
      const total = ph.reduce((s, p) => s + (p.dur || 0), 0);
      // 相位耗时全缺（规则投票没有「耗时」）→ 总耗时不是 0.0s，是「—」（不得把缺省和当成实测和）
      const hd = hasDur();
      const gateFail = (cs.risk_gates || []).filter(g => !g.pass).length;
      [["决策日", cs.date], ["状态", STATE_CN[cs.state] || cs.state],
        ["共识", cs.consensus == null ? "—" : (+cs.consensus).toFixed(3)], ["均置信", cs.avg_conf == null ? "—" : (+cs.avg_conf).toFixed(2)],
        ["目标仓位", cs.position_w == null ? "—" : Math.round((+cs.position_w) * 100) + "%"], ["轮数", cs.rounds_used == null ? "—" : cs.rounds_used + " 轮"],
        ["总耗时", hd ? total.toFixed(1) + "s" : "—"], ["风控", cs.risk_halt ? "HALT" : (gateFail ? gateFail + " 闸未过" : ((cs.risk_gates || []).length ? cs.risk_gates.length + " 闸通过" : "—"))]]
        .forEach(([k, v]) => recStrip.appendChild(el("span", { class: "rec" }, el("span", { class: "k" }, k), el("b", { class: "v" }, String(v)))));
      if (cs.decision_id) recStrip.appendChild(el("span", { class: "rec mono" }, cs.decision_id));
    }

    function renderWaterfall() {
      wfHost.innerHTML = "";
      const ph = cs.phases || [];
      const hd = hasDur();
      const total = ph.reduce((s, p) => s + (p.dur || 0), 0) || 1;
      const bar = el("div", { class: "wf" });
      ph.forEach((p, i) => {
        const seg = el("button", { class: "wf-seg", "data-kind": p.kind,
          style: "flex:" + (hd ? ((p.dur || 0) / total).toFixed(4) : "1") + " 1 0px",
          title: (KIND[p.kind] || p.kind) + " · " + p.title + " · " + (hd ? (+p.dur).toFixed(2) + "s" : "无耗时数据") });
        seg.appendChild(el("span", { class: "wf-k" }, KIND[p.kind] || p.kind));
        seg.appendChild(el("span", { class: "wf-d" }, hd ? (+p.dur).toFixed(1) + "s" : "—"));
        seg.onclick = () => {
          if (mode !== "tree") setMode("tree");
          const n = $$(".tl-phase")[i];
          if (n) { n.classList.add("hi"); n.scrollIntoView({ block: "center", behavior: "smooth" }); setTimeout(() => n.classList.remove("hi"), 1400); }
        };
        bar.appendChild(seg);
      });
      wfHost.appendChild(bar);
      wfHost.appendChild(el("div", { class: "wf-cap" }, hd
        ? ("段宽 = 该相位模拟耗时占比 · 悬停看全名 · 点击定位时间线 · 共 " + ph.length + " 相位 / " + total.toFixed(1) + "s")
        : ("契约未提供相位耗时（规则投票没有「耗时」概念）→ 按等宽画，" + ph.length + " 个相位 · 悬停看全名 · 点击定位时间线")));
    }

    function resolve(date) {
      const d = dayList.find(x => x.date === date) || dayList[0];
      cs = Object.assign({}, d.chain || {});
      if (cs.consensus == null && d.consensus != null) cs.consensus = d.consensus;
      if (cs.consensus_track == null && d.consensus_track != null) cs.consensus_track = d.consensus_track;
      const mrd = d.minority_report; if (cs.minority_report == null && mrd != null && mrd.guru && mrd.conf != null) cs.minority_report = mrd;
      setHeroMeta(hero, [["决策日", cs.date || d.date], ["轮数", cs.rounds == null ? "—" : cs.rounds], ["相位", (cs.phases || []).length + " 段"], ["视图", { tree: "树", list: "列表", table: "表格" }[mode]]]);
      renderRecordStrip();
      renderWaterfall();
      renderMinority();
      renderView();
      drawTrack();
      return cs;
    }

    play.onclick = playAll;
    stop.onclick = () => { clearInterval(chainTimer); prog.textContent = "已停止"; };
    sel.onchange = () => { clearInterval(chainTimer); resolve(sel.value); if (mode === "tree") playAll(); };

    resolve(dayList[0] && dayList[0].date);
    drawTrack(); playAll();   // synchronous: canvas paint + start timeline reveal
  };

  /* ---- LEDGER (交易台账) ---- */
  RENDER.ledger = function (sec, hero) {
    heroMeta(hero, [["记录", (B.ledger || []).length + " 条"], ["关联", "decision → signal → order"]]);
    const s1 = section(sec, "交易台账", "逐条可反查 · 含拒单与溯源");
    const bar = el("div", { class: "toolbar" });
    const q = el("input", { type: "search", id: "ledger-search", placeholder: "搜索 order / symbol / decision…" });
    const filters = el("div", { class: "seg" });
    ["all", "filled", "rejected"].forEach((k, i) => {
      const b = el("button", { class: i === 0 ? "on" : "" }, k === "all" ? "全部" : k === "filled" ? "已成交" : "被拒单");
      b.onclick = () => { $$("button", filters).forEach(x => x.classList.remove("on")); b.classList.add("on"); redraw(); };
      filters.appendChild(b);
    });
    const exportBtn = el("button", { class: "btn sm" }, "↓ 导出 CSV");
    const count = el("div", { class: "count" }, "");
    bar.appendChild(q); bar.appendChild(filters); bar.appendChild(exportBtn); bar.appendChild(count);
    s1.appendChild(bar);

    // ---- 纸面自动状态 (只读: 每日链自动记账, 本屏不下单; 数据源bundle.paper_ledger三纸面, 非回测ledger) ----
    // 注: 纸面fill日期在ts里(无date字段), 取ts前10位; 回测ledger另有date, 两账勿混。
    {
      const PL = B.paper_ledger || [];
      const pdate = r => (r.ts || "").slice(0, 10);
      const by = {};
      for (const r of PL) { const k = r.strategy || "?"; if (!by[k] || pdate(r) > pdate(by[k])) by[k] = r; }
      const lastD = (B.days && B.days.length && B.days[B.days.length - 1].date) || null;
      const newN = lastD ? PL.filter(r => pdate(r) === lastD).length : 0;
      const parts = Object.keys(by).sort().map(k => k + " 最后" + pdate(by[k]) + " " + by[k].side + " " + (by[k].symbol || ""));
      s1.appendChild(el("div", { class: "muted" },
        "纸面自动：开（每日链自动记账，本屏不下单）｜" + (parts.join("；") || "暂无记录") + "｜" + (lastD || "—") + "新增" + newN + "笔"));
    }

    const wrap = el("div", { class: "table-wrap" });
    s1.appendChild(wrap);

    function mode() { const on = $$("button", filters).findIndex(b => b.classList.contains("on")); return ["all", "filled", "rejected"][on] || "all"; }
    function filtered() {
      const m = mode(), term = q.value.trim().toLowerCase();
      return (B.ledger || []).filter(r =>
        (m === "all" || r.status === m) && (!term || (r.order_id + r.symbol + r.decision_id).toLowerCase().includes(term)));
    }
    function redraw() {
      const rows = filtered();
      count.textContent = rows.length + " / " + (B.ledger || []).length;
      wrap.innerHTML = "";
      wrap.appendChild(ledgerTable(rows));
    }
    q.oninput = redraw;
    exportBtn.onclick = () => {
      const head = ["order_id", "signal_id", "decision_id", "date", "symbol", "side", "qty", "limit_price", "fill_price", "fee", "slippage_bp", "status"];
      const csv = [head.join(",")].concat((B.ledger || []).map(r => head.map(h => r[h] ?? "").join(","))).join("\n");
      const a = el("a", { href: URL.createObjectURL(new Blob([csv], { type: "text/csv" })), download: "mt-quant-ledger.csv" });
      document.body.appendChild(a); a.click(); a.remove();
    };
    redraw();
  };

  function ledgerTable(rows) {
    const t = el("table", { class: "dt" });
    t.appendChild(el("thead", {}, el("tr", {},
      el("th", {}, "order_id"), el("th", {}, "date"), el("th", {}, "symbol"), el("th", {}, "side"),
      el("th", { class: "num" }, "数量"), el("th", { class: "num" }, "限价"), el("th", { class: "num" }, "成交价"),
      el("th", { class: "num" }, "费用"), el("th", {}, "状态"), el("th", {}, "溯源"))));
    const tb = el("tbody");
    rows.forEach(r => {
      const tr = el("tr", { "data-state": r.status });
      tr.appendChild(el("td", {}, el("span", { class: "trace", title: "signal " + r.signal_id + "\ndecision " + r.decision_id }, r.order_id)));
      tr.appendChild(el("td", {}, fmtDate(r.date)));
      tr.appendChild(el("td", { class: "mono" }, r.symbol));
      tr.appendChild(el("td", {}, el("span", { class: "chip " + (r.side === "BUY" ? "up" : "down") }, r.side)));
      tr.appendChild(el("td", { class: "num" }, r.qty.toLocaleString()));
      tr.appendChild(el("td", { class: "num" }, fmtNum(r.limit_price, 3)));
      tr.appendChild(el("td", { class: "num" }, fmtNum(r.fill_price, 3)));
      tr.appendChild(el("td", { class: "num" }, fmtNum(r.fee, 2)));
      tr.appendChild(el("td", {}, r.status === "filled" ? el("span", { class: "chip pass" }, "已成交")
        : el("span", { class: "chip fail", title: r.reject_reason || "" }, "被拒")));
      tr.appendChild(el("td", {}, provBadge(r.provenance?.idx_price || "—")));
      tb.appendChild(tr);
    });
    t.appendChild(tb);
    if (!rows.length) t.appendChild(el("tbody", {}, el("tr", {}, el("td", { colspan: "10" }, el("div", { class: "empty" }, "无匹配记录")))));
    return t;
  }

  /* ---- RISK (风控与元数据) ---- */
  RENDER.risk = function (sec, hero) {
    const sa = B.state_acceptance || {};
    heroMeta(hero, [["标注天数", (sa.labeled_days ?? "—") + ""], ["人工一致率", fmtPct(sa.agreement_with_manual, 1)], ["平均驻留", fmtNum(sa.hysteresis_days_avg, 1) + " 日"], ["翻转次数", (sa.flip_count ?? "—") + ""]]);

    const s1 = section(sec, "风险闸（" + ((B.chain_sample?.risk_gates || []).length) + "道）", "今日 R12 快照");
    const gg = el("div", { class: "grid g3" });
    (B.chain_sample?.risk_gates || []).forEach(g => {
      const k = el("div", { class: "gate", "data-pass": String(!!g.pass) });
      k.appendChild(el("div", { class: "name" }, g.name));
      k.appendChild(el("div", { class: "result " + (g.pass ? "pass" : "fail") }, g.pass ? "PASS" : "FAIL"));
      k.appendChild(el("div", { class: "reason" }, g.detail));
      gg.appendChild(k);
    });

    // ---- 告警通道（人工推送）：output/alerts.jsonl → bundle.alerts ----
    const al = B.alerts || [];
    const sAl = section(sec, "告警通道", al.length
      ? ("最近 " + al.length + " 条触发 · 来源 output/alerts.jsonl（daily_report.js 落盘，状态条亮灯）")
      : "无触发");
    const alCard = card(null, null, "");
    if (al.length) {
      al.slice().reverse().forEach(a => alCard.b.appendChild(el("div", { class: "muted" },
        String(a.date || "") + " · " + String(a.kind || "") + " · " + String(a.detail || ""))));
    } else {
      alCard.b.appendChild(el("div", { class: "empty" }, "无告警：跌停口径未超 21R、止损口径未超 8R、无连续 20 日 >12R"));
    }
    sAl.appendChild(alCard.c);
    s1.appendChild(gg);

    const s2 = section(sec, "系统健康 · 五轴体检", "数据链路 / 推演 / 风控 / 回撤 / 台账关联");
    const hc = card(null, null, "");
    const mt = el("div", { class: "meter" });
    Object.entries(B.health || {}).forEach(([k, v]) => {
      const kind = v.status === "ok" ? "pass" : v.status === "warn" ? "warn" : "fail";
      mt.appendChild(meterRow(k, v.status === "ok" ? 100 : v.status === "warn" ? 55 : 15, v.status.toUpperCase(), kind));
      mt.appendChild(el("div", { class: "muted", style: "padding-left:104px;margin:-4px 0 8px" }, v.detail));
    });
    hc.b.appendChild(mt);
    s2.appendChild(hc.c);

    const s2h = section(sec, "宣称 vs 实测 · 系统边界", "界面易误读处 → 当前真实状态（本机 BUNDLE 实测）");
    const hg = card(null, null, "");
    const hgrid = el("div", { class: "honest-grid" });
    hgrid.appendChild(el("div", { class: "hhead" }, el("span", {}, "界面上的说法"), el("span", {}, "实际状态 · 数据来源")));
    honestyRows().forEach(rr => {
      const row = el("div", { class: "hrow " + (rr.level || "") });
      row.appendChild(el("div", { class: "hc" }, rr.claim));
      const act = el("div", { class: "ha" });
      act.appendChild(el("span", { class: "mk" }, HON[rr.level] || "·"));
      const wrap = el("span", { class: "atext" });
      wrap.appendChild(el("span", { class: "at" }, rr.actual));
      wrap.appendChild(el("span", { class: "hf" }, rr.field));
      act.appendChild(wrap);
      row.appendChild(act);
      hgrid.appendChild(row);
    });
    hg.b.appendChild(hgrid);
    hg.b.appendChild(el("div", { class: "muted", style: "padding:8px var(--s5) 0" }, "✓ 已实测 · ~ 代理数据 · ! 有告警 · × 契约未提供。研究/仿真系统，不构成投资建议。"));
    s2h.appendChild(hg.c);

    const s3 = section(sec, "共识 → 仓位映射", "仅训练窗拟合 · 状态分层");
    const mc = card(null, null, "flush");
    const t = el("table", { class: "dt" });
    t.appendChild(el("thead", {}, el("tr", {},
      el("th", {}, "state"), el("th", { class: "num" }, "slope"), el("th", { class: "num" }, "intercept"),
      el("th", { class: "num" }, "cap"), el("th", { class: "num" }, "floor"), el("th", {}, "训练"))));
    const tb = el("tbody");
    ["bull", "bear", "range", "crisis"].forEach(k => {
      const p = (B.meta || {})[k] || {};
      tb.appendChild(el("tr", {},
        el("td", {}, stateChip(k)),
        el("td", { class: "num" }, fmtNum(p.slope, 2)),
        el("td", { class: "num" }, fmtNum(p.intercept, 2)),
        el("td", { class: "num" }, fmtNum(p.cap, 2)),
        el("td", { class: "num" }, fmtNum(p.floor, 2)),
        el("td", { class: "muted" }, "α=" + fmtNum(B.meta?._train?.alpha, 2) + " · n_real=" + (B.meta?._train?.n_real ?? "—"))));
    });
    t.appendChild(tb); mc.b.appendChild(t);
    mc.b.appendChild(el("div", { class: "muted", style: "padding:10px var(--s5)" },
      "训练来源：" + (B.meta?._train?.source || "—") + " · 真实 " + (B.meta?._train?.n_real ?? "—") + " / 代理 " + (B.meta?._train?.n_proxy ?? "—")));
    s3.appendChild(mc.c);

    const s4 = section(sec, "市场四态标注", "危机召回 " + fmtPct(sa.crisis_recall, 0));
    const sc = card(null, null, "");
    const strip = el("div", { class: "state-strip" });
    (B.states?.states || []).forEach(s => strip.appendChild(el("div", { class: "cell", "data-s": s, title: s })));
    sc.b.appendChild(strip);
    sc.b.appendChild(el("div", { class: "muted", style: "margin-top:10px" },
      (B.states?.dates?.[0] || "") + " → " + (B.states?.dates?.at(-1) || "") + " · 每格 1 交易日"));
    s4.appendChild(sc.c);
  };

  /* ---- EXECUTION (执行台) ---- */
  const money = x => (x == null || isNaN(x)) ? "—" : Math.round(x).toLocaleString();
  const rTxt  = x => (x > 0 ? "+" : "") + (+x).toFixed(2) + "R";
  RENDER.execution = function (sec, hero) {
  RENDER.datasrc = function (sec, hero) {
    // ⚠ 旧版 return 了一个 HTML 字符串 —— 但渲染框架 `(RENDER[v.id]||noop)(body, meta)` 忽略返回值、
    //   要求渲染函数自己往容器里 append，所以本视图一直是【全空】的（且提示文案是乱码 ????）。
    //   而契约门红屏时恰恰提示「查看数据源诊断」—— 指向一个空视图。
    const st = window.__dataSourceState ? window.__dataSourceState() : { mode: "UNKNOWN", rows: [] };
    const cls = st.mode === "FAIL" ? "bad" : st.mode === "REAL" ? "ok" : "warn";
    const s = section(sec, "数据源诊断", "包加载状态 · 契约门判定依据");
    const c = card(null, null, "");
    c.b.appendChild(el("div", { class: "dw-note", style: "margin-bottom:12px" },
      "本页读 window.BUNDLE（core 同步加载 + days 懒加载）。若判定为 FAIL，查 17:15 的 MTQ-Daily-Update 链，以及 _prov / _src 溯源字段。"));
    const t = el("table", { class: "ledger" }), tb = el("tbody");
    (st.rows || []).forEach(row => {
      const tr = el("tr", {});
      tr.appendChild(el("td", { style: "color:var(--ink-3);width:110px" }, String(row[0])));
      tr.appendChild(el("td", {}, String(row[1])));
      tb.appendChild(tr);
    });
    t.appendChild(tb); c.b.appendChild(t);
    const p = el("p", { class: "dw-note", style: "margin-top:12px" }, "判定：");
    p.appendChild(el("span", { class: "tag " + cls }, st.mode));
    p.appendChild(document.createTextNode(" · 依据：perf 是否存在、meta.mock_fields 是否为空、契约版本是否匹配。"));
    c.b.appendChild(p);
    s.appendChild(c.c);
  };

    const ex = B.execution || {};
    const pf = ex.portfolio || {}, bk = ex.breakers || {}, rl = ex.r_ledger || {}, we = ex.worst_exec || {}, bu = ex.buckets || {};
    heroMeta(hero, [["净值", "¥" + money(ex.nav)], ["1R 预算", "¥" + money(ex.r_unit) + " (1%)"],
      ["事前在险", pf.open_R_total + "R / 顶 " + ex.r_cap + "R"], ["名义敞口", ((pf.exposure_pct || 0) * 100).toFixed(0) + "%"]]);

    /* ---- A. 事前风险预算 + 熔断 ---- */
    const sA = section(sec, "事前风险预算 · 账户级", "先算敞口再谈信号 · 未平仓同时打到止损的总风险");
    const aCard = card(null, null, "");
    const kg = el("div", { class: "kgrid" });
    kg.appendChild(kpi("事前在险合计", pf.open_R_total + " R", { foot: "≈ 净值 " + ((pf.open_R_total || 0)) + " × 1%" }));
    kg.appendChild(kpi("占止损口径硬顶", Math.round((pf.at_risk_pct || 0) * 100) + "%", { foot: "顶 " + ex.r_cap + " R（强制空仓复核线）· 剩 " + ((ex.r_cap - (pf.open_R_total || 0)).toFixed(2)) + " R · 另有 6R 目标线（exec_filter 缩量）" }));
    kg.appendChild(kpi("名义敞口", ((pf.exposure_pct || 0) * 100).toFixed(0) + "%", { foot: "现货无杠杆上限 ~100%" }));
    kg.appendChild(kpi("跌停口径在险", (pf.gapR_total ?? "—") + " R", { foot: "可成交价视角，对照止损口径看" }));
    kg.appendChild(kpi("止损口径在险", (pf.stopR_total ?? "—") + " R", { foot: "名义止损视角" }));
    kg.appendChild(kpi("连亏计数", (bk.losing_streak ?? "—") + " 笔", { foot: "阈值 ≥5 回纸面" }));
    kg.appendChild(kpi("停车金额（债）", (B.execution?.park?.notional == null ? "—" : "¥" + money(B.execution.park.notional)), { foot: "511010·T+0·5%量帽" }));
    aCard.b.appendChild(kg);
    const riskMeter = el("div", { class: "meter", style: "margin-top:14px" });
    const usage = Math.min(100, Math.round((pf.at_risk_pct || 0) * 100));
    riskMeter.appendChild(meterRow("账户在险 / 顶", usage, pf.open_R_total + "R / " + ex.r_cap + "R", usage >= 100 ? "fail" : usage >= 75 ? "warn" : "pass"));
    aCard.b.appendChild(riskMeter);
    // 熔断灯
    const brs = el("div", { class: "brks" });
    function brk(label, val, limit, tripped) {
      const b = el("div", { class: "brk", "data-st": tripped ? "trip" : "ok" });
      b.appendChild(el("span", { class: "bl" }, label));
      b.appendChild(el("span", { class: "bv" }, (val * 100).toFixed(2) + "%"));
      b.appendChild(el("span", { class: "bg" }, "限 " + (limit * 100).toFixed(0) + "% · " + (tripped ? "触发" : "正常")));
      return b;
    }
    brs.appendChild(brk("日熔断", bk.day_move, bk.day_limit, (bk.day_move || 0) <= (bk.day_limit || -0.02)));
    brs.appendChild(brk("周熔断", bk.week_move, bk.week_limit, (bk.week_move || 0) <= (bk.week_limit || -0.06)));
    const sb = el("div", { class: "brk", "data-st": (bk.losing_streak == null ? "ok" : bk.losing_streak >= 5 ? "trip" : "ok") });
    sb.appendChild(el("span", { class: "bl" }, "连亏熔断")); sb.appendChild(el("span", { class: "bv" }, bk.losing_streak == null ? "—" : bk.losing_streak + " 连亏"));
    sb.appendChild(el("span", { class: "bg" }, bk.losing_streak == null ? "无数据" : "阈 5 · " + (bk.losing_streak >= 5 ? "触发" : "正常"))); brs.appendChild(sb);
    aCard.b.appendChild(brs);
    { const pm = ex.paper_mode || {}; const on = !!pm.active;
      const pr = el("div", { class: "brk", "data-st": on ? "trip" : "ok" });
      pr.appendChild(el("span", { class: "bl" }, "回纸面")); pr.appendChild(el("span", { class: "bv" }, on ? ("执行中 · 连亏" + (pm.streak ?? "—")) : "未触发"));
      pr.appendChild(el("span", { class: "bg" }, "阈连亏≥5 · " + (on ? "压单中" : "正常"))); aCard.b.appendChild(pr); }
    { const lg = ex.breakers_legacy; if (lg) {
      const lr = el("div", { class: "brk", "data-st": "ok" });
      lr.appendChild(el("span", { class: "bl" }, "旧口径对照")); lr.appendChild(el("span", { class: "bv" }, "日" + ((lg.day_move * 100).toFixed(2)) + "%·周" + ((lg.week_move * 100).toFixed(2)) + "%·连亏" + lg.losing_streak));
      lr.appendChild(el("span", { class: "bg" }, "单标的代理/pooled，并行期对照")); aCard.b.appendChild(lr); } }
    aCard.b.appendChild(el("div", { class: "bucket-split" },
      el("span", { class: "bs right" }, "右仓(趋势) " + (bu.right == null ? "—" : bu.right) + " 笔 · 在险 " + (bu.right_R == null ? "—" : bu.right_R) + "R"),
      el("span", { class: "bs left" }, "左仓(价值) " + (bu.left == null ? "—" : bu.left) + " 笔 · 在险 " + (bu.left_R == null ? "—" : bu.left_R) + "R"),
      el("span", { class: "bs note" }, "两套止损语言，禁止混用")));
    sA.appendChild(aCard.c);

    /* ---- B. Unit 计算器 + A股最坏可成交价 ---- */
    const sB = section(sec, "Unit 仓位计算器 · A 股最坏可成交价", "Unit = 风险预算 ÷ (止损距离 × 每点价值) · 与跌停限仓取小");
    const bCard = card(null, null, "");
    const calc = el("div", { class: "unit-calc" });
    const inputs = {};
    [["现价", we.current ?? "", 3], ["ATR(20)", ex.atr_etf ?? "", 4], ["每点价值", 1, 2], ["风险预算 R", ex.r_unit ?? "", 0], ["止损 N×ATR", 2, 1], ["涨跌幅%", 10, 1]].forEach(([k, v, d], idx) => {
      const f = el("label", { class: "uc-f" }); f.appendChild(el("span", {}, k));
      const inp = el("input", { class: "uc-i", type: "number", value: v, step: "any", inputmode: "decimal", "data-d": d });
      inputs[k] = inp; f.appendChild(inp); calc.appendChild(f);
    });
    const uOut = el("div", { class: "uc-out" }); calc.appendChild(uOut);
    bCard.b.appendChild(calc);
    function recompute() {
      const price = +inputs["现价"].value, atr = +inputs["ATR(20)"].value, ptv = +inputs["每点价值"].value,
        budget = +inputs["风险预算 R"].value, nm = +inputs["止损 N×ATR"].value, bandPct = (+inputs["涨跌幅%"].value || 10) / 100;
      if (!(price > 0) || !(atr > 0) || !(budget > 0)) {
        uOut.innerHTML = "";
        uOut.appendChild(el("div", { class: "uc-flag over" }, "⚠ 现价 / ATR / 风险预算 缺实测值——不预填示例值，请手工填入后再计算"));
        return;
      }
      const stopDist = nm * atr * ptv;
      const qty = stopDist > 0 ? Math.max(0, Math.floor((budget / stopDist) / 100) * 100) : 0;
      const risk = qty * stopDist, notional = qty * price;
      const limDist = price * bandPct * ptv, qtyLim = limDist > 0 ? Math.max(0, Math.floor((budget / limDist) / 100) * 100) : 0;
      const reco = Math.min(qty, qtyLim), recoRisk = reco * limDist;
      const binding = qtyLim < qty;
      uOut.innerHTML = "";
      const rows = [
        ["ATR 手数", qty.toLocaleString() + " 份", "名义 ¥" + money(notional)],
        ["跌停限手(" + (bandPct * 100).toFixed(0) + "%)", qtyLim.toLocaleString() + " 份", binding ? "◀ 约束更紧·按此降仓" : "ATR 先约束"],
        ["合规下单", reco.toLocaleString() + " 份", "最坏亏损 ¥" + money(recoRisk) + " (=" + (budget ? (recoRisk / budget).toFixed(2) : "—") + "R)"],
      ];
      rows.forEach(([a, b, c], i) => {
        const r = el("div", { class: "uc-r" + (i === 2 ? " reco" : "") + (i === 1 && binding ? " bind" : "") });
        r.appendChild(el("span", { class: "uc-k" }, a)); r.appendChild(el("span", { class: "uc-v" }, b)); r.appendChild(el("span", { class: "uc-c" }, c));
        uOut.appendChild(r);
      });
      uOut.appendChild(el("div", { class: "uc-flag " + (recoRisk > budget ? "over" : "ok") },
        recoRisk > budget ? "⚠ 即便取小仍超 1R — A股现货应再降手数或弃单" : "✓ 合规：单笔风险锁在预算内（跌停最坏可成交下仍 ≤1R）"));
    }
    Object.values(inputs).forEach(inp => inp.oninput = recompute);
    recompute();
    const weNote = el("div", { class: "muted", style: "padding:10px var(--s5) 0" },
      "跌停价 " + we.worst_price + " · ATR 手数 " + (we.qty_atr || 0).toLocaleString() + " 份在跌停下真实亏 ¥" + money(we.loss_at_worst_atr) +
      "（超 1R）→ 取小降到手数 " + (we.qty_reco || 0).toLocaleString() + " 份，最坏亏 ¥" + money(we.loss_at_worst_reco) + "。约束来自 " + (we.binding === "limit" ? "跌停（本例）" : "ATR") + "。");
    bCard.b.appendChild(weNote);
    sB.appendChild(bCard.c);

    /* ---- C. 持仓生命周期 + 吊灯止损阶梯 ---- */
    const sC = section(sec, "持仓风险生命周期 · 吊灯止损阶梯", "入场 → 初始止损(2ATR) → 吊灯(最高−3ATR)跟踪 · 左/右分桶");
    const cCard = card(null, null, "");
    const plist = ex.positions || [];
    const chips = el("div", { class: "seg pos-seg" });
    const cw = el("div", { class: "ladder-wrap" });
    const cvs = el("canvas", { class: "ladder-cv" }); cw.appendChild(cvs);
    const lgd = el("div", { class: "ladder-legend" });
    [["entry", "入场"], ["init", "初始止损 2ATR"], ["chan", "吊灯 −3ATR"], ["stop", "当前止损"]].forEach(([k, t]) => {
      lgd.appendChild(el("span", { class: "lg " + k }, el("i"), t));
    });
    const readout = el("div", { class: "ladder-read" });
    let sel = 0;
    function drawLadder() {
      const p = plist[sel]; if (!p) return;
      const cs = getComputedStyle(document.documentElement);
      const colPrice = (cs.getPropertyValue("--txt-hi") || "#EEF1F5").trim();
      const colEntry = (cs.getPropertyValue("--accent") || "#4F8CFF").trim();
      const colStop  = (cs.getPropertyValue("--proxy") || "#C08A2E").trim();
      const colChan  = (cs.getPropertyValue("--good")   || "#2FB673").trim();
      const price = p.path.slice(), n = price.length;
      const series = [{ values: price, color: colPrice, width: 1.8 }];
      if (p.stop_kind === "price") series.push({ values: p.chan, color: colChan, width: 1.4 });
      const geo = lineChart(cvs, series, { count: n, dates: p.dates, pad: { l: 46, r: 12, t: 12, b: 18 } });
      if (!geo) return;
      const ctx = cvs.getContext("2d");
      function hline(v, color, dash, label) {
        const y = geo.ys(v); ctx.save(); ctx.strokeStyle = color; ctx.lineWidth = 1.2;
        if (dash) ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(geo.pad.l, y + .5); ctx.lineTo(geo.W - geo.pad.r, y + .5); ctx.stroke(); ctx.setLineDash([]);
        ctx.fillStyle = color; ctx.font = "10px 'JetBrains Mono', monospace"; ctx.fillText(label, geo.pad.l + 4, y - 3); ctx.restore();
      }
      hline(p.entry, colEntry, null, "入场 " + p.entry);
      hline(p.stop_now, colStop, null, "止损 " + p.stop_now);
      if (p.stop_kind === "price") hline(p.init_stop, colStop, [3, 3], "初始 2ATR " + p.init_stop);
      readout.innerHTML = "";
      [["方向", p.side === "long" ? "做多" : "做空"], ["桶", p.bucket === "right" ? "右·趋势" : "左·价值"],
        ["浮动", rTxt(p.cur_R)], ["在险", p.open_R + "R"], ["距止损", p.dist_stop_atr + " ATR"],
        ["手数", p.qty.toLocaleString()], ["止损类型", p.stop_kind === "logic" ? "论点破位" : "价格"]].forEach(([a, b]) => readout.appendChild(field(a, b)));
    }
    function redraw() {
      $$(".pos-seg button").forEach((b, i) => b.classList.toggle("on", i === sel));
      drawLadder();
    }
    plist.forEach((p, i) => { const b = el("button", {}, p.symbol.replace(".SH", "") + "·" + (p.bucket === "right" ? "右" : "左") + (p.side === "long" ? "多" : "空")); b.onclick = () => { sel = i; redraw(); }; chips.appendChild(b); });
    cCard.b.appendChild(chips); cCard.b.appendChild(cw); cCard.b.appendChild(lgd); cCard.b.appendChild(readout);
    // 诚实空态：无未平仓持仓时，阶梯 canvas 与分标的表必然是空的 —— 显式写出来，
    // 免得读者把「空白画布」误读成「渲染失败」。与其它面板的空态规则一致（真浏览器实测发现此面板原先无任何说明文字）。
    if (!plist.length) cCard.b.appendChild(el("div", { class: "empty", style: "padding:10px var(--s5) 2px" },
      "当前无未平仓持仓（isolated 口径回放尾部已全部平仓）→ 阶梯图与分标的表为空，不编示例仓。"));
    // 全持仓风险表
    const pt = el("table", { class: "dt pos-table" });
    pt.appendChild(el("thead", {}, el("tr", {}, ["桶", "方向", "入场", "现价", "初始止损", "吊灯", "当前止损", "浮动R", "在险R", "距止损"].map((h, i) => el("th", { class: i >= 7 ? "num" : "" }, h)))));
    const tb = el("tbody");
    plist.forEach((p, i) => {
      const tr = el("tr", { style: "cursor:pointer", onclick: () => { sel = i; redraw(); cCard.b.scrollIntoView({ behavior: "smooth", block: "nearest" }); } });
      tr.appendChild(el("td", {}, el("span", { class: "bkt " + p.bucket }, p.bucket === "right" ? "右" : "左")));
      tr.appendChild(el("td", {}, el("span", { class: "chip " + (p.side === "long" ? "up" : "down") }, p.side === "long" ? "多" : "空")));
      tr.appendChild(el("td", { class: "num" }, p.entry));
      tr.appendChild(el("td", { class: "num" }, p.current));
      tr.appendChild(el("td", { class: "num muted" }, p.stop_kind === "logic" ? "—" : p.init_stop));
      tr.appendChild(el("td", { class: "num muted" }, p.stop_kind === "logic" ? "—" : p.chandelier));
      tr.appendChild(el("td", { class: "num" }, p.stop_now));
      tr.appendChild(el("td", { class: "num " + (p.cur_R > 0 ? "up" : p.cur_R < 0 ? "down" : "flat") }, rTxt(p.cur_R)));
      tr.appendChild(el("td", { class: "num" }, p.open_R + "R"));
      tr.appendChild(el("td", { class: "num" }, p.dist_stop_atr));
      tb.appendChild(tr);
    });
    pt.appendChild(tb);
    cCard.b.appendChild(pt);
    sC.appendChild(cCard.c);
    redraw(); // 初次渲染即绘制默认选中持仓的止损阶梯

    /* ---- D. R 记账 · 20 笔块 ---- */
    const sD = section(sec, "R 记账 · 20 笔样本块", "用 R 记账跨标的可比 · 只看块期望不看单笔");
    const dCard = card(null, null, "");
    const dk = el("div", { class: "kgrid" });
    dk.appendChild(kpi("胜率", Math.round((rl.win_rate || 0) * 100) + "%", { foot: "趋势派常 <40%" }));
    dk.appendChild(kpi("盈亏比", (rl.payoff ?? "—") + " : 1", { foot: "均盈 " + rl.avg_win + "R / 均亏 " + rl.avg_loss + "R" }));
    dk.appendChild(kpi("单笔期望", rTxt(rl.expectancy), { foot: "E = ΣR ÷ N", valueCls: (rl.expectancy > 0 ? "up" : "down") }));
    dk.appendChild(kpi("近 20 块期望", rTxt(rl.block20?.E), { foot: "块 n=" + (rl.block20?.n ?? "—") }));
    dk.appendChild(kpi("最大连亏", (rl.max_consec_loss ?? "—") + " 笔", { foot: "破例登记表已记 " + (rl.max_consec_loss >= 5 ? "触发回纸面" : "未触发") }));
    dCard.b.appendChild(dk);
    const rstrip = el("div", { class: "r-bars" });
    // 注意：rl.trades 是【计数】（166），不是数组；逐笔序列在 rl.r_series。
    // 旧代码对计数调 .forEach 会抛 "is not a function"，整个执行台分区崩掉。
    const rSeries = Array.isArray(rl.r_series) ? rl.r_series : [];
    rSeries.forEach(t => {
      const h = Math.min(100, Math.abs(t.R) / 6 * 100);
      const bar = el("div", { class: "rb " + (t.R >= 0 ? "win" : "loss"), title: fmtDate(t.date) + " · " + rTxt(t.R) });
      bar.appendChild(el("i", { style: "height:" + Math.max(6, h) + "%" })); rstrip.appendChild(bar);
    });
    if (!rSeries.length) rstrip.appendChild(el("div", { class: "empty" }, "逐笔 R 序列未纳入契约（r_ledger.r_series）—— 不画柱，不编分布"));
    dCard.b.appendChild(rstrip);
    dCard.b.appendChild(el("div", { class: "muted", style: "margin-top:8px" }, "每柱 1 笔 · 高度∝|R| · 绿=盈 红=亏：亏小而密、赚大而疏＝凸性来源（此为趋势派典型分布，非承诺未来）"));
    sD.appendChild(dCard.c);

    /* ---- E. 盘前 6 问票据 ---- */
    const sE = section(sec, "盘前 6 问 · GO / NO-GO 票据", "任一不过 = 不开仓（策略脊线前置闸门）");
    const eCard = card(null, null, "");
    const gates = el("div", { class: "gate-list" });
    (ex.ticket || []).forEach(g => {
      const row = el("div", { class: "gk", "data-pass": String(!!g.pass) });
      row.appendChild(el("span", { class: "gk-n" }, g.k));
      row.appendChild(el("span", { class: "gk-q" }, g.q));
      row.appendChild(el("span", { class: "gk-v" }, g.v));
      row.appendChild(el("span", { class: "gk-m" }, g.pass ? "✓" : "✕"));
      gates.appendChild(row);
    });
    eCard.b.appendChild(gates);
    const allPass = (ex.ticket || []).every(g => g.pass);
    const verdict = el("div", { class: "verdict " + (allPass ? "go" : "nogo") },
      allPass ? "GO · 六问全过，可下单（仍先挂止损）" : "NO-GO · 有闸门未过（多为触发/跌停限仓），禁止开仓，等确认或降仓");
    eCard.b.appendChild(verdict);
    eCard.b.appendChild(el("div", { class: "muted", style: "margin-top:10px" }, "ⓘ 六问由本机 BUNDLE.execution 计算（ATR = 真实 Wilder ATR(20)，sizing 来自引擎回放台账 execution._prov；六问中第 3、5 问为构造恒真，非独立闸门），非交易所 ATR / 实盘风控回传。研究/仿真，不构成投资建议。"));
    sE.appendChild(eCard.c);
  };

  /* ---- LAB (研究实验室) ---- */
  RENDER.lab = function (sec, hero) {
    heroMeta(hero, [["消融口径", "leave-one-out"], ["校准分位", Array.isArray(B.calib) && B.calib.length ? B.calib.length + " bin" : "—（未产出）"], ["轮数网格", Array.isArray(B.gain) && B.gain.length ? B.gain.length + " 点" : "—（未产出）"]]);

    const s1 = section(sec, "离一求多 · 边际贡献", "移除某位大师后 ΔR12 累计收益");
    const row = el("div", { class: "grid g2" });
    const ap = card("Ablation", "Δ 累计收益", "");
    const entries = Object.entries(B.ablation || {}).filter(([, v]) => v && isFinite(v.r_ret_delta)).sort((a, b) => b[1].r_ret_delta - a[1].r_ret_delta);
    const maxAbs = Math.max(...entries.map(([, v]) => Math.abs(v.r_ret_delta))) || 1;
    const amt = el("div", { class: "meter" });
    if (!entries.length) amt.appendChild(el("div", { class: "empty" }, "消融数据未产出（ablation 属 meta.mock_fields，与议会是否上线无关），不编数"));
    entries.forEach(([id, v]) => {
      const m = (B.masters || []).find(x => x.id === id);
      amt.appendChild(meterRow((m?.name || id).split(" · ")[0], Math.abs(v.r_ret_delta) / maxAbs * 100,
        fmtPct(v.r_ret_delta, 1), v.r_ret_delta > 0 ? "pass" : "fail"));
    });
    ap.b.appendChild(amt);
    row.appendChild(ap.c);

    const gp = card("轮数 → 信息增益", "对数边际衰减", "flush");
    const gw = el("div", { class: "chart" }); const gcv = el("canvas"); gw.appendChild(gcv); gp.b.appendChild(gw);
    row.appendChild(gp.c);
    s1.appendChild(row);

    const s2 = section(sec, "校准与分歧", "置信度是否兑现 · 大师间方向分歧");
    const row2 = el("div", { class: "grid g2" });
    const cp = card("置信度校准曲线", "预测 vs 实际", "flush");
    const cw = el("div", { class: "chart" }); const ccv = el("canvas"); cw.appendChild(ccv); cp.b.appendChild(cw);
    row2.appendChild(cp.c);

    const vDays = (B.days || []).filter(d => d.views && d.views.length);
    const nMasters = vDays.length ? vDays[vDays.length - 1].views.length : 0;
    const nzDays = vDays.filter(d => d.views.some(v => v.stance !== "flat"));
    const dp = card("大师分歧热力图", vDays.length ? ("近 " + vDays.length + " 决策日 × " + nMasters + " 大师") : "无 views", "");
    dp.b.appendChild(divergenceHeatmap());
    dp.b.appendChild(el("div", { class: "muted", style: "margin-top:8px" },
      vDays.length
        ? ("真数据（days[].views）：窗口内 " + nzDays.length + "/" + vDays.length + " 天有非中性表态"
           + (nzDays.length ? "（" + nzDays.map(d => d.date).join("、") + "）" : "")
           + "，其余各日 " + nMasters + " 位大师全 flat —— 委员会在此窗口近乎全程弃权。")
        : "契约无 days[].views，不画格、不编数。"));
    row2.appendChild(dp.c);
    s2.appendChild(row2);

    // synchronous canvas paint (calib/gain 未产出：空画布诚实空，不编数)
    {
      const gA = Array.isArray(B.gain) ? B.gain : [], cA = Array.isArray(B.calib) ? B.calib : [];
      const gc = gA.map(g => g.rounds), gv = gA.map(g => g.gain);
      const c2 = cssColor("var(--c1)");
      lineChart(gcv, [{ color: c2, values: gv, width: 2, fill: toRgba(c2, .10) }], { count: gc.length, dates: gc.map(String), decimals: 3, noBaseline: true });
      const pred = cA.map(c => c.bin), act = cA.map(c => c.actual);
      lineChart(ccv, [
        { color: cssColor("var(--txt-mute)"), values: pred, width: 1.3 },
        { color: cssColor("var(--c1)"), values: act, width: 2 },
      ], { count: cA.length, dates: cA.map((_, i) => (i + 1) + "位"), decimals: 2 });
    }
  };

  /* ================= Contract gate (D2/D3: no silent mock fallback, hard refuse on mismatch) ================= */
  const EXPECT_CONTRACT = "console-v1", EXPECT_PROTO = "1.1.0-console";
  // 字段清单校验（硬）：bundle 必须自报字段清单，且核心集必须非空。
  // 这是 days 曾从 14 字段静默塌到 5 字段、而旧契约门（只查 4 项）与测试都没拦住的根因。
  const REQUIRED_DAYS_FIELDS = ["date", "state", "views", "chain", "position_w", "risk_halt", "consensus"];
  const REQUIRED_PAPER_DAY_FIELDS = ["date", "strategy", "gate", "in_pool", "action", "position", "orders", "freshness", "regime_whitelist"];
  // 顶层键核心集：bundle 必须自报且全部存在（防止构建掉键 —— 这正是 README 契约块漏声明
  // `alerts`（18 键只写 17）时没有任何机制能发现的盲区）
  const REQUIRED_BUNDLE_KEYS = ["_contract_version", "perf", "health", "ablation", "gain", "calib", "state_acceptance", "meta", "execution", "alerts", "curves", "chain_sample", "ledger", "scoreboard", "states", "masters", "live_run", "paper_day"];
  function contractError() {
    if (!window.BUNDLE) return "BUNDLE 缺失：bundle_real.js 未加载（查 17:15 链），已禁回落 data.js，不播假数";
    if (!B.perf) return "perf 缺失：不是合法 bundle";
    if (!(B.curves?.master_R12?.dates?.length)) return "master_R12 空轴：构建坏包，拒渲染";
    const pv = B.meta?.protocol_version, cv = B._contract_version;
    if (pv !== EXPECT_PROTO || cv !== EXPECT_CONTRACT)
      return "契约不符：包 " + cv + "/" + pv + "，终端要 " + EXPECT_CONTRACT + "/" + EXPECT_PROTO + "（先重建 bundle）";
    const df = B.meta?.days_fields;
    if (!df) return "meta.days_fields 缺失：bundle 未自报字段清单，无法校验 days 契约（先重建 bundle）";
    const missing = REQUIRED_DAYS_FIELDS.filter(k => !(k in df) || !(df[k] > 0));
    if (missing.length) return "days 核心字段缺失：" + missing.join(" / ") + " —— 构建坏包，拒渲染";
    const pdf = B.meta?.paper_day_fields || [];
    const pmissing = REQUIRED_PAPER_DAY_FIELDS.filter(k => !pdf.includes(k));
    if (pmissing.length) return "paper_day 声明字段缺失：" + pmissing.join(" / ") + " —— 构建坏包，拒渲染";
    const bk = B.meta?.bundle_keys;
    if (!bk) return "meta.bundle_keys 缺失：bundle 未自报顶层键清单，无法校验掉键（先重建 bundle）";
    const kmissing = REQUIRED_BUNDLE_KEYS.filter(k => !bk.includes(k));
    if (kmissing.length) return "bundle 顶层键缺失：" + kmissing.join(" / ") + " —— 构建坏包，拒渲染";
    const kabsent = REQUIRED_BUNDLE_KEYS.filter(k => !(k in B));
    if (kabsent.length) return "bundle 自报有但实际不存在：" + kabsent.join(" / ") + " —— 构建坏包，拒渲染";
    return null;
  }
  // days 内容校验（懒加载到货后才跑；boot 时 days 必然为空，故不能并入 contractError）
  function daysError() {
    const d = B.days || [];
    if (!d.length) return "days 为空：bundle_days.js 未加载或构建坏包，拒渲染";
    const miss = REQUIRED_DAYS_FIELDS.filter(k => !d.some(x => x[k] !== undefined));
    if (miss.length) return "days 核心字段全缺：" + miss.join(" / ") + " —— 构建坏包，拒渲染";
    return null;
  }
  function paintContractFail(err) {
    const main = $("#main"); if (!main) return;
    main.innerHTML = "";
    const wrap = el("div", { class: "view", id: "view-contract" });
    const bar = el("div", { style: "margin:24px;padding:16px;border:2px solid var(--crisis,#e5484d);background:var(--surface);max-width:640px" });
    bar.appendChild(el("div", { style: "font-weight:700;margin-bottom:8px" }, "数据契约未通过，已拒渲染（不回落假数据）"));
    bar.appendChild(el("div", { class: "muted", style: "margin-bottom:12px" }, err));
    const btn = el("button", { class: "btn sm primary", onclick: () => go("datasrc") }, "查看数据源诊断");
    bar.appendChild(btn);
    wrap.appendChild(bar); main.appendChild(wrap);
    const pt = $("#page-title"); if (pt) pt.textContent = "契约未通过";
  }

  /* ================= Router ================= */
  function go(id) {
    const err = contractError();
    if (err) {
      if (id !== "datasrc") { paintContractFail(err); return; }
    }
    const v = VIEWS.find(x => x.id === id) || VIEWS[0];
    state.view = v.id;
    wsApi = null;
    $$(".rail .item").forEach(a => a.classList.toggle("active", a.dataset.v === v.id));
    const pt = $("#page-title"); if (pt) pt.textContent = v.title;
    const { body, meta } = viewShell(v);
    clearInterval(chainTimer);
    (RENDER[v.id] || (() => {}))(body, meta);
    if (location.hash.slice(1) !== v.id) history.replaceState(null, "", "#" + v.id);
  }
  let chainTimer = null;

  /* ================= Preferences ================= */
  const PREF = {
    get(k, d) { try { return localStorage.getItem("mtq:v1:" + k) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("mtq:v1:" + k, v); } catch (e) {} },
  };
  function applyPrefs() {
    const root = document.documentElement;
    root.dataset.theme   = PREF.get("theme", "dark");
    root.dataset.colors  = PREF.get("colors", "cn");
    root.dataset.density = PREF.get("density", "comfortable");
    syncToggleLabels();
  }
  function syncToggleLabels() {
    const cn = (document.documentElement.dataset.colors || "cn") === "cn";
    const cl = $("#color-label"); if (cl) cl.textContent = cn ? "红涨绿跌" : "绿涨红跌";
    const compact = document.documentElement.dataset.density === "compact";
    const dt = $("#density-toggle"); if (dt) dt.textContent = compact ? "紧凑" : "舒适";
    const tt = $("#theme-toggle"); if (tt) tt.textContent = document.documentElement.dataset.theme === "dark" ? "☀" : "◐";
  }

  /* ================= Command palette ================= */
  function initCmdk() {
    const overlay = $("#cmdk-overlay"), input = $("#cmdk-input"), list = $("#cmdk-list");
    let sel = 0, rows = [];

    function registry() {
      const items = [];
      VIEWS.forEach(v => items.push({ group: "视图", ico: v.icon, label: v.title, hint: v.eyebrow, run: () => go(v.id) }));
      items.push(
        { group: "操作", ico: "⇄", label: "切换涨跌色方向", hint: "红涨绿跌 ⇄ 绿涨红跌", run: () => $("#color-toggle").click() },
        { group: "操作", ico: "▤", label: "切换信息密度", hint: "舒适 ⇄ 紧凑", run: () => $("#density-toggle").click() },
        { group: "操作", ico: "◐", label: "切换明暗主题", hint: "dark ⇄ light", run: () => $("#theme-toggle").click() }
      );
      (B.masters || []).forEach(m => items.push({
        group: "大师", ico: "✳", label: m.name, hint: "命中率 " + ((B.scoreboard?.[m.id]?.hit_rate || 0) * 100).toFixed(0) + "%", run: () => go("council") }));
      (B.days || []).slice(-30).reverse().forEach(d => items.push({
        group: "决策日", ico: "▸", label: d.date + " · " + (STATE_CN[d.state] || d.state), hint: "consensus " + (d.consensus == null ? "—" : (+d.consensus).toFixed(2)),
        run: () => { go("chain"); setTimeout(() => { const s = $("#chain-day"); if (s) { s.value = d.date; s.dispatchEvent(new Event("change")); } }, 80); } }));
      (B.ledger || []).slice(0, 42).forEach(r => items.push({
        group: "台账", ico: "≣", label: r.order_id + " · " + r.symbol, hint: r.side + " " + r.status,
        run: () => { go("ledger"); setTimeout(() => { const q = $("#ledger-search"); if (q) { q.value = r.order_id; q.dispatchEvent(new Event("input")); } }, 80); } }));
      return items;
    }
    function fuzzy(q, text) {
      if (!q) return 1;
      q = q.toLowerCase(); text = text.toLowerCase();
      if (text.includes(q)) return 3;
      let i = 0; for (const ch of text) if (ch === q[i]) i++;
      return i === q.length ? 2 : 0;
    }
    function render(q) {
      rows = registry().map(it => ({ it, sc: fuzzy(q, it.label + it.group + (it.hint || "")) }))
        .filter(x => x.sc > 0).sort((a, b) => b.sc - a.sc).slice(0, 40).map(x => x.it);
      sel = 0;
      list.innerHTML = "";
      let lastG = null;
      rows.forEach((r, i) => {
        if (r.group !== lastG) { lastG = r.group; list.appendChild(el("div", { class: "section" }, r.group)); }
        const row = el("div", { class: "row" + (i === sel ? " sel" : "") },
          el("span", { class: "ico" }, r.ico), el("span", {}, r.label),
          r.hint ? el("span", { class: "hint" }, r.hint) : null);
        row.onclick = () => { close(); r.run(); };
        row.onmousemove = () => { sel = i; mark(); };
        list.appendChild(row);
      });
      if (!rows.length) list.appendChild(el("div", { class: "empty" }, "无匹配"));
    }
    function mark() { $$(".row", list).forEach((n, i) => n.classList.toggle("sel", i === sel)); }
    function open() { overlay.classList.add("on"); input.value = ""; render(""); input.focus(); }
    function close() { overlay.classList.remove("on"); }
    function exec() { const r = rows[sel]; if (r) { close(); r.run(); } }

    $("#go-trigger").addEventListener("click", open);
    input.addEventListener("input", () => render(input.value.trim()));
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    document.addEventListener("keydown", e => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); overlay.classList.contains("on") ? close() : open(); return; }
      if (!overlay.classList.contains("on")) return;
      if (e.key === "Escape") close();
      else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(sel + 1, rows.length - 1); mark(); }
      else if (e.key === "ArrowUp")   { e.preventDefault(); sel = Math.max(sel - 1, 0); mark(); }
      else if (e.key === "Enter")     { e.preventDefault(); exec(); }
    });
  }

  /* ================= Keyboard (terminal-first) ================= */
  function toggleHelp(force) {
    const ov = $("#keyhelp-overlay"); if (!ov) return;
    const on = (force == null) ? !ov.classList.contains("on") : force;
    ov.classList.toggle("on", on);
  }
  function initKeys() {
    const kt = $("#key-toggle"); if (kt) kt.addEventListener("click", () => toggleHelp());
    $$(".keyhelp-close").forEach(b => b.addEventListener("click", () => toggleHelp(false)));
    const hov = $("#keyhelp-overlay");
    if (hov) hov.addEventListener("click", e => { if (e.target === hov) toggleHelp(false); });

    document.addEventListener("keydown", e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;              // let ⌘K & chords through
      const t = e.target, tag = (t.tagName || "").toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || t.isContentEditable) return;
      if ($("#cmdk-overlay")?.classList.contains("on")) return;    // palette owns keys while open
      if (e.key === "Escape") { toggleHelp(false); return; }
      if ($("#keyhelp-overlay")?.classList.contains("on")) { if (e.key === "?") { e.preventDefault(); toggleHelp(false); } return; }
      if (e.key === "?") { e.preventDefault(); toggleHelp(true); return; }
      if (e.key.toLowerCase() === "a") { if (aiApi) { e.preventDefault(); aiApi.toggle(); } return; }
      if (/^[1-9]$/.test(e.key)) { const v = VIEWS[+e.key - 1]; if (v) { e.preventDefault(); go(v.id); } return; }
      if ($("#drawer-overlay")?.classList.contains("on")) return;  // drawer open: no workspace scrub
      if (state.view === "workspace" && wsApi) {
        if (e.key === "j" || e.key === "ArrowRight" || e.key === "]") { e.preventDefault(); wsApi.move(1); }
        else if (e.key === "k" || e.key === "ArrowLeft" || e.key === "[") { e.preventDefault(); wsApi.move(-1); }
        else if (e.key === "t") { wsApi.today(); }
      }
    });
  }

  /* ================= AI 助手（本地 · 基于 BUNDLE 作答 · 不联网 · 不编数据） =================
     answer(raw) 只做两件事：把问题映射到（a）一个术语解释 或（b）一次对真实 BUNDLE 字段的读取，
     再用 DOM 节点渲染（值一律走 textContent，无注入面）。数据里没有就明说不知道。
     留 answer() 这一处接口：将来接真模型时，把 answer() 换成 async 调用即可，UI 不变。 */
  let aiApi = null;

  const fmtC = c => (c >= 0 ? "+" : "") + (+c).toFixed(3);
  const pctS = x => (x == null || isNaN(x)) ? "—" : (x >= 0 ? "+" : "") + (x * 100).toFixed(1) + "%";
  const numS = (x, d = 2) => (x == null || isNaN(x)) ? "—" : (+x).toFixed(d);
  const latestDay = () => (B.days || []).at(-1) || null;
  const liveStateNow = () => B.live_run?.state || latestDay()?.state || null;
  const firstName = g => (g || "").split(" · ")[0];
  function perfVal(f) {
    const p = B.perf?.strategies?.master_R12; if (!p || p[f] == null) return null;
    return (f === "mdd" || f === "cagr" || f === "ret") ? "R12 = " + pctS(p[f]) : "R12 = " + numS(p[f]);
  }
  function dayFromQ(q) {
    const m = (q || "").match(/20\d\d-\d\d-\d\d/);
    if (m) { const d = (B.days || []).find(x => x.date === m[0]); if (d) return d; }
    return latestDay();
  }

  // 单一数据源：界面"容易被误读处" → 当前真实状态。risk 视图面板与 AI 助手都读它，保证不重复、不编造。
  function honestyRows() {
    const h = B.health || {};
    const fr = {}; (B.paper_day?.freshness || []).forEach(x => fr[x.key] = x);
    const pctOf = s => ((s || "").match(/[\d.]+%/) || ["—"])[0];
    return [
      { level: h.deliberation?.status === "ok" ? "real" : (Object.keys(B.scoreboard || {}).length ? "proxy" : "warn"), field: "health.deliberation",
        claim: "R1–R12 多大师审议在真实收敛、无中断",
        actual: (() => {
          const n = Object.keys(B.scoreboard || {}).length;
          const vd = (B.days || []).filter(d => d.views).length;
          const ch = (B.days || []).filter(d => d.chain).length;
          return "议会选票/记分牌已上线（" + n + " 位大师有实测命中率）；链 days[].chain 产出 " + ch + "/" + vd + " 天，但为**单轮规则投票**（rounds=1、无相位耗时），非多轮审议。bundle 自报：" + (h.deliberation?.detail || "—");
        })() },
      { level: h.ledger_assoc?.status === "ok" ? "real" : "warn", field: "health.ledger_assoc",
        claim: "每笔决策可反查 decision→signal→order", actual: h.ledger_assoc?.detail || "—" },
      { level: "proxy", field: "paper_day.freshness.valuation",
        claim: "估值 / 基本面已入模", actual: (fr.valuation?.source === "proxy:price") ? "估值仍为 price 代理（proxy:price），未接真实 PE 入模" : (fr.valuation?.source || "—") },
      { level: (h.risk_events?.status === "ok" && h.drawdown?.status === "ok") ? "real" : "warn", field: "health.risk_events / drawdown",
        claim: "三道风险闸会实际拦仓", actual: "触发率 " + pctOf(h.risk_events?.detail) + " · " + (h.drawdown?.detail || "") },
      { level: "warn", field: "perf / data.js",
        claim: "绩效数字 = 实盘业绩", actual: "否，非实盘；当前为真实腾讯K线回测。执行台 ATR / sizing 为真实行情指标 + 引擎回放台账（execution._prov 实测），非 seeded mock" },
      { level: "proxy", field: "costs",
        claim: "税费全计", actual: "佣金万0.5+滑点5bp+现金1%已计；ETF无印花税；个人资本利得税现行无，政策变则重算" },
      { level: "proxy", field: "costs.impact",
        claim: "冲击成本已计", actual: "未建模；实测：511010价差中位1.4bp（5bp够用），但单笔4千股≈11%日量平方根冲击约6~7bp、低估1~2bp/笔；权益压力日价差15bp+（vol分位>90%影子切15bp，引擎仍恒5bp）" },
      { level: "gap", field: "scoreboard",
        claim: "每位大师有独立 Sharpe", actual: "契约只有 n / 命中率 / 均置信，无单大师 Sharpe（可信度用命中率）" },
      { level: "gap", field: "ledger / meta",
        claim: "展示逐标的真实持仓", actual: "账本「持仓」页 = 目标暴露（state→position 映射），非逐标的持仓" },
      { level: "proxy", field: "days（真行情）",
        claim: "决策可复现", actual: "真行情重跑可复现（更新链确定性），非随机种子；逐字节重放需接引擎后端" },
      { level: "proxy", field: "days.consensus",
        claim: "推演图谱净共识线", actual: "影子加权（置信加权符号平均，≥2票，days.consensus_shadow=true），从未交易，不驱动仓位" },
    ];
  }
  const HON = { real: "✓", proxy: "~", warn: "!", gap: "×" };
  function honestyParts() {
    return [
      { t: "h", v: "宣称 vs 实测 · 这套系统的边界" },
      { t: "p", v: "我不粉饰——下面是界面上容易被误读的地方，右侧是当前真实状态（本机 BUNDLE 实测，非套话）：" },
      { t: "hon", rows: honestyRows() },
      { t: "cite", v: "来源：health / paper_day.freshness / scoreboard / meta（研究模拟，不构成投资建议）" },
    ];
  }

  const GLOSS = [
    { keys: ["共识度", "consensus", "共识"], name: "共识度 consensus",
      text: "多大师 R1–R12 逐轮加权后的净判断，取值 −1（极度看空）… 0（中性）… +1（极度看多）。不是简单投票，而是按各位 |权重| 加权的结果：|共识| 越大=委员会越一致，越小=分歧越大。",
      val: () => { const d = latestDay(); return d && ("最新 " + d.date + " = " + (d.consensus == null ? "—（无净共识数据）" : fmtC(d.consensus)) + "（" + (STATE_CN[d.state] || d.state) + "）"); } },
    { keys: ["p_up", "p↑", "看涨倾向", "上涨概率"], name: "看涨倾向 p_up",
      text: "单个大师认为“上涨”的概率（0~1，0.5=中性）。契约里 p_up ≈ 0.5 + 共识×0.3 + 噪声，天然围绕 0.5 波动、区分度不大——这也是推演图谱用“置信度”画条长、而非用 p_up 的原因。",
      val: () => { const v = (latestDay()?.views || [])[0]; return v && ("示例 " + firstName(v.guru) + " = " + (v.p_up == null ? "—" : (+v.p_up).toFixed(2))); } },
    { keys: ["权重", "贡献度", "贡献", "weight"], name: "权重 / 贡献度",
      text: "weight = 立场方向 × 置信度：看多为 +conf、看空为 −conf、中性为 0。某大师“对共识的贡献”= 其 |权重| 占当日所有 |权重| 之和的比例，代表它对最终共识的影响力。",
      val: () => null },
    { keys: ["置信度", "置信", "conf", "confidence"], name: "置信度 conf",
      text: "单个大师对自己立场的把握程度（0.52~0.90）。置信越高，权重绝对值越大，在推演图谱里条越长。",
      val: () => null },
    { keys: ["命中率", "hit_rate", "战绩", "scoreboard"], name: "历史命中率 hit_rate",
      text: "scoreboard 统计：该大师过去 n 次观点里，方向与随后 20 日实际涨跌一致的比例。契约只有 n / hit_rate / avg_conf，没有“单大师 Sharpe”，所以界面用命中率做可信度参考。",
      val: () => { const s = B.scoreboard || {}; const t = Object.entries(s).sort((a, b) => b[1].hit_rate - a[1].hit_rate)[0]; const m = (B.masters || []).find(x => x.id === t?.[0]); return t && ("最高 " + (m ? firstName(m.name) : t[0]) + " = " + (t[1].hit_rate * 100).toFixed(1) + "%（n=" + t[1].n + "）"); } },
    { keys: ["regime", "市场状态", "四态", "牛市", "熊市", "震荡", "危机"], name: "市场状态 / regime",
      text: "四态：牛市 / 熊市 / 震荡 / 危机（固定语义色标注，不随涨跌色开关变化）。状态决定“共识→仓位”的映射参数(slope/intercept/cap/floor)，危机态仓位被压到很低。",
      val: () => { const s = liveStateNow(); return s && ("当前 = " + (STATE_CN[s] || s)); } },
    { keys: ["position_w", "目标仓位", "仓位"], name: "目标仓位 position_w",
      text: "当日决策的目标暴露（0~1）。由 共识 × 当前市场状态的映射参数得出，并受 cap/floor 约束；危机态几乎空仓。",
      val: () => { const d = latestDay(); return d && ("最新 = " + (d.position_w == null ? "—（无仓位数据）" : Math.round(+d.position_w * 100) + "%")); } },
    { keys: ["sharpe", "夏普"], name: "Sharpe（夏普比率）",
      text: "每承担一单位波动换来的超额收益，越高越好；≈(年化收益 − 无风险) / 年化波动。属长期统计，短期看意义有限。",
      val: () => perfVal("sharpe") },
    { keys: ["calmar", "卡玛"], name: "Calmar",
      text: "年化收益 ÷ 最大回撤绝对值，衡量“赚多少换多深回撤”，越大越好。",
      val: () => perfVal("calmar") },
    { keys: ["最大回撤", "mdd", "回撤"], name: "最大回撤 MDD",
      text: "净值从峰到谷的最大跌幅（负值），风险的核心刻度；回撤闸阈值 −15%。",
      val: () => perfVal("mdd") },
    { keys: ["年化", "cagr"], name: "CAGR 年化",
      text: "把区间累计收益折算成每年的复合增长率。",
      val: () => perfVal("cagr") },
    { keys: ["换手", "turnover"], name: "换手率",
      text: "区间内平均仓位调整强度，越高=调仓越频繁、成本越高。",
      val: () => perfVal("turnover") },
    { keys: ["超额", "alpha", "买入持有", "基准", "buy_hold", "跑赢"], name: "超额收益 vs 买入持有",
      text: "主链路 R12 相对“买入持有 000300”基准多赚/少赚的部分，是判断系统有没有真正创造价值的核心对照。",
      val: () => { const S = B.perf?.strategies; return S && ("超额 = " + pctS((S.master_R12.ret || 0) - (S.buy_hold.ret || 0))); } },
    { keys: ["r12", "轮数", "rounds", "收敛", "审议", "r1", "r72"], name: "R1–R12 审议轮数",
      text: "R1=首轮立场，逐轮 发言→质疑→回应→红队→计票，R12=收敛后的最终共识。轮数越多信息增益边际递减（研究实验室有信息增益曲线）。思维链路的“收敛脊线”就是这 12 轮共识轨迹。",
      val: () => null },
    { keys: ["少数派", "minority"], name: "少数派报告",
      text: "与共识方向相反、但置信最高的那位大师——用来对抗群体趋同，防止委员会把噪声当信号。",
      val: () => { const mr = latestDay()?.minority_report; return mr && ("最新：" + firstName(mr.guru) + " " + (STANCE_CN[mr.stance] || mr.stance) + "（置信 " + Math.round(mr.conf * 100) + "%）"); } },
    { keys: ["风控", "风险闸", "闸门", "risk_gate", "halt", "回撤闸", "波动闸", "流动性闸", "红队", "redteam"], name: "三道风险闸",
      text: "在共识之上再套硬约束：回撤闸(阈值 −15%)、波动闸(vol_z<3.0)、流动性闸(参与率上限)。任一不过 → 降档或 halt，仓位不升反降。红队则在计票前专门压力测试最脆弱的假设。",
      val: () => null },
    { keys: ["provenance", "freshness", "数据源", "新鲜度", "溯源", "proxy", "cache", "stale"], name: "数据新鲜度 / 溯源",
      text: "每个字段标注来源与时效：real(实时源) / cache(缓存) / proxy(代理值，如估值目前仍用 price 代理) / stale(过期)。用固定语义色，避免把“数据源”误读成“盈亏”。",
      val: () => null },
    { keys: ["消融", "ablation", "离一求多"], name: "消融 ablation",
      text: "每次拿掉一位大师，看整体收益 / Sharpe / 回撤的变化——用来判断谁真正有贡献、谁只是噪声。",
      val: () => null },
    { keys: ["校准", "calib", "calibration"], name: "置信度校准",
      text: "“说 70% 把握”的预测，历史上是不是真有约 70% 兑现。曲线越贴近对角线，说明置信越可信。",
      val: () => null },
    { keys: ["净值", "nav", "曲线", "curves"], name: "净值曲线 NAV",
      text: "起始归一为 1 的资产价值曲线；工作台/绩效里用它对照 R12、买入持有与各消融策略。",
      val: () => null },
    { keys: ["decision_id", "关联", "signal_id", "order_id", "反查"], name: "关联 ID（decision→signal→order）",
      text: "每笔委托都带三段 ID：决策(decision)→信号(signal)→委托(order)，用来把“为什么下这单”一路反查回具体的推演记录。",
      val: () => null },
  ];
  function glossMatch(q, n) {
    let best = null, bl = 0;
    GLOSS.forEach(g => g.keys.forEach(k => {
      const hit = q.includes(k) || n.includes(k.toLowerCase());
      if (hit && k.length > bl) { best = g; bl = k.length; }
    }));
    return best;
  }

  const NAVW = {
    workspace: ["工作台", "交易台", "行情", "主屏", "workspace"], execution: ["执行台", "下单", "仓位计算", "止损", "吊灯", "敞口", "熔断", "R记账", "execution"], performance: ["绩效", "回测", "净值表现", "performance"],
    council: ["推演图谱", "天平", "立场", "council", "大师观点", "图谱"], chain: ["思维链", "链路", "回放", "chain"],
    lab: ["实验室", "消融", "校准", "研究实验", "lab"], ledger: ["台账", "成交记录", "ledger"], risk: ["风控", "风险闸", "元数据", "仓位映射", "risk"],
  };
  function navMatch(q) {
    for (const v of VIEWS) { const ws = NAVW[v.id] || []; if (q.includes(v.title) || ws.some(w => q.includes(w))) return v.id; }
    return null;
  }

  const QUICK = ["这个系统怎么运作？", "今天的共识怎么看？", "R12 表现如何？", "谁的历史命中率最高？", "这套系统哪里没做到？", "现在是什么市场状态？", "什么是共识度？", "今天买了什么？", "打开思维链路"];

  function introParts() {
    return [
      { t: "h", v: "推演助手 · 本地" },
      { t: "p", v: "我只根据你屏幕上加载的真实数据（BUNDLE）回答，不联网、不编数字；答不上来会直说。" },
      { t: "p", v: "我可以帮你：" },
      { t: "list", items: ["解释任意指标/字段的含义与算法（共识度、p↑、权重/贡献、命中率、Sharpe、最大回撤、三道风控闸…）", "复述某个决策日委员会怎么想（多/空/中人数、主导观点、少数派），并列出我引用了哪些字段", "报绩效：R12 主链路 vs 买入持有的关键数与超额", "看大师战绩排名、当前市场状态、目标仓位与挂单溯源", "坦白这套系统的边界与易误读处（宣称 vs 实测）", "带你跳转到对应视图"] },
      { t: "p", v: "先试这几个：" },
      { t: "chips", items: QUICK.slice(0, 5).map(x => ({ label: x, ask: x })) },
    ];
  }
  function overviewParts() {
    return [
      { t: "h", v: "这套系统怎么运作" },
      { t: "p", v: "内核是一条「多大师推演 → 共识加权 → 风控约束 → 撮合记账」的链路，全部本地模拟运行：" },
      { t: "list", items: [
        "① 行情与特征：取指数/ETF 价格，估值字段目前多为 price 代理（provenance=proxy:price）。",
        "② 多大师审议 R1–R12：12 位风格各异的大师（欧奈尔 / 格雷厄姆 / 索罗斯…）逐轮 发言→质疑→回应→红队→计票，收敛成当日共识(−1~+1)。",
        "③ 共识→仓位：按当前市场状态(牛/熊/震荡/危机)的映射参数，把共识换算成目标仓位(0~1)。",
        "④ 三道风险闸：回撤 / 波动 / 流动性硬约束，不过关就降档或 halt。",
        "⑤ 信号→委托→台账：生成 510300/000300 挂单，成交或拒单都带 decision→signal→order 关联 ID 可反查。"] },
      { t: "p", v: "对应到左侧 7 个视图，想深看哪一块点一下即可：" },
      { t: "chips", items: VIEWS.map(v => ({ label: v.icon + " " + v.title, ask: "打开" + v.title })) },
      { t: "cite", v: "来源：meta / days / chain / ledger（全 BUNDLE 推导）" },
    ];
  }
  function navParts(id) {
    const v = VIEWS.find(x => x.id === id) || {};
    return [{ t: "h", v: "已切换 → " + (v.title || id) }, { t: "p", v: (v.subtitle || "").slice(0, 140) }, { t: "p", v: "关于这块的具体数据，直接问我即可。" }];
  }
  function glossParts(g) {
    const parts = [{ t: "h", v: g.name }, { t: "p", v: g.text }];
    const val = g.val && g.val();
    if (val) parts.push({ t: "kv", rows: [["当前", val]] });
    parts.push({ t: "cite", v: "来源：术语表 + BUNDLE 实测值（非投资建议）" });
    return parts;
  }
  function perfParts() {
    const S = B.perf?.strategies; if (!S) return null;
    const p = S.master_R12, bh = S.buy_hold, alpha = (p.ret || 0) - (bh.ret || 0);
    return [
      { t: "h", v: "回测绩效 · R12 主链路" },
      { t: "p", v: "窗口 " + (B.perf?.window?.start || "—") + " → " + (B.perf?.window?.end || "—") + "（" + (B.perf?.window?.trading_days || "?") + " 交易日）：" },
      { t: "kv", rows: [["累计收益", pctS(p.ret)], ["年化 CAGR", pctS(p.cagr)], ["Sharpe", numS(p.sharpe)], ["最大回撤", pctS(p.mdd)], ["Calmar", numS(p.calmar)], ["换手", numS(p.turnover) + "×"], ["买入持有 基准", pctS(bh.ret)], ["超额 vs 基准", pctS(alpha)]] },
      { t: "p", v: alpha >= 0 ? "主链路跑赢买入持有基准 " + pctS(alpha) + "。" : "主链路暂时落后基准 " + pctS(alpha) + "——超额为负时，回看消融与校准判断是否值得。" },
      { t: "proc", rows: [["perf.strategies.master_R12.ret", pctS(p.ret)], ["perf.strategies.buy_hold.ret", pctS(bh.ret)], ["perf.window.trading_days", (B.perf?.window?.trading_days || "?") + " 日"], ["master_R12.sharpe / mdd", numS(p.sharpe) + " / " + pctS(p.mdd)]] },
      { t: "chips", items: [{ label: "打开净值与绩效", ask: "打开净值与绩效" }, { label: "什么是超额收益？", ask: "什么是超额收益" }] },
      { t: "cite", v: "来源：perf.strategies（净值与绩效视图）· 以上数字为真实腾讯K线回测，非实盘" },
    ];
  }
  function scoreParts() {
    const s = B.scoreboard || {};
    const arr = (B.masters || []).map(m => ({ m, ...(s[m.id] || {}) })).filter(x => x.hit_rate != null).sort((a, b) => b.hit_rate - a.hit_rate);
    return [
      { t: "h", v: "大师战绩（按历史命中率）" },
      { t: "list", items: arr.slice(0, 6).map((x, i) => (i + 1) + ". " + firstName(x.m.name) + " — 命中率 " + (x.hit_rate * 100).toFixed(1) + "% · 样本 " + x.n + " · 均置信 " + numS(x.avg_conf, 2)) },
      { t: "p", v: "注：契约里每位大师只有 n / 命中率 / 均置信，没有“单大师 Sharpe”，所以可信度用命中率衡量。" },
      { t: "proc", rows: [["scoreboard." + (arr[0]?.m?.id || "?") + ".hit_rate", arr[0] ? (arr[0].hit_rate * 100).toFixed(1) + "%" : "—"], ["masters.length", (B.masters || []).length + " 位"], ["scoreboard 字段", "n / hit_rate / avg_conf（无单大师 Sharpe）"]] },
      { t: "chips", items: [{ label: "打开推演图谱", ask: "打开推演图谱" }] },
      { t: "cite", v: "来源：scoreboard + masters" },
    ];
  }
  function stateParts(q) {
    const d = dayFromQ(q); if (!d) return null;
    const st = d.state, mm = B.meta?.[st];
    const parts = [{ t: "h", v: "市场状态 · " + (STATE_CN[st] || st) }, { t: "p", v: (d.date || "当前") + " 判定为「" + (STATE_CN[st] || st) + "」。状态决定“共识→仓位”的映射：" }];
    if (mm) parts.push({ t: "kv", rows: [["slope 斜率", numS(mm.slope)], ["intercept 截距", numS(mm.intercept)], ["cap 上限", numS(mm.cap)], ["floor 下限", numS(mm.floor)]] });
    parts.push({ t: "p", v: "四态一览：牛市(高暴露) · 震荡(中性) · 熊市(压缩) · 危机(几乎空仓)。" });
    const sa = B.state_acceptance; if (sa) parts.push({ t: "p", v: "标注验收：与人工一致 " + (sa.agreement_with_manual == null ? "—" : Math.round(sa.agreement_with_manual * 100) + "%") + " · 平均持续 " + (sa.hysteresis_days_avg == null ? "—" : numS(sa.hysteresis_days_avg, 1) + " 天") + " · 危机召回 " + (sa.crisis_recall == null ? "—" : Math.round(sa.crisis_recall * 100) + "%") + "。" });
    parts.push({ t: "proc", rows: [["days.state", STATE_CN[st] || st], ["meta." + st, mm ? "slope " + numS(mm.slope) + " · cap " + numS(mm.cap) : "—"], ["state_acceptance.agreement", sa ? Math.round(sa.agreement_with_manual * 100) + "%" : "—"]] });
    parts.push({ t: "chips", items: [{ label: "打开风控与元数据", ask: "打开风控与元数据" }, { label: "当前目标仓位？", ask: "现在目标仓位多少" }] });
    parts.push({ t: "cite", v: "来源：days.state + meta + state_acceptance" });
    return parts;
  }
  function posParts(q) {
    const pd = B.paper_day; if (!pd) return null;
    const dy = (B.days || []).find(d => d.date === pd.date) || {};
    const rh = pd.risk_halt ?? dy.risk_halt;
    const lg = B.ledger || []; const filled = lg.filter(r => r.status === "filled").length, rej = lg.filter(r => r.status === "rejected").length;
    const parts = [{ t: "h", v: "最新决策卡 · " + pd.date },
      { t: "kv", rows: [["目标仓位", pd.position?.target_w == null ? "—" : Math.round(+pd.position.target_w * 100) + "%"], ["共识", dy.consensus == null ? "—" : fmtC(dy.consensus)], ["市场状态", STATE_CN[dy.state] || dy.state || "—"], ["风险 halt", rh == null ? "—" : rh ? "是" : "否"]] }];
    if (pd.orders && pd.orders.length) {
      parts.push({ t: "p", v: "挂单 " + pd.orders.length + " 笔：" });
      pd.orders.forEach(o => parts.push({ t: "card", title: (o.side === "buy" ? "买入 " : o.side === "sell" ? "卖出 " : o.side + " ") + o.symbol, tag: "× " + o.qty + " @ " + o.limit_price, detail: o.note || "", src: "paper_day.orders" }));
    }
    if (pd.freshness && pd.freshness.length) {
      parts.push({ t: "p", v: "数据新鲜度 / 溯源：" });
      pd.freshness.forEach(f => parts.push({ t: "card", title: f.key, tag: (f.source || "").split(":")[0], detail: f.source + (f.age_days ? " · " + f.age_days + " 天前" : " · 今日"), src: "paper_day.freshness" }));
    }
    parts.push({ t: "p", v: "台账近 90 日：成交 " + filled + " 笔 · 拒单 " + rej + " 笔（每笔带 decision→signal→order 关联 ID 可反查）。" });
    parts.push({ t: "proc", rows: [["paper_day.position.target_w", pd.position?.target_w == null ? "—" : Math.round(+pd.position.target_w * 100) + "%"], ["paper_day.orders.length", (pd.orders || []).length + " 笔"], ["ledger 成交/拒单", filled + " / " + rej]] });
    parts.push({ t: "chips", items: [{ label: "打开交易台账", ask: "打开交易台账" }] }, { t: "cite", v: "来源：paper_day + ledger" });
    return parts;
  }
  function councilParts(q) {
    const d = dayFromQ(q); if (!d) return null;
    const vs = d.views || []; if (!vs.length) return [{ t: "p", v: d.date + " 无发言记录。" }];
    if (d.consensus == null) return [{ t: "h", v: d.date + " · " + (STATE_CN[d.state] || d.state) }, { t: "p", v: "个体观点 " + vs.length + " 条已记录（见推演图谱），净共识待加权函数，不编合力。" }, { t: "chips", items: [{ label: "打开推演图谱", ask: "打开推演图谱" }] }];
    const nL = vs.filter(v => v.stance === "long").length, nS = vs.filter(v => v.stance === "short").length, nF = vs.filter(v => v.stance === "flat").length;
    const cons = d.consensus, mag = Math.abs(cons);
    const meaning = mag >= 0.5 ? "委员会较一致看" + (cons > 0 ? "多" : "空") : mag >= 0.2 ? "偏向看" + (cons > 0 ? "多" : "空") + "，但分歧明显" : "接近中性 / 分歧大";
    const avgC = Math.round((vs.reduce((s, v) => s + (+v.conf || 0), 0) / vs.length) * 100);
    const top = (d.nonzero_views_top8 || []).slice(0, 3);
    const parts = [{ t: "h", v: d.date + " · " + (STATE_CN[d.state] || d.state) },
      { t: "p", v: "共识 " + fmtC(cons) + "（" + meaning + "），目标仓位 " + Math.round(+d.position_w * 100) + "%。" },
      { t: "kv", rows: [["看多", nL + " 位"], ["看空", nS + " 位"], ["中性", nF + " 位"], ["平均置信", avgC + "%"]] }];
    if (top.length) {
      parts.push({ t: "p", v: "主导观点（按 |权重|）：" });
      top.forEach(v => parts.push({ t: "card", title: firstName(v.guru), tag: STANCE_CN[v.stance] || v.stance, detail: "置信 " + Math.round((+v.conf) * 100) + "% · 权重 " + (v.weight == null ? "—" : (+v.weight).toFixed(2)) + " · p↑" + (v.p_up == null ? "—" : (+v.p_up).toFixed(2)), src: "days.nonzero_views_top8" }));
    }
    if (d.minority_report) parts.push({ t: "p", v: "少数派：" + firstName(d.minority_report.guru) + "（" + (STANCE_CN[d.minority_report.stance] || d.minority_report.stance) + "，置信 " + Math.round(d.minority_report.conf * 100) + "%）唱反调。" });
    parts.push({ t: "proc", rows: [["days.consensus", fmtC(cons)], ["views 立场计数", "多" + nL + " / 空" + nS + " / 中" + nF], ["avg(conf)", avgC + "%"], ["nonzero_views_top8.length", (d.nonzero_views_top8 || []).length + " 条"]] });
    parts.push({ t: "chips", items: [{ label: "打开推演图谱看全貌", ask: "打开推演图谱" }] }, { t: "cite", v: "来源：days[].views / nonzero_views_top8 / minority_report" });
    return parts;
  }
  function riskParts(q) {
    const d = dayFromQ(q); const ch = d?.chain; if (!ch) return null;
    const parts = [{ t: "h", v: "风控与红队 · " + d.date }];
    if (ch.risk_gates) { parts.push({ t: "kv", rows: ch.risk_gates.map(g => [g.name, g.pass ? "通过 ✓" : "未过 ✕"]) }); parts.push({ t: "list", items: ch.risk_gates.map(g => g.name + "：" + g.detail) }); }
    if (ch.redteam_flags && ch.redteam_flags.length) parts.push({ t: "p", v: "红队压力测试提示：" }, { t: "list", items: ch.redteam_flags });
    parts.push({ t: "cite", v: "来源：days[].chain.risk_gates / redteam_flags" });
    return parts;
  }
  function chainParts() {
    return [{ t: "h", v: "思维链路" },
      { t: "p", v: "回放一整轮 R12 审议的 15 个相位：OPEN→SPEECH→CHALLENGE→RESPONSE→RED_TEAM→VOTE→RISK→RECORDED（树 / 列表 / 表格三视图，可逐相位播放）。" },
      { t: "p", v: "顶部的“收敛脊线”= 该日 consensus_track 从 R1 到 R12 的轨迹，越平=越早收敛；相位瀑布的宽度=各相位真实耗时占比。" },
      { t: "chips", items: [{ label: "打开思维链路", ask: "打开思维链路" }] },
      { t: "cite", v: "来源：days[].chain（consensus_track / phases）" }];
  }
  function fallbackParts() {
    return [{ t: "h", v: "这个我答不上来" },
      { t: "p", v: "现有数据里没有能支撑答案的字段——我不会编数字。你可以换个问法，或试试：" },
      { t: "chips", items: QUICK.slice(0, 4).map(x => ({ label: x, ask: x })) },
      { t: "p", v: "也可以说“介绍一下这套系统”或“打开 <某个视图>”。" }];
  }

  function answer(raw) {
    const q = (raw || "").trim(); const n = q.toLowerCase();
    const has = (...ws) => ws.some(w => q.includes(w) || n.includes(String(w).toLowerCase()));
    if (!q) return { parts: introParts() };
    if (has("你好", "您好", "hi", "hello", "在吗", "在么", "你是谁", "你能做什么", "会什么", "帮助", "help", "怎么用", "有什么功能", "能干什么")) return { parts: introParts() };
    if (has("不足", "缺陷", "差距", "边界", "限制", "局限", "坑", "没做到", "未实现", "没接入", "没接", "诚实", "宣称", "实测", "误读", "可信吗", "能不能信", "真实吗", "风险点", "缺点", "水分", "是假的", "假数据", "实盘吗", "靠谱吗")) return { parts: honestyParts() };
    if (has("整理", "总览", "架构", "全貌", "流程", "管道", "pipeline", "怎么运作", "如何运作", "怎么工作", "介绍一下", "介绍下", "导览", "理一下", "讲讲", "这套系统", "系统设计", "梳理", "怎么跑", "运行逻辑")) return { parts: overviewParts() };
    if (has("打开", "切换", "跳到", "跳转", "前往", "进入", "看下", "看一下", "展示", "显示", "切到", "帮我到", "我想看")) { const id = navMatch(q); if (id) return { parts: navParts(id), act: () => go(id) }; }
    const defCue = has("什么是", "是什么", "什么意思", "什么含义", "啥意思", "怎么算", "如何计算", "怎么理解", "解释", "定义", "指什么", "指啥", "何区别", "区别是", "怎么读", "看不懂", "什么意思", "干嘛", "作什么用", "什么用");
    if (defCue) { const g = glossMatch(q, n); if (g) return { parts: glossParts(g) }; }
    if (has("收益", "回撤", "夏普", "sharpe", "calmar", "卡玛", "年化", "cagr", "换手", "超额", "绩效", "表现如何", "表现怎么样", "买入持有", "跑赢", "基准", "赚了多少", "回测结果", "整体表现", "收益率")) { const s = perfParts(); if (s) return { parts: s }; }
    if (has("谁最准", "战绩", "命中率", "排名", "最厉害", "表现最好", "最靠谱", "哪个大师", "谁最强", "谁有效", "谁有用")) return { parts: scoreParts() };
    if (has("思维链", "链路", "回放", "相位", "审议过程", "收敛")) return { parts: chainParts() };
    if (has("市场状态", "现在什么状态", "什么regime", "当前状态", "牛还是熊", "什么行情", "什么市况", "现在什么市")) return { parts: stateParts(q) };
    if (has("风控", "风险", "闸门", "红队", "halt", "回撤闸", "波动闸", "流动性")) { const r = riskParts(q); if (r) return { parts: r }; }
    if (has("挂单", "成交", "持仓", "订单", "委托", "拒单", "买了", "卖了", "下了单", "买了什么", "目标仓位", "该买", "该卖", "加减仓", "仓位多少", "买什么")) { const l = posParts(q); if (l) return { parts: l }; }
    if (has("共识", "多空", "立场", "观点", "怎么看", "怎么判断", "今天怎么", "最近怎么", "谁看多", "谁看空", "意见", "决策", "委员会", "大师说", "看法", "分歧", "怎么看今天")) { const c = councilParts(q); if (c) return { parts: c }; }
    const g2 = glossMatch(q, n); if (g2) return { parts: glossParts(g2) };
    return { parts: fallbackParts() };
  }

  function initAssistant() {
    const panel = el("aside", { class: "ai-panel", id: "ai-panel", role: "dialog", "aria-label": "AI 助手" });
    const hd = el("div", { class: "ai-hd" });
    hd.appendChild(el("span", { class: "ai-ic" }, "✳"));
    hd.appendChild(el("span", { class: "ttl" }, "推演助手"));
    hd.appendChild(el("span", { class: "ai-badge" }, "本地 · 基于数据"));
    const x = el("button", { class: "tbtn icon sm ai-x", title: "关闭 (esc)" }, "✕");
    hd.appendChild(x);
    panel.appendChild(hd);
    const log = el("div", { class: "ai-log" }); panel.appendChild(log);
    const quick = el("div", { class: "ai-quick" });
    QUICK.forEach(t => { const b = el("button", { class: "ai-ichip" }, t); b.onclick = () => send(t); quick.appendChild(b); });
    panel.appendChild(quick);
    const inbar = el("div", { class: "ai-in" });
    const inp = el("textarea", { placeholder: "问我任何指标 / 视图 / 某日共识…（Enter 发送 · Shift+Enter 换行）", spellcheck: "false", rows: "1" });
    const sendBtn = el("button", { class: "ai-send" }, "发送");
    inbar.appendChild(inp); inbar.appendChild(sendBtn);
    panel.appendChild(inbar);
    document.body.appendChild(panel);

    const lt = el("button", { class: "tbtn", id: "ai-toggle", title: "AI 推演助手 (快捷键 a)" }, el("span", { class: "ai-lt-ic" }, "✳"), el("span", {}, "助手"));
    const modes = $(".cmdbar .modes"); if (modes) modes.insertBefore(lt, modes.firstChild);

    let greeted = false;
    function fragOf(parts) {
      const f = document.createDocumentFragment();
      (parts || []).forEach(p => {
        if (!p) return;
        if (p.t === "h") f.appendChild(el("div", { class: "ai-h" }, String(p.v)));
        else if (p.t === "p") f.appendChild(el("div", { class: "ai-p" }, String(p.v)));
        else if (p.t === "kv") { const g = el("div", { class: "ai-kv" }); (p.rows || []).forEach(([k, v]) => { g.appendChild(el("span", { class: "k" }, String(k))); g.appendChild(el("span", { class: "v" }, String(v))); }); f.appendChild(g); }
        else if (p.t === "list") { const u = el("ul", { class: "ai-ul" }); (p.items || []).forEach(it => u.appendChild(el("li", {}, String(it)))); f.appendChild(u); }
        else if (p.t === "chips") { const c = el("div", { class: "ai-inline-chips" }); (p.items || []).forEach(it => { const b = el("button", { class: "ai-ichip" }, it.label); b.onclick = () => send(it.ask || it.label); c.appendChild(b); }); f.appendChild(c); }
        else if (p.t === "card") {
          const c = el("div", { class: "ai-card" });
          const rt = el("div", { class: "rt" });
          rt.appendChild(el("span", { class: "ttl" }, String(p.title)));
          if (p.tag) rt.appendChild(el("span", { class: "ai-tag" }, String(p.tag)));
          c.appendChild(rt);
          if (p.detail) c.appendChild(el("div", { class: "rd" }, String(p.detail)));
          if (p.src) c.appendChild(el("div", { class: "rs" }, String(p.src)));
          f.appendChild(c);
        }
        else if (p.t === "proc") {
          const d = el("details", { class: "ai-proc" });
          d.appendChild(el("summary", {}, "ⓘ 依据 · " + (p.rows || []).length + " 项字段（本机实测）"));
          (p.rows || []).forEach(pr => { const r = el("div", { class: "ai-ev" }); r.appendChild(el("span", { class: "f" }, String(pr[0]))); r.appendChild(el("span", { class: "val" }, String(pr[1]))); d.appendChild(r); });
          f.appendChild(d);
        }
        else if (p.t === "hon") {
          const g = el("div", { class: "ai-hon" });
          (p.rows || []).forEach(rr => {
            const row = el("div", { class: "hr " + (rr.level || "") });
            row.appendChild(el("div", { class: "hc" }, String(rr.claim)));
            const act = el("div", { class: "ha" });
            act.appendChild(el("span", { class: "mk" }, HON[rr.level] || "·"));
            act.appendChild(el("span", { class: "at" }, String(rr.actual)));
            act.appendChild(el("span", { class: "hf" }, String(rr.field)));
            row.appendChild(act);
            g.appendChild(row);
          });
          f.appendChild(g);
        }
        else if (p.t === "cite") f.appendChild(el("div", { class: "ai-cite" }, "ⓘ " + p.v));
      });
      return f;
    }
    function push(role, content) {
      const m = el("div", { class: "ai-msg " + role });
      if (typeof content === "string") m.textContent = content; else m.appendChild(content);
      log.appendChild(m); log.scrollTop = log.scrollHeight; return m;
    }
    function autoGrow() { inp.style.height = "auto"; inp.style.height = Math.min(120, inp.scrollHeight) + "px"; }
    function send(text) {
      const raw = (text != null ? text : inp.value); const query = (raw || "").trim(); if (!query) return;
      if (text == null) { inp.value = ""; autoGrow(); }
      push("user", query);
      let r; try { r = answer(query); } catch (e) { r = { parts: [{ t: "p", v: "（处理这条时出错了，换个说法试试。）" }] }; }
      push("bot", fragOf(r.parts));
      if (r.act) { try { r.act(); } catch (e) {} }
    }
    function isOpen() { return panel.classList.contains("on"); }
    function open() { if (!greeted) { push("bot", fragOf(introParts())); greeted = true; } panel.classList.add("on"); lt.classList.add("active"); setTimeout(() => inp.focus(), 130); }
    function close() { panel.classList.remove("on"); lt.classList.remove("active"); }
    function toggle() { isOpen() ? close() : open(); }

    lt.addEventListener("click", toggle);
    x.addEventListener("click", close);
    sendBtn.addEventListener("click", () => send());
    inp.addEventListener("input", autoGrow);
    inp.addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
    document.addEventListener("keydown", e => { if (e.key === "Escape" && isOpen()) close(); });

    aiApi = { toggle, open, close, isOpen };
  }

  /* ================= Boot ================= */
  function boot() {
    applyPrefs();
    buildRail();
    renderTicker();
    renderStatus();

    // Detail drawer: close via ✕, backdrop click, or Escape.
    const dc = $("#drawer-close");
    if (dc) dc.addEventListener("click", closeDrawer);
    const dov = $("#drawer-overlay");
    if (dov) dov.addEventListener("click", e => { if (e.target === dov) closeDrawer(); });
    document.addEventListener("keydown", e => { if (e.key === "Escape") closeDrawer(); });

    // Rail collapse (persisted)
    const app = $("#app");
    if (PREF.get("rail", "0") === "1") app.dataset.collapsed = "true";
    $("#rail-toggle").addEventListener("click", () => {
      const c = app.dataset.collapsed === "true";
      app.dataset.collapsed = c ? "false" : "true";
      PREF.set("rail", c ? "0" : "1");
    });

    $("#theme-toggle").addEventListener("click", () => {
      const cur = document.documentElement.dataset.theme === "light" ? "dark" : "light";
      document.documentElement.dataset.theme = cur; PREF.set("theme", cur); syncToggleLabels();
      go(state.view);
    });
    $("#color-toggle").addEventListener("click", () => {
      const cur = document.documentElement.dataset.colors === "cn" ? "west" : "cn";
      document.documentElement.dataset.colors = cur; PREF.set("colors", cur);
      syncToggleLabels(); renderTicker(); go(state.view);
    });
    $("#density-toggle").addEventListener("click", () => {
      const cur = document.documentElement.dataset.density === "compact" ? "comfortable" : "compact";
      document.documentElement.dataset.density = cur; PREF.set("density", cur); syncToggleLabels();
    });

    initCmdk();
    initKeys();
    initAssistant();

    const initial = (location.hash || "#workspace").slice(1);
    go(VIEWS.some(v => v.id === initial) ? initial : "workspace");

    let rz;
    window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { renderTicker(); go(state.view); }, 180); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
