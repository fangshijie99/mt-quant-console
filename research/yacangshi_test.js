// yacangshi_test.js — T3合成场景（node research/yacangshi_test.js），非0退出=红
// S1 空仓周五在池→BUY；S2 持仓平稳→HOLD；S3 破MA200→SELL；S4 跳空穿止损→SELL；S5 真实数据→HOLD_CASH（与已提交输出一致）
const assert = require("assert");
const fs = require("fs"), path = require("path");
const mod = require("./yacangshi_signal.js");
function bars(n, fn) {
  const out = [], base = Date.UTC(2024, 0, 1);
  for (let i = 0; i < n; i++) {
    const px = fn(i);
    const d = new Date(base + i * 86400000).toISOString().slice(0, 10);
    out.push({ d, o: px, c: px, h: px, l: px, v: 1000 });
  }
  return out;
}
let n = 0;
function ok(name, cond) { n++; assert(cond, "FAIL " + name); console.log("PASS " + name); }
// S1: 上升趋势，第264根（周五）在池 → BUY
const up = bars(264, i => +(8 + i * 0.01).toFixed(3));
const s1 = mod.computeSignal(up, { position: null });
ok("S1-BUY", s1.card.action === "BUY_NEXT_MONDAY_OPEN" && s1.touched === true && s1.nextState.position && s1.nextState.position.presumed === true);
// S2: S1影子仓 + 平稳一根 → HOLD
const up2 = up.concat([{ d: "2024-09-23", o: 10.64, c: 10.64, h: 10.64, l: 10.64, v: 1000 }]);
const s2 = mod.computeSignal(up2, s1.nextState);
ok("S2-HOLD", s2.card.action === "HOLD_POSITION" && s2.touched === false);
// S3: 下降尾 + 手工仓（未触止损）→ SELL（破MA200）
const dn = bars(260, i => +(10 - i * 0.0154).toFixed(3));
const s3 = mod.computeSignal(dn, { position: { entry: 6.05, atr_at_entry: 0.05, stop: 5.8, entry_date: "2024-09-01", target_w: 0.3, presumed: true } });
ok("S3-SELL-ma", s3.card.action === "SELL_NEXT_MONDAY_OPEN" && s3.nextState.last_exit.reason === "ma");
// S4: 缺口穿止损 → SELL（触止损）
const s4 = mod.computeSignal(dn, { position: { entry: 6.5, atr_at_entry: 0.05, stop: 6.6, entry_date: "2024-09-01", target_w: 0.3, presumed: true } });
ok("S4-SELL-stop", s4.card.action === "SELL_NEXT_MONDAY_OPEN" && /stop/.test(s4.nextState.last_exit.reason));
// S5: 真实数据空仓 → HOLD_CASH（与已提交输出一致）
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const s5 = mod.computeSignal(real["sh510300_qfq"], { position: null });
const committed = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "output", "yacangshi_signal.json"), "utf8"));
ok("S5-INVARIANT", s5.card.action === "HOLD_CASH" && s5.card.action === committed.action && s5.card.in_pool === false);
// S6: 脏持仓（手改坏）按空仓处理，不崩
const s6 = mod.computeSignal(up, { position: { entry: "xx", stop: null, target_w: NaN } });
ok("S6-CORRUPT", s6.card.action === "BUY_NEXT_MONDAY_OPEN" && s6.nextState.position && s6.nextState.position.presumed === true);
// S7: 陈旧持仓（entry_date超30日历日）按空仓处理 → 周五在池重开BUY，不崩不沿用陈旧stop
const s7 = mod.computeSignal(up, { position: { entry: 8.0, atr_at_entry: 0.05, stop: 7.0, entry_date: "2020-01-01", target_w: 0.3, presumed: true } });
ok("S7-STALE", s7.card.action === "BUY_NEXT_MONDAY_OPEN" && s7.nextState.position && s7.nextState.position.entry_date !== "2020-01-01");
console.log("ALL-PASS " + n);
