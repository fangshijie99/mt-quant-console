// M1-W6: 压舱石信号卡 v1 — node research/yacangshi_signal.js
const fs = require("fs"), path = require("path");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const k = real["sh510300_qfq"];
const c = k.map(r => r.c);
const ma200 = c.map((_, i) => i < 199 ? null : c.slice(i-199, i+1).reduce((a,b)=>a+b,0)/200);
const mom20 = c.map((v, i) => i < 20 ? null : v/c[i-20] - 1);
const r = c.map((v, i) => i ? v/c[i-1] - 1 : 0);
const vol20 = r.map((_, i) => i < 20 ? null : Math.sqrt(r.slice(Math.max(0,i-19), i+1).reduce((a,b)=>a+b*b,0)/Math.min(i,20)) * Math.sqrt(244));
const tr = k.map((row, i) => i ? Math.max(row.h-row.l, Math.abs(row.h-c[i-1]), Math.abs(row.l-c[i-1])) : row.h-row.l);
const atr = tr.map((_, i) => i < 14 ? null : tr.slice(i-13, i+1).reduce((a,b)=>a+b,0)/14);

const i = c.length - 1;
const gate = {
  close: +c[i].toFixed(3), ma200: +ma200[i].toFixed(3),
  above: c[i] > ma200[i],
  slope_up: ma200[i] > ma200[i-20],
  mom20: +mom20[i].toFixed(4),
  vol20_ann: +vol20[i].toFixed(4),
  atr14: +atr[i].toFixed(4),
};
const inPool = gate.above && gate.slope_up && gate.mom20 > 0;
const sigDow = new Date(k[i].d + "T12:00:00").getDay();
const stopDist = Math.max(2 * gate.atr14, 0.04 * gate.close);
const targetW = inPool ? +(Math.min(0.30, 0.18 / Math.max(gate.vol20_ann, 0.05))).toFixed(3) : 0;
const card = {
  signal_date: k[i].d, strategy: "yacangshi_v1", frequency: "daily-status/weekly-exec",
  gate, in_pool: inPool,
  position: {
    target_w: targetW,
    stop_price: inPool ? +(gate.close - stopDist).toFixed(3) : null,
    stop_dist_pct: +(stopDist / gate.close).toFixed(4),
  },
  action: inPool ? (sigDow === 5 ? "BUY_NEXT_MONDAY_OPEN" : "WATCH_ONLY_UNTIL_FRIDAY") : "HOLD_CASH",
  regime_note: inPool ? "趋势池内" : "观望期 (压舱石条款: 均线下方不接刀)",
  account_model: "isolated_1M_per_symbol",
  disclaimer: "模拟信号 · 非投资建议 · 执行动作仅限周五",
};
const out = path.join(__dirname, "..", "output");
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "yacangshi_signal.json"), JSON.stringify(card, null, 2));
console.log("[signal] date=" + card.signal_date + " in_pool=" + inPool + " action=" + card.action + " target_w=" + targetW);
