// attribution_J.js — R13最小收益归因S4 (J裸策略 vs 基准主腿000300raw)
// 口径声明:
//  - J: pf(["510300","159915","518880"], 生产基线CFG don55/gate ma200+slope/m2/K3/risk1%/cap40%/cash1%/start2014-06-03)
//    归因对裸策略: 不传 parkBond/degrade/corrGate (生产degrade/park只影响纸面/显示口径, 归因剥离看选时+个股beta)。
//    fee万0.5/slip5bp/cash1% 与J生产CFG一致 (COSTS.FEE/SLIP/CASH), COSTS.YEAR=244 年化。
//  - pf签名复用: pf(keys,cfg)->{trades,eq}, eq字段 {d,v,exp,gapR,stopR,...}; Rs=eq.v日收益 (v[i]/v[i-1]-1)。
//  - 基准数据源复用 build_perf.js prep逻辑(13-26行): real[sym_qfq]||real[sym_raw] + r=c[i]/c[i-1]-1, 复权口径跟全仓一致(qfq)。
//    主腿 000300(raw): real.sh000300_raw (指数只有raw); 副腿 510300 B&H: real.sh510300_qfq(回落raw) 日收益=持有收益。
//  - 滚动OLS: Rs=alpha+beta*Rb+e, 窗244/步长20/最小120预热(有效对<120跳过); beta=Cov/Var, alpha日序列=Rs-beta*Rb,
//    alpha_cagr=mean(alpha日)*244, R2=Cov^2/(Var_s*Var_b), TE=std(alpha日)*sqrt(244,样本std), IR=alpha_cagr/TE。
//  - 汇总 beta/r2/alpha_cagr 均为滚动窗均值 (beta均值); UI句放summary.ui_sentence。
// fail-loud: research/real.json 缺失即抛错(与bt.js同); 退出码除崩溃恒0 (成功0, pending也0)。
const fs = require("fs"), path = require("path");
const REAL_P = path.join(__dirname, "real.json");
if (!fs.existsSync(REAL_P)) throw new Error("[attribution_J] 仓库数据缺失: " + REAL_P + " —— 拒绝静默降级，请先跑 research/update.js");
const COSTS = require("./costs.js");
const { pf } = require("./pf.js");
const YEAR = COSTS.YEAR; // 244

function main() {
  // J裸策略 (不传parkBond/degrade/corrGate — 归因对裸策略, 见头注释)
  const CFG = { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40,
    zisuan: false, fee: COSTS.FEE, slip: COSTS.SLIP, cashRate: 0.01, start: "2014-06-03" };
  const { eq } = pf(["510300", "159915", "518880"], CFG);
  if (!eq || eq.length < 2) throw new Error("[attribution_J] J eq过短");
  // 基准 (复用build_perf prep口径: _qfq||_raw, r=c/c[-1]-1)
  const real = JSON.parse(fs.readFileSync(REAL_P, "utf8"));
  if (!real.sh000300_raw) throw new Error("[attribution_J] 基准缺失: sh000300_raw");
  const mainRows = real.sh000300_raw;
  const subRows = real.sh510300_qfq || real.sh510300_raw;
  if (!subRows) throw new Error("[attribution_J] 基准缺失: sh510300_qfq/raw");
  const retMap = (rows) => {
    const m = new Map();
    for (let i = 0; i < rows.length; i++) {
      const r = i ? rows[i].c / rows[i - 1].c - 1 : 0;
      m.set(rows[i].d, { r, c: rows[i].c });
    }
    return m;
  };
  const mMain = retMap(mainRows), mSub = retMap(subRows);
  // 对齐到J日期: Rs[i]=v[i]/v[i-1]-1 (i>=1), Rb取同日基准日收益
  const dates = [], Rs = [], Rb = [], RbSub = [], Pb = [], PbSub = [];
  for (let i = 1; i < eq.length; i++) {
    const d = eq[i].d;
    const a = mMain.get(d), b = mSub.get(d);
    if (!a || !b || !isFinite(a.r) || !isFinite(b.r)) continue;
    const rs = eq[i].v / eq[i - 1].v - 1;
    if (!isFinite(rs)) continue;
    dates.push(d); Rs.push(rs); Rb.push(a.r); RbSub.push(b.r); Pb.push(a.c); PbSub.push(b.c);
  }
  const N = Rs.length;
  if (N < 120) throw new Error("[attribution_J] 有效对不足120: " + N);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const covVar = (x, y) => {
    const mx = mean(x), my = mean(y);
    let cv = 0, vx = 0, vy = 0;
    for (let i = 0; i < x.length; i++) { cv += (x[i] - mx) * (y[i] - my); vx += (x[i] - mx) ** 2; vy += (y[i] - my) ** 2; }
    const n = x.length;
    return { cov: cv / n, vx: vx / n, vy: vy / n };
  };
  const WIN = 244, STEP = 20, MINW = 120;
  const windows = [];
  for (let s = 0; s + WIN <= N; s += STEP) {
    const rsW = Rs.slice(s, s + WIN), rbW = Rb.slice(s, s + WIN);
    const valid = rsW.filter((v, i) => isFinite(v) && isFinite(rbW[i])).length;
    if (valid < MINW) continue;
    const { cov, vx, vy } = covVar(rsW, rbW); // vx=Var(Rs), vy=Var(Rb)
    const beta = vy > 0 ? cov / vy : 0;
    const act = rsW.map((v, i) => v - beta * rbW[i]);
    const aMean = mean(act);
    const alpha_cagr = aMean * YEAR;
    const r2 = (vx > 0 && vy > 0) ? (cov * cov) / (vx * vy) : 0;
    let sd = 0;
    if (act.length > 1) { const m = aMean; sd = Math.sqrt(act.reduce((a, b) => a + (b - m) ** 2, 0) / (act.length - 1)); }
    const te = sd * Math.sqrt(YEAR);
    const ir = te !== 0 ? alpha_cagr / te : 0;
    windows.push({ start_date: dates[s], end_date: dates[s + WIN - 1], n: WIN,
      beta: +beta.toFixed(4), alpha_cagr: +alpha_cagr.toFixed(4), r2: +r2.toFixed(4),
      te: +te.toFixed(4), ir: +ir.toFixed(3) });
  }
  if (!windows.length) throw new Error("[attribution_J] 无有效滚动窗");
  const avg = (k) => windows.reduce((a, w) => a + w[k], 0) / windows.length;
  const betaM = avg("beta"), alphaM = avg("alpha_cagr"), r2M = avg("r2"), teM = avg("te"), irM = avg("ir");
  // CAGR (交易日口径, 与pf.stats一致: pow(Vend/V0,244/N)-1)
  const jCagr = Math.pow(eq[eq.length - 1].v / eq[0].v, YEAR / eq.length) - 1;
  const bCagr = Math.pow(Pb[Pb.length - 1] / Pb[0], YEAR / Pb.length) - 1;
  const bCagrSub = Math.pow(PbSub[PbSub.length - 1] / PbSub[0], YEAR / PbSub.length) - 1;
  const years = eq.length / YEAR;
  const betaContrib = betaM * bCagr;
  const X = years.toFixed(1), C = (jCagr * 100).toFixed(2), B = (betaContrib * 100).toFixed(2),
    A = (alphaM * 100).toFixed(2), R2 = r2M.toFixed(3);
  let ui = `过去${X}年CAGR ${C}%中约${B}%随基准(beta=${betaM.toFixed(3)})，超额${A} pp/年，R²=${R2}`;
  if (r2M < 0.5) ui += `；跟涨解释力弱，多为选时/仓位贡献`;
  const out = {
    meta: { strategy: "J", universe: ["510300", "159915", "518880"],
      cfg: { don: 55, gate: "ma200+slope", m: 2, K: 3, risk: 0.01, cap: 0.40, zisuan: false, fee: COSTS.FEE, slip: COSTS.SLIP, cashRate: 0.01, start: "2014-06-03", naked: "不传parkBond/degrade/corrGate(归因对裸策略)" },
      costs: { fee: COSTS.FEE, slip: COSTS.SLIP, cashRate: 0.01, year: YEAR },
      benchmark: { main: "sh000300_raw", sub: "sh510300_qfq(B&H)", note: "复用build_perf prep口径(_qfq||_raw, r=c/c[-1]-1); OLS主腿000300raw" },
      window: WIN, step: STEP, min_warmup: MINW, eq_len: eq.length, paired_n: N,
      j_range: [eq[0].d, eq[eq.length - 1].d] },
    summary: { n_windows: windows.length, years: +years.toFixed(2),
      j_cagr: +jCagr.toFixed(4), bench_cagr_main: +bCagr.toFixed(4), bench_cagr_sub510300: +bCagrSub.toFixed(4),
      beta: +betaM.toFixed(4), alpha_cagr: +alphaM.toFixed(4), r2: +r2M.toFixed(4),
      te: +teM.toFixed(4), ir: +irM.toFixed(3), beta_mean: +betaM.toFixed(4),
      beta_contrib: +betaContrib.toFixed(4), ui_sentence: ui },
    windows
  };
  const outP = path.join(__dirname, "..", "output", "attribution_J.json");
  fs.writeFileSync(outP, JSON.stringify(out, null, 2));
  console.log(`[attribution_J] windows=${windows.length} paired=${N} range=${eq[0].d}~${eq[eq.length-1].d}`);
  console.log(`  beta(mean)=${betaM.toFixed(4)} alpha_cagr(mean)=${(alphaM * 100).toFixed(2)}% r2(mean)=${r2M.toFixed(4)} TE(mean)=${(teM * 100).toFixed(2)}% IR(mean)=${irM.toFixed(3)}`);
  console.log(`  J CAGR=${(jCagr * 100).toFixed(2)}% bench000300=${(bCagr * 100).toFixed(2)}% bench510300=${(bCagrSub * 100).toFixed(2)}%`);
  console.log(`  UI: ${ui}`);
}
if (require.main === module) { main(); }
module.exports = {};
