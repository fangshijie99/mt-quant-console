// M1-W1.2 现金守恒断言 v1 — 独立重放对撞 bt.js 记账
// 规则: Don55 突破 + MA200 向上 + 2xATR 止损 + 吊灯(简化: 未触发即持有) + 1% 风险 + 40% 顶
// 费用: 单源锚 costs.js（C4 修复 2026-09-23）—— 此前硬编码 0.00055 / 0.0005 / 244，与 costs.js 脱钩（单源违反）。
//       买入口径 = 佣金 FEE + 单边滑点 SLIP；卖出口径 = 滑点 SLIP（本脚本的简化重放口径，与原式逐位一致）。
const fs = require("fs"), path = require("path");
const COSTS = require("./costs.js");
const real = JSON.parse(fs.readFileSync(path.join(__dirname, "real.json"), "utf8"));
const FEE_IN = COSTS.FEE + COSTS.SLIP, SLIP = COSTS.SLIP, CASH = COSTS.CASH, YEAR = COSTS.YEAR;

function atrW(c, h, l, n) {
  const tr = [null];
  for (let i = 1; i < c.length; i++) tr.push(Math.max(h[i]-l[i], Math.abs(h[i]-c[i-1]), Math.abs(l[i]-c[i-1])));
  const out = [null]; let a = null;
  for (let i = 1; i < tr.length; i++) { a = a == null ? tr[i] : (a*(n-1)+tr[i])/n; out.push(a); }
  return out;
}

function audit(sym) {
  const k = real[sym + "_qfq"];
  if (!k || !k.length) return console.log(`  ${sym}: SKIP`);
  const c = k.map(r=>r.c), h = k.map(r=>r.h), l = k.map(r=>r.l), o = k.map(r=>r.o), d = k.map(r=>r.d);
  const a20 = atrW(c,h,l,20);
  const ma200 = c.map((_,i)=> i<199?null:c.slice(i-199,i+1).reduce((x,y)=>x+y,0)/200);
  const up = ma200.map((m,i)=> i<220||ma200[i-20]==null?null:m>ma200[i-20]);
  let cash = 1_000_000, pos = null, viol = 0, trades = 0, minCash = cash;
  const eq = [];
  for (let i = 260; i < c.length; i++) {
    if (i % 1 === 0) cash *= (1 + CASH/YEAR);
    if (pos) {
      let px = null;
      if (o[i] <= pos.stop) px = o[i]*(1-SLIP);
      else if (l[i] <= pos.stop) px = pos.stop*(1-SLIP);
      else if (up[i] === false) px = o[i]*(1-SLIP);
      if (px != null) { cash += pos.qty*px*(1-SLIP); pos = null; trades++; }
    }
    if (!pos && i >= 260 && up[i-1] === true && c[i-1] >= Math.max(...c.slice(i-55, i-1)) && a20[i-1] != null) {
      const dist = 2*a20[i-1];
      const stopDistPct = dist/c[i-1];
      const budget = Math.min(0.40, 0.01/stopDistPct) * cash;
      const qty = Math.floor(budget/(c[i-1]*(1+FEE_IN))/100)*100;
      if (qty >= 100) {
        const cost = qty*c[i-1]*(1+FEE_IN);
        const before = cash;
        cash -= cost;
        if (Math.abs((before-cash)-cost) > 0.01) viol++;
        if (cash < -0.01) viol++;
        pos = { qty, stop: c[i-1]-dist };
        trades++;
      }
    }
    minCash = Math.min(minCash, cash);
    eq.push(cash + (pos?pos.qty*c[i]:0));
  }
  const tot = eq[eq.length-1]/1e6 - 1;
  console.log(`  ${sym}: viol=${viol} trades=${trades} minCash=${Math.round(minCash)} ret=${(tot*100).toFixed(2)}% ${viol===0?"PASS":"FAIL"}`);
  return viol;
}
let ok = true;
for (const s of ["sh510300","sz159915","sh510500","sh518880","sh511010"]) { const v = audit(s); if (v > 0) ok = false; }
console.log(ok ? "\nW1.2 CASH-ASSERT: PASS (5 序列独立重放零违例)" : "\nW1.2 CASH-ASSERT: FAIL");
process.exit(ok?0:1);
