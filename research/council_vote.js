// council_vote.js — STEP8a选票引擎：14卡规则谓词（纯函数）＋全历史回放 → research/votes.jsonl
// 诚实边界：谓词傻大白，只吃OHLCV派生（复用bt.js PREP）；flat=不下注（沿用mock的nonzero过滤语义）；
// 校准跑出啥就是啥，禁拟合； الثلاث trend簇（minervini/livermore/kullamagi/brooks）预期高度相关，不装独立。
// 消费清单(2026-09-24实证+重建, masters/*.json decision_inputs对照): 真消费=收盘/MA200/斜率/Don55/mom20/ER/244日高/高低开/滞后收盘/实体影线/ATR20代理;
// minervini+KULLAMAGI/BROOKS已按卡面规则补齐(mom20门/MA向上/实体影线0.3ATR, ATR用atr20代理); 装饰性(卡面有、引擎不用)=vol20_ann/成交量/宏观/财报/分型等;
// 硬编码flat=dalio/bogle/steenbarger(T3测试锁定, 不动);
// livermore/kullamagi谓词全同(伪独立); quorum<2/权重硬编码/无分裂阈值(见dayConsensus)。合力输出仅展示+影子，不驱动仓位。
const fs = require("fs"), path = require("path");
const B = require("./bt.js");
const X = B.PREP["510300"];
function L(stance, conf, rule) { return { stance, conf, rule }; }
function FLAT(rule) { return { stance: "flat", conf: 0.5, rule }; }
// 预计算：效率比ER（KAMA式）与244日滚动最高（供marks/keynes/danbin）
function precompute() {
  const c = X.c, n = X.n, er = new Array(n).fill(null), hi = new Array(n).fill(null);
  let mx = -Infinity;
  for (let i = 0; i < n; i++) {
    mx = Math.max(mx, c[i]);
    if (i >= 244) { let m2 = -Infinity; for (let j = i - 244; j <= i; j++) m2 = Math.max(m2, c[j]); hi[i] = m2; }
    else hi[i] = mx;
    if (i >= 20) { let s = 0; for (let t = i - 19; t <= i; t++) s += Math.abs(c[t] - c[t - 1]); er[i] = s > 0 ? Math.abs(c[i] - c[i - 20]) / s : 0; }
  }
  return { er, hi };
}
const C = precompute();
const above = i => X.ma200[i] != null && X.c[i] > X.ma200[i];
const slopeUp = i => X.ma200[i] != null && X.slope200[i] != null && X.slope200[i] > 0;
const breakout = i => X.hh55[i] != null && X.c[i] >= X.hh55[i];
const CARDS = [
  { id: "minervini", vote: i => (above(i) && slopeUp(i) && X.mom20[i] != null && X.mom20[i] > 0 && breakout(i)) ? L("long", 0.70, "breakout+gate+mom") : FLAT("pool-off") },
  { id: "livermore", vote: i => breakout(i) ? L("long", 0.65, "key-point") : FLAT("no-point") },
  { id: "kullamagi", vote: i => (breakout(i) && slopeUp(i)) ? L("long", 0.60, "breakout+ma-up") : FLAT("no-break") },
  { id: "al_brooks", vote: i => { if (!breakout(i)) return FLAT("no-break"); const r = X.h[i], l = X.l[i], a = X.atr20[i] || 0; const entity = Math.abs(X.c[i] - X.o[i]), upper = r - Math.max(X.c[i], X.o[i]); return (entity > 0.3 * a && upper < 0.3 * Math.max(entity, 1e-9)) ? L("long", 0.60, "breakout+body") : FLAT("upper-shadow"); } },
  { id: "kaufman", vote: i => { if (C.er[i] == null || C.er[i] <= 0.3) return FLAT("choppy"); return (above(i) && slopeUp(i) && breakout(i)) ? L("long", 0.60, "efficient-trend") : FLAT("no-setup"); } },
  { id: "marks", vote: i => { if (X.ma200[i] == null) return FLAT("no-ma"); const ext = X.c[i] / X.ma200[i] - 1; if (ext > 0.30) return FLAT("refuse-chase"); const dd = X.c[i] / C.hi[i] - 1; return dd < -0.20 ? L("long", 0.55, "fear-value") : FLAT("mid-pendulum"); } },
  { id: "dalio", inactive_by_design: true, vote: () => FLAT("macro-sets-caps") }, // A8(2026-09-27): 恒flat卡, 共识分母只计表态卡(dayConsensus用nz), 本标记供展示与审计识别
  { id: "taleb", vote: i => { if (i < 1) return FLAT("warmup"); return (X.c[i] / X.c[i - 1] - 1 <= -0.03) ? L("short", 0.60, "tail-day") : FLAT("no-tail"); } },
  { id: "natenberg", vote: i => { const m = X.mom20[i]; if (m == null) return FLAT("warmup"); if (m > 0.10) return L("short", 0.55, "overbought-fade"); if (m < -0.10) return L("long", 0.55, "oversold-bounce"); return FLAT("mid-vol"); } },
  { id: "bogle", inactive_by_design: true, vote: () => FLAT("cost-hurdle") }, // A8同上
  { id: "danbin", vote: i => { if (X.ma200[i] == null) return FLAT("no-ma"); return (X.c[i] / X.ma200[i] - 1 < -0.15) ? L("long", 0.55, "deep-value") : FLAT("no-margin"); } },
  { id: "keynes", vote: i => { if (X.ma200[i] == null) return FLAT("no-ma"); const dd = X.c[i] / C.hi[i] - 1; return (!above(i) && !slopeUp(i) && dd < -0.15) ? L("short", 0.60, "crisis-macro") : FLAT("no-crisis"); } },
  { id: "chan", vote: i => { if (i < 6) return FLAT("warmup"); return (X.c[i - 5] == null || X.c[i - 5] <= 0) ? FLAT("warmup") : ((X.c[i] / X.c[i - 5] - 1 < -0.08 && X.c[i] / X.c[i - 1] - 1 > 0.01) ? L("long", 0.55, "oversold-bounce") : FLAT("no-setup")); } },
  { id: "steenbarger", inactive_by_design: true, vote: () => FLAT("coach-no-call") }, // A8同上
];
function runVoters(outPath) {
  const lines = [];
  for (let i = 260; i < X.n; i++) {
    const d = X.d[i];
    for (const card of CARDS) {
      const v = card.vote(i);
      lines.push(JSON.stringify({ date: d, guru: card.id, stance: v.stance, conf: v.conf, rule: v.rule }));
    }
  }
  fs.writeFileSync(outPath || path.join(__dirname, "votes.jsonl"), lines.join("\n") + "\n");
  console.log("[votes] days=" + (X.n - 260) + " cards=" + CARDS.length + " lines=" + lines.length);
  return lines.length;
}
function dayViews(n) {
  const out = new Map();
  const from = Math.max(260, X.n - (n || 90));
  for (let i = from; i < X.n; i++) {
    out.set(X.d[i], CARDS.map(c => { const v = c.vote(i); return { guru_id: c.id, stance: v.stance, conf: v.conf, rule: v.rule }; }));
  }
  return out;
}
function dayConsensus(vs) {
  const nz = vs.filter(v => v.stance === "long" || v.stance === "short");
  if (nz.length < 2) return { consensus: null, minority: null };
  const w = nz.reduce((s, v) => s + v.conf, 0);
  const c = nz.reduce((s, v) => s + (v.stance === "long" ? v.conf : -v.conf), 0) / w;
  const opp = nz.filter(v => (c > 0 && v.stance === "short") || (c < 0 && v.stance === "long")).sort((a, b) => b.conf - a.conf)[0];
  return { consensus: +c.toFixed(3), minority: opp ? { guru_id: opp.guru_id, stance: opp.stance, conf: opp.conf, reason: opp.rule } : null };
}
if (require.main === module) runVoters();
module.exports = { CARDS, runVoters, dayViews, dayConsensus };
