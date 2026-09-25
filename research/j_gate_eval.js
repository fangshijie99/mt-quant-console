// j_gate_eval.js — J组合收门槛计数器 v1 (只读评估, 无状态, 确定性)
// 门槛源: pools.json dual_pool_ruling 收门槛(前瞻纸面≥6个月且E>0且跟踪偏离≤3%且无熔断且流程符合率100%)
// 教义: 回填不计入前瞻(STRATEGY §11.1#4) — 前瞻起点 = 引擎数据尾(ts最大值), 此前全为回填基线
// 只读输入: paper_ledger.jsonl(PAPER-J) + paper_track_J --dump({trades,fills}) + execution.json(breakers)
// 输出: stdout + JSON(--out, 默认TEMP, 不进repo)
// 用法: node research/paper_track_J.js --out - --dump <TMP/dump.json>
//       node research/j_gate_eval.js --ledger output/paper_ledger.jsonl --dump <TMP/dump.json> [--out PATH]
const fs = require("fs"), os = require("os"), path = require("path");
const args = {};
for (let i = 2; i < process.argv.length; i += 2) args[process.argv[i].replace(/^--/, "")] = process.argv[i + 1];
const LEDGER = args.ledger || path.join(__dirname, "..", "output", "paper_ledger.jsonl");
const DUMP = args.dump;
const EXEC = args.exec || path.join(__dirname, "execution.json");
const OUT = args.out || path.join(os.tmpdir(), "j_gate_eval.json");
const STRAT = args.strategy || "paper_J"; // 多纸面: --strategy <name> 过滤账本(默认paper_J)
if (!DUMP) { console.error("need --dump <paper_track_J dump>"); process.exit(1); }
const dump = JSON.parse(fs.readFileSync(DUMP, "utf8"));
const engFills = dump.fills, engTrades = dump.trades;
const ledFills = fs.readFileSync(LEDGER, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l)).filter(f => f.strategy === STRAT);
// 前瞻起点 = 引擎数据尾
const dataEnd = engFills.map(f => f.ts.slice(0, 10)).sort().pop();
const fwd = ledFills.filter(f => f.ts.slice(0, 10) > dataEnd);
const back = ledFills.filter(f => f.ts.slice(0, 10) <= dataEnd);
// 跟踪偏离(全量: 回填+前瞻 vs 引擎期望)
const engById = new Map(engFills.map(f => [f.id, f]));
const ledById = new Map(ledFills.map(f => [f.id, f]));
let miss = 0, extra = 0, mismatch = 0;
for (const [id, e] of engById) {
  const l = ledById.get(id);
  if (!l) { miss++; continue; }
  if (l.qty !== e.qty || Math.abs(l.price - e.price) > 1e-9 || Math.abs((l.fee || 0) - (e.fee || 0)) > 1e-6) mismatch++;
}
for (const id of ledById.keys()) if (!engById.has(id)) extra++;
const devRate = (miss + extra + mismatch) / Math.max(1, engFills.length);
// E(R)直连: ledger卖单按(标的,时间序)与引擎trades 1:1配对取R(每trade恒对应一次整仓卖出); 数量不对等则parity失败
const symOf = s => s.replace(/\.SH$|\.SZ$/, "");
const engBySym = {}, ledSellBySym = {};
for (const t of engTrades) (engBySym[t.k] = engBySym[t.k] || []).push(t);
for (const f of ledFills.filter(f => f.side === "sell")) (ledSellBySym[symOf(f.symbol)] = ledSellBySym[symOf(f.symbol)] || []).push(f);
let parityOK = true; const fwdR = [];
for (const sym in engBySym) {
  const et = engBySym[sym].sort((a, b) => a.d < b.d ? -1 : 1);
  const ls = (ledSellBySym[sym] || []).sort((a, b) => a.ts < b.ts ? -1 : 1);
  if (et.length !== ls.length) { parityOK = false; continue; }
  for (let i = 0; i < et.length; i++) if (ls[i].ts.slice(0, 10) > dataEnd) fwdR.push(et[i].r);
}
const fwdE = fwdR.length ? fwdR.reduce((a, b) => a + b, 0) / fwdR.length : null;
// 前瞻¥pnl(FIFO按标的配对, 全额平仓假设: ledger卖单恒为整仓)
const fwdBySym = {};
for (const f of fwd) (fwdBySym[f.symbol] = fwdBySym[f.symbol] || []).push(f);
let fwdRounds = 0, fwdPnl = 0;
for (const sym in fwdBySym) {
  const buys = [];
  const rows = fwdBySym[sym].sort((a, b) => a.ts < b.ts ? -1 : 1);
  for (const f of rows) {
    if (f.side === "buy") buys.push(f);
    else if (f.side === "sell" && buys.length) {
      const b = buys.shift();
      const q = Math.min(b.qty, f.qty);
      fwdRounds++;
      fwdPnl += (f.price * q - (f.fee || 0) * q / f.qty) - (b.price * q + (b.fee || 0) * q / b.qty);
    }
  }
}
const fwdDays = new Set(fwd.map(f => f.ts.slice(0, 10))).size;
// 熔断(只读execution.json)
const exec = JSON.parse(fs.readFileSync(EXEC, "utf8"));
const bk = exec.breakers || {};
const dayTrip = (bk.day_move ?? 0) <= (bk.day_limit ?? -0.02);
const weekTrip = (bk.week_move ?? 0) <= (bk.week_limit ?? -0.06);
const pmActive = !!((exec.paper_mode || {}).active);   // H5: 宪法连亏回纸面本身就是熔断动作, 无熔断门必须看它
const noBreaker = !dayTrip && !weekTrip && !pmActive;
// 流程符合率(id唯一 + 数量一致)
const ids = ledFills.map(f => f.id);
const compliant = ids.length === new Set(ids).size && ledFills.length === engFills.length && parityOK;
const gates = [
  { k: "前瞻≥6个月(≥122交易日)", v: fwdDays + "天", pass: fwdDays >= 122 },
  { k: "E>0(前瞻R直连)", v: fwdR.length + "轮/E=" + (fwdE == null ? "—" : fwdE.toFixed(3) + "R") + "/¥" + fwdPnl.toFixed(0), pass: fwdR.length > 0 && fwdE > 0, note: "卖单按(标的,时间序)join引擎trades取R" },
  { k: "跟踪偏离≤3%", v: (devRate * 100).toFixed(2) + "%(miss" + miss + "/extra" + extra + "/mm" + mismatch + ")", pass: devRate <= 0.03 },
  { k: "无熔断", v: "day" + bk.day_move + "/week" + bk.week_move + "/连亏" + bk.losing_streak, pass: noBreaker },
  { k: "流程符合率100%", v: "id唯一+" + ledFills.length + "==" + engFills.length, pass: compliant },
];
const engE = engTrades.reduce((a, t) => a + t.r, 0) / Math.max(1, engTrades.length);
const out = { data_end: dataEnd, backfill_fills: back.length, forward_fills: fwd.length, forward_days: fwdDays,
  forward_rounds: fwdRounds, forward_pnl_yuan: +fwdPnl.toFixed(2), forward_E_R: fwdE == null ? null : +fwdE.toFixed(3),
  parity_ok: parityOK, engine_E_R: +engE.toFixed(3),
  dev_rate: +devRate.toFixed(4), gates, all_pass: gates.every(g => g.pass),
  guard_select_main: fwdRounds >= 20 };
console.log("[j-gate] data_end=" + dataEnd + " backfill=" + back.length + " forward=" + fwd.length + "(" + fwdDays + "天)" +
  " fwdRounds=" + fwdRounds + " pnl=¥" + fwdPnl.toFixed(0) + " dev=" + (devRate * 100).toFixed(2) + "%" +
  " breaker=" + (noBreaker ? "OK" : "TRIPPED") + " compliant=" + compliant);
gates.forEach(g => console.log("  [" + (g.pass ? "PASS" : "GAP") + "] " + g.k + " : " + g.v + (g.note ? " (" + g.note + ")" : "")));
console.log("  => " + (out.all_pass ? "ALL PASS(收)" : "未达(放, 继续前瞻)"));
console.log("  [GUARD] forward样本" + fwdRounds + "轮: " + (out.guard_select_main ? "达标" : "不足(n<20轮)——禁据此选主盘(工程验收可, 期望判断须≥6个月前瞻)"));
fs.writeFileSync(OUT, JSON.stringify(out, null, 2));
console.log("[j-gate] -> " + OUT);
