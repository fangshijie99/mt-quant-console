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
  const mulberry32 = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };

  const STATE_CN = { bull: "牛市", bear: "熊市", range: "震荡", crisis: "危机" };
  const STANCE_CN = { long: "看多", short: "看空", flat: "中性" };
  const stanceChip = st => st === "long" ? "up" : st === "short" ? "down" : "range";

  function stateChip(s) {
    return el("span", { class: "chip " + (s || "range") }, el("i", { class: "dot" }), STATE_CN[s] || s);
  }
  function provBadge(text) {
    const kind = (text || "").startsWith("real")  ? "real"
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
    bar.appendChild(item("live-fresh", worst > 1 ? "warn" : "ok", "数据新鲜度", worst > 0 ? "滞后 " + worst + "d" : "实时"));
    bar.appendChild(sep());
    const reg = item("workspace", null, "状态"); reg.appendChild(stateChip(lv.state || last.state || "range"));
    bar.appendChild(reg);
    bar.appendChild(sep());
    bar.appendChild(item("chain", null, "共识", (+ (last.consensus ?? 0)).toFixed(3)));
    bar.appendChild(sep());
    bar.appendChild(item("risk", last.risk_halt ? "bad" : "ok", "风控", last.risk_halt ? "HALT" : "通过"));
    bar.appendChild(el("span", { class: "grow" }));
    const rt = el("span", { class: "rt" });
    rt.appendChild(provBadge(lv.data_source || "sim:mock"));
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
      el("span", { class: "chg " + (idxUp ? "up" : "down") }, fmtPct((lv.index_chg_pct || 0) / 100, 2))));

    const etfUp = (lv.etf_chg_pct || 0) >= 0;
    track.appendChild(tkItem("", el("span", { class: "sym" }, lv.etf_symbol || "510300"),
      el("span", { class: "px" }, fmtNum(lv.etf_close, 3)),
      el("span", { class: "chg " + (etfUp ? "up" : "down") }, fmtPct((lv.etf_chg_pct || 0) / 100, 2))));

    track.appendChild(tkItem("metric", el("span", { class: "k" }, "状态"),
      el("span", {}, stateChip(lv.state || last.state || "range"))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "共识"),
      el("span", { class: "v" }, (+ (last.consensus ?? 0)).toFixed(3))));
    track.appendChild(tkItem("metric", el("span", { class: "k" }, "目标仓位"),
      el("span", { class: "v" }, ((+ (p.position_w ?? last.position_w) || 0) * 100).toFixed(0) + "%")));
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
    { id: "performance", title: "净值与绩效", icon: "◎", group: "交易", eyebrow: "Backtest",
      subtitle: "离线回测视角：R12 主链路对照基准与消融策略、全策略绩效表、大师战绩与月度热力——评估系统整体收益质量。" },
    { id: "council",     title: "推演图谱", icon: "✳", group: "研究", eyebrow: "Council",
      subtitle: "大师立场网络。节点半径=对当日共识的贡献度，连线区分支持与反驳，点击查看个体观点与战绩。" },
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

  /* ---- WORKSPACE · 行情 + 决策一体（可切换决策日 / 市场状态游标） ---- */
  let wsApi = null;   // keyboard hooks into the live workspace instance

  RENDER.workspace = function (body, meta) {
    const dates = (B.curves?.master_R12?.dates) || [];
    const count = dates.length;
    const dateIdx = {}; dates.forEach((d, i) => dateIdx[d] = i);
    const p = B.paper_day || {}, lv = B.live_run || {};
    const dayList = (B.days || []).slice();
    const dayByDate = {}; dayList.forEach(d => dayByDate[d.date] = d);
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
      { key: "master_R72", label: "R72 极限", color: "var(--c4)", on: false },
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

    const markers = (B.ledger || []).filter(r => r.status === "filled" && dateIdx[r.date] != null)
      .map(r => ({ i: dateIdx[r.date], dir: r.side === "BUY" ? "buy" : "sell", date: r.date,
        color: cssColor("var(--" + (r.side === "BUY" ? "up" : "down") + ")") }));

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
      let peak = 0; const dd = nav.map(v => { peak = Math.max(peak, v); return (v / peak - 1) * 100; });
      areaStrip(ddCv, dd, "down", { count, dates, ymin: Math.min(-1, Math.min(...dd) * 1.1), ymax: 0, focus: focusIdx, crosshair: hoverIdx });
      const pos = new Array(count).fill(null);
      dayList.forEach(d => { if (dateIdx[d.date] != null) pos[dateIdx[d.date]] = (+d.position_w) * 100; });
      areaStrip(posCv, pos, "accent", { count, dates, ymin: 0, ymax: 100, decimals: 0, focus: focusIdx, crosshair: hoverIdx });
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
      if (d) lines.push("目标仓位  " + ((+d.position_w) * 100).toFixed(0) + "% · 共识 " + (+d.consensus).toFixed(3));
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
      const cons = +day.consensus, posW = +day.position_w;

      // gauge + target exposure
      const gauge = el("div", { class: "gauge" });
      gauge.appendChild(el("div", { class: "mid" }));
      gauge.appendChild(el("div", { class: "pin", style: "left:" + Math.max(1, Math.min(99, (cons + 1) / 2 * 100)) + "%" }));
      gauge.appendChild(el("div", { class: "sc" }, el("span", {}, "-1"), el("span", {}, "空"), el("span", {}, "+1 多")));
      const decHead = el("div", {},
        el("div", { class: "label", style: "display:flex;align-items:center;gap:8px;font-family:var(--mono);font-size:var(--fs-micro);text-transform:uppercase;letter-spacing:.04em;color:var(--txt-mute)" },
          (isToday ? "今日暴露 · " : "查看日 · ") + day.date, stateChip(day.state),
          day.risk_halt ? el("span", { class: "chip fail" }, "HALT") : null),
        el("div", { style: "display:flex;align-items:baseline;gap:10px;margin-top:4px" },
          el("span", { class: "num", style: "font-size:30px;font-weight:600;color:var(--txt-hi);line-height:1" }, (posW * 100).toFixed(0) + "%"),
          el("span", { class: "muted" }, "共识 " + cons.toFixed(3) + " · conf " + fmtNum(day.avg_conf, 2))),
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
          field("轮数", (day.rounds_used || day.rounds || 12) + " 轮"),
          field("共识→暴露", (+day.consensus).toFixed(3) + " → " + ((+day.position_w) * 100).toFixed(0) + "%"),
          field("参与大师", (day.roster || []).length + " 位"),
          field("decision_id", day.decision_id || "—")));
        dec.bd.appendChild(rec);
      }

      // three gates
      const gatesWrap = el("div", { class: "stack" });
      gatesWrap.appendChild(el("div", { class: "dw-h" }, "三道风险闸"));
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
      scrubState.appendChild(el("span", { class: "muted", style: "margin-left:8px" }, "共识 " + (+day.consensus).toFixed(3) + " · 仓位 " + ((+day.position_w) * 100).toFixed(0) + "%"));
      paintDecision(day);
      setHeroMeta(meta, [
        ["查看日", day.date + (day.date === todayDate ? " (今日)" : "")],
        ["状态", STATE_CN[day.state] || day.state],
        ["共识", (+day.consensus).toFixed(3)],
        ["目标暴露", ((+day.position_w) * 100).toFixed(0) + "%"],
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
          tr.appendChild(el("td", { class: "num" }, (+d.consensus).toFixed(3)));
          tr.appendChild(el("td", { class: "num" }, (+d.avg_conf).toFixed(2)));
          tr.appendChild(el("td", { class: "num" }, ((+d.position_w) * 100).toFixed(0) + "%"));
          tr.appendChild(el("td", {}, el("span", { class: "chip " + (d.risk_halt ? "fail" : "pass") }, d.risk_halt ? "HALT" : "通过")));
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
        ["上涨概率 p↑", (+v.p_up).toFixed(2)],
        ["决策权重", (+v.weight).toFixed(2)],
        ["对共识贡献", ((contrib || 0) * 100).toFixed(1) + "%"],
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
      ["数据源", B.live_run?.data_source || "—"],
    ]);

    const s1 = section(sec, "回测关键指标", "R12 主链路 · 同数据同费用同撮合 · 离线窗口");
    const grid = el("div", { class: "grid g4" });
    grid.appendChild(kpi("累计收益 R12", fmtPct(perf.ret, 1), {
      accent: "up", valueCls: perf.ret >= 0 ? "up" : "down", delta: "CAGR " + fmtPct(perf.cagr, 1), deltaCls: perf.cagr >= 0 ? "up" : "down" }));
    grid.appendChild(kpi("超额 vs 买入持有", fmtPct(alpha, 1), {
      accent: alpha >= 0 ? "up" : "down", valueCls: alpha >= 0 ? "up" : "down", foot: "基准 " + fmtPct(bh.ret, 1) }));
    grid.appendChild(kpi("Sharpe", fmtNum(perf.sharpe, 2), { accent: "violet", foot: "最大回撤 " + fmtPct(perf.mdd, 1) }));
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
      { key: "master_R72", label: "R72 极限",   color: "var(--c5)", on: false },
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
        Math.round(s.hit_rate * 100), (s.hit_rate * 100).toFixed(1) + "%", s.hit_rate >= 0.6 ? "pass" : ""));
    });
    sb.b.appendChild(mt);
    sb.b.appendChild(el("div", { class: "muted", style: "margin-top:10px" }, "命中 = 观点方向与 20 日实际涨跌一致"));
    row.appendChild(sb.c);
    s2.appendChild(row);

    const s3 = section(sec, "策略对照", "全策略同窗绩效 · R12 高亮 · 契约 perf.strategies");
    const sc = card(null, null, "flush");
    const t = el("table", { class: "dt" });
    t.appendChild(el("thead", {}, el("tr", {},
      el("th", {}, "策略"), el("th", { class: "num" }, "累计"), el("th", { class: "num" }, "CAGR"),
      el("th", { class: "num" }, "Sharpe"), el("th", { class: "num" }, "最大回撤"),
      el("th", { class: "num" }, "Calmar"), el("th", { class: "num" }, "换手"))));
    const tb = el("tbody");
    const NAME = { buy_hold: "买入持有", ma_cross: "MA 交叉", momentum20: "动量 20",
      vol_target: "vol_target", master_R1: "R1 单轮", master_R12: "R12 主链路", master_R72: "R72 极限" };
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

  /* ---- COUNCIL (推演图谱 · 立场天平 / 拔河) ----
     Design idea: a deliberation is a tug-of-war. The old radial hub drew
     O(n²) chords → an unreadable hairball, and node ANGLE was pure index
     (a wasted channel). Here the HORIZONTAL axis IS the question itself:
     看涨倾向 p↑ (bearish ← 0.5 → bullish). Each opinion physically pulls the
     neutral center toward its side (a rope whose width = |weight|); the
     consensus NEEDLE marks where the net force settles. Every visual channel
     now carries meaning, and allies cluster on one side of the needle. */
  RENDER.council = function (sec, hero) {
    const dayList = (B.days || []).slice(-30).reverse();
    const up = cssColor("var(--up)"), down = cssColor("var(--down)"),
          acc = cssColor("var(--accent)"), flatCol = cssColor("var(--flat)");
    const stanceCol = st => st === "long" ? up : st === "short" ? down : flatCol;
    const stanceTxt = st => STANCE_CN[st] || st;

    const s1 = section(sec, "立场天平", "横轴=看涨倾向 p↑（左看空 · 右看多）· 每条绳索把中性中心向本方拉动，粗细=|权重| · 共识指针=合力落点 · 节点半径=对共识的贡献度 · 外发光=历史命中率");
    const bar = el("div", { class: "toolbar" });
    bar.appendChild(el("label", {}, "决策日"));
    const sel = el("select", { id: "council-day" });
    dayList.forEach(d => sel.appendChild(el("option", { value: d.date }, d.date)));
    bar.appendChild(sel);
    const tally = el("div", { class: "progress" }, "");
    bar.appendChild(tally);
    s1.appendChild(bar);

    const c = card(null, null, "flush");
    const wrap = el("div", { class: "cf-wrap" });
    c.b.appendChild(wrap);
    s1.appendChild(c.c);
    const detail = el("div", { class: "callout", style: "margin-top:var(--s5)" });
    s1.appendChild(detail);

    function render(day) {
      setHeroMeta(hero, [["决策日", day.date], ["发言者", (day.views || []).length + " 位"],
        ["状态", STATE_CN[day.state] || day.state], ["共识", (+day.consensus).toFixed(3)]]);
      const views = day.views || [];
      const cons = +day.consensus || 0;
      const nL = views.filter(v => v.stance === "long").length;
      const nS = views.filter(v => v.stance === "short").length;
      const nF = views.filter(v => v.stance === "flat").length;
      tally.innerHTML = "";
      tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${up}` }, "多 " + nL)));
      tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${down}` }, "空 " + nS)));
      tally.appendChild(el("span", { class: "tg" }, el("b", { style: `color:${flatCol}` }, "中 " + nF)));
      tally.appendChild(el("span", { class: "tg" }, "共识 ", el("b", { style: `color:${cons >= 0 ? up : down}` }, (cons >= 0 ? "+" : "") + cons.toFixed(3))));
      wrap.innerHTML = "";

      const VW = 980, VH = 560, cx = VW / 2, cy = VH / 2 + 6;
      const padL = 78, axisY = 58;
      const svg = el("svg", { viewBox: `0 0 ${VW} ${VH}`, preserveAspectRatio: "xMidYMid meet", class: "cf-svg" });
      const defs = el("defs");
      defs.innerHTML = `<radialGradient id="cfnode" cx="35%" cy="30%"><stop offset="0%" stop-color="${toRgba(acc, .32)}"/><stop offset="100%" stop-color="${toRgba(acc, .05)}"/></radialGradient>`;
      svg.appendChild(defs);

      // ---- axis + zones (bearish left / bullish right; --up/--down flip with west toggle = correct) ----
      const axW = VW - padL * 2;
      const mapP = p => padL + Math.max(0, Math.min(1, p)) * axW;   // p∈[0,1] → x
      svg.appendChild(el("rect", { class: "cf-zone bear", x: padL, y: axisY - 40, width: cx - padL, height: VH - axisY - 24 }));
      svg.appendChild(el("rect", { class: "cf-zone bull", x: cx, y: axisY - 40, width: VW - padL - cx, height: VH - axisY - 24 }));
      svg.appendChild(el("line", { class: "cf-neutral", x1: cx, y1: axisY - 46, x2: cx, y2: VH - 22 }));
      svg.appendChild(el("line", { class: "cf-axis", x1: padL, y1: VH - 22, x2: VW - padL, y2: VH - 22 }));
      svg.appendChild(el("text", { class: "cf-endpoint", x: padL, y: VH - 8 }, "0.0 · 看空"));
      svg.appendChild(el("text", { class: "cf-endpoint", x: VW - padL, y: VH - 8, "text-anchor": "end" }, "看多 · 1.0"));
      svg.appendChild(el("text", { class: "cf-endpoint mid", x: cx, y: VH - 8, "text-anchor": "middle" }, "p↑ 0.5 中性"));

      if (!views.length) {
        wrap.appendChild(svg);
        wrap.appendChild(el("div", { class: "empty", style: "position:absolute;inset:44% 0 auto;text-align:center" }, "该日无发言记录"));
        return;
      }

      // ---- layout: x = p_up, greedy lanes to dodge overlap, rows centered on cy ----
      const totAbs = views.reduce((s, v) => s + Math.abs(v.weight || 0), 0) || 1;
      const contribOf = v => v.stance === "flat" ? 0 : Math.abs(v.weight || 0) / totAbs;
      const nodes = views.map(v => ({ v, contrib: contribOf(v), p: v.p_up, x: mapP(v.p_up) }))
        .sort((a, b) => a.x - b.x);
      const laneX = [];                          // rightmost x used per lane
      nodes.forEach(nd => {
        let li = laneX.findIndex(lx => nd.x - lx >= 54);
        if (li < 0) { laneX.push(nd.x); li = laneX.length - 1; } else laneX[li] = nd.x;
        nd.lane = li;
      });
      const lanes = laneX.length, rowGap = 96;
      nodes.forEach(nd => { nd.y = cy + (nd.lane - (lanes - 1) / 2) * rowGap * (nd.lane > (lanes - 1) / 2 ? 1 : nd.lane < (lanes - 1) / 2 ? 1 : 1); });
      const maxAbsW = Math.max(...views.map(v => Math.abs(v.weight || 0)), 0.001);

      const sb = B.scoreboard || {};
      const glowOf = id => { const hr = sb[id]?.hit_rate; return hr == null ? 0 : Math.max(0, hr - 0.5) * 46; };
      const neighbors = nodes.map(() => new Set());
      nodes.forEach((a, i) => nodes.forEach((b, j) => {
        if (i !== j && a.v.stance === b.v.stance && a.v.stance !== "flat") neighbors[i].add(j);
      }));
      const ropeEls = [], nodeEls = [];

      // ---- tug ropes: pull the neutral center toward each side ----
      nodes.forEach((nd, i) => {
        if (!nd.contrib) return;
        const w = Math.abs(nd.v.weight || 0) / maxAbsW;
        ropeEls[i] = el("line", { class: "cf-rope", x1: cx, y1: cy, x2: nd.x, y2: nd.y,
          stroke: stanceCol(nd.v.stance), "stroke-width": (0.8 + w * 5).toFixed(2) });
        svg.appendChild(ropeEls[i]);
      });

      // ---- consensus needle (where net force settles) ----
      // Map consensus onto the SAME p↑ scale the opinions use (data.js: p_up ≈ 0.5 + consensus·0.3),
      // so the balance marker lands within the opinion cloud; the flag still shows the raw consensus.
      const needleX = mapP(0.5 + cons * 0.30);
      const needle = el("g", { class: "cf-needle" });
      needle.appendChild(el("line", { x1: needleX, y1: axisY - 40, x2: needleX, y2: VH - 22,
        style: `stroke:${cons >= 0 ? up : down}` }));
      needle.appendChild(el("path", { d: `M ${needleX - 7} ${axisY - 40} L ${needleX + 7} ${axisY - 40} L ${needleX} ${axisY - 31} Z`,
        style: `fill:${cons >= 0 ? up : down}` }));
      const flag = el("g", { transform: `translate(${Math.max(padL + 42, Math.min(VW - padL - 42, needleX))},${axisY - 54})` });
      flag.appendChild(el("rect", { class: "cf-flag", x: -42, y: -15, width: 84, height: 22, rx: 5 }));
      flag.appendChild(el("text", { class: "cf-flag-v", x: 0, y: 1, style: `fill:${cons >= 0 ? up : down}` },
        "共识 " + (cons >= 0 ? "+" : "") + cons.toFixed(2)));
      needle.appendChild(flag);
      svg.appendChild(needle);

      // ---- nodes ----
      nodes.forEach((nd, i) => {
        const col = stanceCol(nd.v.stance);
        const rad = 12 + Math.sqrt(nd.contrib) * 27;
        const glow = glowOf(nd.v.guru_id);
        const g = el("g", { class: "cf-node", transform: `translate(${nd.x},${nd.y})`,
          tabindex: "0", role: "button", "aria-label": nd.v.guru + " " + stanceTxt(nd.v.stance) });
        g.appendChild(el("circle", { r: rad, fill: "url(#cfnode)",
          style: `stroke:${col};stroke-width:2;${glow > 1 ? `filter:drop-shadow(0 0 ${glow.toFixed(1)}px ${col})` : ""}` }));
        g.appendChild(el("circle", { r: Math.max(3, nd.contrib * 13), style: `fill:${col}`, opacity: .92 }));
        g.appendChild(el("text", { class: "cf-name", y: -rad - 8 }, nd.v.guru.split(" · ")[0]));
        g.appendChild(el("text", { class: "cf-sub", y: rad + 15 },
          stanceTxt(nd.v.stance) + " · p↑" + (+nd.v.p_up).toFixed(2) + " · " + Math.round((nd.v.conf || 0) * 100) + "%"));
        nodeEls[i] = g; svg.appendChild(g);
        if (glow > 1) g.setAttribute("data-hr", ((sb[nd.v.guru_id]?.hit_rate || 0) * 100).toFixed(0));
      });

      // ---- hover / pin highlighting + neighbor tooltip ----
      let pinned = null;
      const tip = el("div", { class: "g-tip" }); wrap.appendChild(tip);
      function applyFocus(idx) {
        nodeEls.forEach(g => g && g.classList.remove("hi"));
        ropeEls.forEach(r => r && r.classList.remove("hi"));
        needle.classList.remove("hi");
        if (idx == null) { svg.classList.remove("dim"); tip.classList.remove("on"); return; }
        svg.classList.add("dim");
        nodeEls[idx] && nodeEls[idx].classList.add("hi");
        neighbors[idx].forEach(j => nodeEls[j] && nodeEls[j].classList.add("hi"));
        ropeEls[idx] && ropeEls[idx].classList.add("hi");
        neighbors[idx].forEach(j => ropeEls[j] && ropeEls[j].classList.add("hi"));
        needle.classList.add("hi");
      }
      function showTip(evt, idx) {
        const v = nodes[idx].v, hr = sb[v.guru_id]?.hit_rate;
        tip.innerHTML = "";
        tip.appendChild(el("div", { class: "gt-name" }, v.guru));
        tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "立场"), el("b", { style: `color:${stanceCol(v.stance)}` }, stanceTxt(v.stance))));
        tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "看涨倾向 p↑"), el("b", {}, (+v.p_up).toFixed(2))));
        tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "置信 / 权重"), el("b", {}, Math.round((v.conf || 0) * 100) + "% · " + (+v.weight).toFixed(2))));
        tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "对共识贡献"), el("b", {}, (nodes[idx].contrib * 100).toFixed(1) + "%")));
        tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "同阵营盟友"), el("b", {}, neighbors[idx].size + " 位")));
        if (hr != null) tip.appendChild(el("div", { class: "gt-row" }, el("span", {}, "历史命中率"), el("b", {}, (hr * 100).toFixed(1) + "%")));
        const wr = wrap.getBoundingClientRect();
        const x = Math.min(wr.width - 176, Math.max(6, evt.clientX - wr.left + 14));
        const y = Math.min(wr.height - 96, Math.max(6, evt.clientY - wr.top + 14));
        tip.style.left = x + "px"; tip.style.top = y + "px";
        tip.classList.add("on");
      }
      nodeEls.forEach((g, i) => {
        if (!g) return;
        g.addEventListener("mouseenter", evt => { if (pinned == null) applyFocus(i); showTip(evt, i); });
        g.addEventListener("mousemove", evt => { if (pinned == null) applyFocus(i); showTip(evt, i); });
        g.addEventListener("mouseleave", () => { tip.classList.remove("on"); if (pinned == null) applyFocus(null); else applyFocus(pinned); });
        g.addEventListener("click", evt => {
          evt.stopPropagation();
          if (pinned === i) { pinned = null; applyFocus(null); openMasterDetail(nodes[i].v, nodes[i].contrib); }
          else { pinned = i; applyFocus(i); }
        });
        g.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openMasterDetail(nodes[i].v, nodes[i].contrib); } });
      });
      svg.addEventListener("click", () => { pinned = null; applyFocus(null); });

      wrap.appendChild(svg);
      wrap.appendChild(tip);
      detail.innerHTML = "";
      detail.appendChild(el("div", { class: "t" }, "悬停高亮同阵营 · 单击钉住焦点 · 再击或回车看大师详情"));
      detail.appendChild(el("div", { class: "muted" }, "中心竖线 = 中性(p↑ 0.5) · 绳索从中性拉向各节点，粗细=|权重|/当日最大权重 · **共识指针 = 按 data.js 同一映射(p↑ = 0.5 + 共识×0.3)落到看涨倾向轴**（合力落点，牌面标注真实共识读数）· 节点半径与内点 = 对共识的贡献度(|权重|/Σ|权重|)、描边/内点色 = 立场 · 外发光强弱 = scoreboard 历史命中率。全部由当日 views + scoreboard 推导（非随机、无向心弦毛线团）。"));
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
    let cs = (dayList[0] || {}).chain || B.chain_sample || {};
    let mode = "tree";
    let treePhases = [];

    const stanceTxt = st => STANCE_CN[st] || st;
    const KIND = { open: "议题", speech: "发言", challenge: "质疑", response: "回应",
      redteam: "红队", vote: "计票", risk: "风控", record: "归档" };
    function stanceSplit() {
      const nf = (cs.speeches || []).filter(s => s.stance !== "flat");
      const L = nf.filter(s => s.stance === "long").length, S = nf.length - L;
      return { L, S, support: (L * (L - 1)) / 2 + (S * (S - 1)) / 2, oppose: L * S, nf: nf.length };
    }

    const s1 = section(sec, "收敛脊线 · 相位瀑布", "共识沿 R1→R12 是否收敛 · 下方段宽 = 各相位模拟耗时占比 · 点某段可定位到时间线");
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
          r.appendChild(el("div", { class: "conf" }, "p↑ " + (+s.p_up).toFixed(2) + " · conf " + (+s.conf).toFixed(2)));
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
        b.appendChild(el("div", { class: "muted" }, `计票：${(cs.speeches || []).length} 位发言者 · 多轮加权收敛至 consensus ${(+cs.consensus).toFixed(3)}。`));
      } else if (p.kind === "record") {
        b.appendChild(el("div", { html:
          `decision <b class="mono">${cs.decision_id || "—"}</b> · state <b>${STATE_CN[cs.state] || cs.state}</b> · consensus <b class="mono">${(+cs.consensus).toFixed(3)}</b> · 目标仓位 <b class="mono">${(+cs.position_w * 100).toFixed(0)}%</b>${cs.risk_halt ? ' · <b style="color:var(--crisis)">RISK HALT</b>' : ""}` }));
      } else if (p.kind === "challenge") {
        const sp = stanceSplit();
        const spkRow = el("div", { class: "spokes" });
        (cs.speeches || []).filter(s => s.stance !== "flat").forEach(s =>
          spkRow.appendChild(el("span", { class: "spk", "data-stance": s.stance },
            s.guru.split(" · ")[0] + " " + ((+s.weight) >= 0 ? "+" : "") + (+s.weight).toFixed(2))));
        b.appendChild(spkRow);
        b.appendChild(el("div", { class: "muted" }, `相互质疑：非零立场 ${sp.nf} 位（多 ${sp.L} / 空 ${sp.S}）· 同向支持 ${sp.support} 对 · 反向反驳 ${sp.oppose} 对。`));
      } else if (p.kind === "response") {
        b.appendChild(el("div", { class: "muted" }, `让步与坚持：本日加权共识读数 ${(+cs.consensus).toFixed(3)} · 平均置信 ${(+cs.avg_conf).toFixed(2)}。`));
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
        response: `共识读数 ${(+cs.consensus).toFixed(3)}`,
        redteam: (cs.redteam_flags || []).length + " 项压检",
        vote: `收敛至 ${(+cs.consensus).toFixed(3)}`,
        risk: (cs.risk_gates || []).some(g => !g.pass) ? "存在 FAIL 闸" : "三闸通过",
        record: cs.decision_id || "—",
      })[p.kind] || p.title;
    }

    function renderTree() {
      view.innerHTML = "";
      const tl = el("div", { class: "timeline" });
      const maxDur = Math.max(1, ...(cs.phases || []).map(p => p.dur || 0));
      (cs.phases || []).forEach((p, i) => {
        const phase = el("div", { class: "tl-phase on", "data-kind": p.kind });
        const wf = el("span", { class: "wf-bar" }, el("i", { style: "width:" + Math.max(6, ((p.dur || 0) / maxDur) * 100) + "%" }));
        phase.appendChild(el("div", { class: "head" },
          el("span", { class: "idx" }, "P" + String(i + 1).padStart(2, "0")),
          el("span", { class: "kt", "data-kind": p.kind }, KIND[p.kind] || p.kind),
          el("span", { class: "ttl" }, p.title),
          el("span", { class: "sum" }, phaseSummary(p)),
          el("span", { class: "dur" }, (p.dur || 0).toFixed(2) + "s", wf)));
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
        tr.appendChild(el("td", { class: "num" }, (p.dur || 0).toFixed(2) + "s"));
        tr.appendChild(el("td", { class: "muted" }, phaseSummary(p)));
        const open = () => openDrawer(p.title, cs.date + " · 第 " + (i + 1) + " / " + (cs.phases || []).length + " 相位", body => {
          const kv = el("div", { class: "dw-kv" });
          [["相位类型", KIND[p.kind] || p.kind], ["模拟耗时", (p.dur || 0).toFixed(2) + "s"],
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
        const nf = (d.views || []).filter(v => v.stance !== "flat").length;
        const tr = el("tr", { class: "click", tabindex: "0" });
        tr.appendChild(el("td", { class: "mono" }, d.date));
        tr.appendChild(el("td", {}, stateChip(d.state)));
        tr.appendChild(el("td", { class: "num" }, (+d.consensus).toFixed(3)));
        tr.appendChild(el("td", { class: "num" }, nf));
        tr.appendChild(el("td", { class: "num" }, total.toFixed(1) + "s"));
        tr.appendChild(el("td", {}, el("span", { class: "chip " + (d.risk_halt ? "crisis" : "info") }, d.risk_halt ? "HALT" : "通过")));
        const open = () => openDrawer(d.date, (ch.decision_id || "") + " · 会话 " + (ch.session_id || ""), body => {
          const kv = el("div", { class: "dw-kv" });
          [["市场状态", STATE_CN[d.state] || d.state],
            ["加权共识", (+d.consensus).toFixed(3)], ["平均置信", (+d.avg_conf).toFixed(2)],
            ["目标仓位", (+d.position_w * 100).toFixed(0) + "%"], ["轮数", d.rounds_used + " 轮"],
            ["相位总耗时", total.toFixed(1) + "s"], ["风控", d.risk_halt ? "HALT" : "通过"]].forEach(([k, v]) =>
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
      const gateFail = (cs.risk_gates || []).filter(g => !g.pass).length;
      [["决策日", cs.date], ["状态", STATE_CN[cs.state] || cs.state],
        ["共识", (+cs.consensus).toFixed(3)], ["均置信", (+cs.avg_conf).toFixed(2)],
        ["目标仓位", Math.round((+cs.position_w) * 100) + "%"], ["轮数", (cs.rounds_used || 12) + " 轮"],
        ["总耗时", total.toFixed(1) + "s"], ["风控", cs.risk_halt ? "HALT" : (gateFail ? gateFail + " 闸未过" : "三闸通过")]]
        .forEach(([k, v]) => recStrip.appendChild(el("span", { class: "rec" }, el("span", { class: "k" }, k), el("b", { class: "v" }, String(v)))));
      if (cs.decision_id) recStrip.appendChild(el("span", { class: "rec mono" }, cs.decision_id));
    }

    function renderWaterfall() {
      wfHost.innerHTML = "";
      const ph = cs.phases || [];
      const total = ph.reduce((s, p) => s + (p.dur || 0), 0) || 1;
      const bar = el("div", { class: "wf" });
      ph.forEach((p, i) => {
        const seg = el("button", { class: "wf-seg", "data-kind": p.kind,
          style: "flex:" + ((p.dur || 0) / total).toFixed(4) + " 1 0px",
          title: (KIND[p.kind] || p.kind) + " · " + p.title + " · " + (p.dur || 0).toFixed(2) + "s" });
        seg.appendChild(el("span", { class: "wf-k" }, KIND[p.kind] || p.kind));
        seg.appendChild(el("span", { class: "wf-d" }, (p.dur || 0).toFixed(1) + "s"));
        seg.onclick = () => {
          if (mode !== "tree") setMode("tree");
          const n = $$(".tl-phase")[i];
          if (n) { n.classList.add("hi"); n.scrollIntoView({ block: "center", behavior: "smooth" }); setTimeout(() => n.classList.remove("hi"), 1400); }
        };
        bar.appendChild(seg);
      });
      wfHost.appendChild(bar);
      wfHost.appendChild(el("div", { class: "wf-cap" }, "段宽 = 该相位模拟耗时占比 · 悬停看全名 · 点击定位时间线 · 共 " + ph.length + " 相位 / " + total.toFixed(1) + "s"));
    }

    function resolve(date) {
      const d = dayList.find(x => x.date === date) || dayList[0];
      cs = d.chain || {};
      setHeroMeta(hero, [["决策日", cs.date || d.date], ["轮数", cs.rounds || 12], ["相位", (cs.phases || []).length + " 段"], ["视图", { tree: "树", list: "列表", table: "表格" }[mode]]]);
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

    const s1 = section(sec, "三道风险闸", "今日 R12 快照");
    const gg = el("div", { class: "grid g3" });
    (B.chain_sample?.risk_gates || []).forEach(g => {
      const k = el("div", { class: "gate", "data-pass": String(!!g.pass) });
      k.appendChild(el("div", { class: "name" }, g.name));
      k.appendChild(el("div", { class: "result " + (g.pass ? "pass" : "fail") }, g.pass ? "PASS" : "FAIL"));
      k.appendChild(el("div", { class: "reason" }, g.detail));
      gg.appendChild(k);
    });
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

  /* ---- LAB (研究实验室) ---- */
  RENDER.lab = function (sec, hero) {
    heroMeta(hero, [["消融口径", "leave-one-out"], ["校准分位", (B.calib || []).length + " bin"], ["轮数网格", (B.gain || []).length + " 点"]]);

    const s1 = section(sec, "离一求多 · 边际贡献", "移除某位大师后 ΔR12 累计收益");
    const row = el("div", { class: "grid g2" });
    const ap = card("Ablation", "Δ 累计收益", "");
    const entries = Object.entries(B.ablation || {}).sort((a, b) => b[1].r_ret_delta - a[1].r_ret_delta);
    const maxAbs = Math.max(...entries.map(([, v]) => Math.abs(v.r_ret_delta))) || 1;
    const amt = el("div", { class: "meter" });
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

    const dp = card("大师分歧热力图", "近 8 决策日 × 大师", "");
    const heat = el("div", { class: "heat", style: "grid-template-columns: 108px repeat(8, 1fr)" });
    const rng = mulberry32(88);
    heat.appendChild(el("div", { class: "hc axis" }, "master \\ day"));
    (B.days || []).slice(-8).forEach(d => heat.appendChild(el("div", { class: "hc axis" }, d.date.slice(5))));
    (B.masters || []).slice(0, 8).forEach(m => {
      heat.appendChild(el("div", { class: "hc axis" }, m.name.split(" · ")[0]));
      (B.days || []).slice(-8).forEach(() => {
        const v = Math.round(rng() * 4 - 2);
        heat.appendChild(el("div", { class: "hc", "data-v": v }, v > 0 ? "+" + v : String(v)));
      });
    });
    dp.b.appendChild(heat);
    dp.b.appendChild(el("div", { class: "muted", style: "margin-top:10px" }, "±1 温和 · ±2 强烈 · 0 中性 · 分歧为演示占位（非契约字段）"));
    row2.appendChild(dp.c);
    s2.appendChild(row2);

    // synchronous canvas paint
    {
      const gc = (B.gain || []).map(g => g.rounds), gv = (B.gain || []).map(g => g.gain);
      const c2 = cssColor("var(--c1)");
      lineChart(gcv, [{ color: c2, values: gv, width: 2, fill: toRgba(c2, .10) }], { count: gc.length, dates: gc.map(String), decimals: 3, noBaseline: true });
      const pred = (B.calib || []).map(c => c.bin), act = (B.calib || []).map(c => c.actual);
      lineChart(ccv, [
        { color: cssColor("var(--txt-mute)"), values: pred, width: 1.3 },
        { color: cssColor("var(--c1)"), values: act, width: 2 },
      ], { count: (B.calib || []).length, dates: (B.calib || []).map((_, i) => (i + 1) + "位"), decimals: 2 });
    }
  };

  /* ================= Router ================= */
  function go(id) {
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
    get(k, d) { try { return localStorage.getItem("mtq:" + k) ?? d; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("mtq:" + k, v); } catch (e) {} },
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
        group: "决策日", ico: "▸", label: d.date + " · " + (STATE_CN[d.state] || d.state), hint: "consensus " + (+d.consensus).toFixed(2),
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
      if (/^[1-9]$/.test(e.key)) { const v = VIEWS[+e.key - 1]; if (v) { e.preventDefault(); go(v.id); } return; }
      if ($("#drawer-overlay")?.classList.contains("on")) return;  // drawer open: no workspace scrub
      if (state.view === "workspace" && wsApi) {
        if (e.key === "j" || e.key === "ArrowRight" || e.key === "]") { e.preventDefault(); wsApi.move(1); }
        else if (e.key === "k" || e.key === "ArrowLeft" || e.key === "[") { e.preventDefault(); wsApi.move(-1); }
        else if (e.key === "t") { wsApi.today(); }
      }
    });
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

    const initial = (location.hash || "#workspace").slice(1);
    go(VIEWS.some(v => v.id === initial) ? initial : "workspace");

    let rz;
    window.addEventListener("resize", () => { clearTimeout(rz); rz = setTimeout(() => { renderTicker(); go(state.view); }, 180); });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
