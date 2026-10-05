// M1-W2.4+W2.1+W2.3 合并交付: 交易日历反推 + 增量 fetch + qfq 漂移检测
// 用法: node research/update.js
// 产出: real.json(增量) + cache/trading_calendar.json + research/update_report.json
const https = require("https"), fs = require("fs"), path = require("path");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const REAL = path.join(DIR, "real.json"), CAL = path.join(ROOT, "cache", "trading_calendar.json");
// 注：sh510500_raw 曾被漏抓 → 停更在 09-22（其余 09-23），且是 dual_threshold_check 的对照序列。
//     2026-09-23 补入，避免再次停更。（其 2015-04-15 的 248.6% 断层经重抓验证为上游固有，非本仓引入。）
const SERIES = [["sh510300","qfq"],["sz159915","qfq"],["sh510500","qfq"],["sh518880","qfq"],["sh511010","qfq"],["sh510300",""],["sh000300",""],["sh510500",""]];

function get(url) { // R9-A3 (2026-09-27): 硬边界 timeout 15s + 非200即throw + 1次重试
  return new Promise((res, rej) => {
    const attempt = (left) => {
      const req = https.get(url, { headers: { Referer: "https://gu.qq.com/" }, timeout: 15000 }, r => {
        let b = ""; r.on("data", d => b += d);
        r.on("end", () => { if (r.statusCode !== 200) { if (left > 0) return attempt(left - 1); rej(new Error("status " + r.statusCode)); } else res(b); });
      });
      req.on("timeout", () => { req.destroy(); if (left > 0) attempt(left - 1); else rej(new Error("timeout 15s")); });
      req.on("error", e => { if (left > 0) attempt(left - 1); else rej(e); });
    };
    attempt(1);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));
// M8: 原子落盘(先写tmp再rename, 关崩溃窗口; Windows rename覆写需先unlink)
function atomicWrite(p, s) { const t = p + ".tmp"; fs.writeFileSync(t, s); try { fs.unlinkSync(p); } catch (e) {} fs.renameSync(t, p); }

async function fetchKline(code, fq, start) {
  const all = [];
  let end = new Date().toISOString().slice(0, 10);
  for (let g = 0; g < 12; g++) {
    const u = "https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=" + code + ",day," + start + "," + end + ",800," + fq;
    const j = JSON.parse(await get(u));
    const d = (j.data || {})[code] || {};
    const rows = d[fq === "qfq" ? "qfqday" : "day"] || [];
    if (!rows.length) break;
    all.unshift(...rows);
    const first = rows[0][0];
    if (first <= start || rows.length < 800) break;
    end = new Date(Date.parse(first) - 86400000).toISOString().slice(0, 10);
    await sleep(2000);
  }
  const seen = new Set(), out = [];
  for (const r of all) { if (seen.has(r[0])) continue; seen.add(r[0]); out.push(r); }
  out.sort((a, b) => a[0] < b[0] ? -1 : 1);
  return out;
}

(async () => {
  // M8: 交易时段守卫(本地时间; 盘中跑会写未完成K线)。调度17:15不受影响; 手工盘中跑需 MTQ_ALLOW_INTRADAY=1。
  // 注意: 跳过时写显式skipped报告(看门狗heartbeat 2026-09-27), 看门狗见skipped即SKIPPED, 不再重触发→上限2次后GIVEUP待人, 属预期行为。
  if (new Date().getHours() < 15 && !process.env.MTQ_ALLOW_INTRADAY) { console.log("[update] skip: intraday guard (runs only >=15:00 local)");
    try { const bjD = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); atomicWrite(path.join(DIR, "update_report.json"), JSON.stringify({ run_at: new Date().toISOString(), date: bjD, skipped: true, reason: "intraday-guard", updated: [], stale: [], drift: [], calendar_days: 0 }, null, 2)); } catch (e) {}
    return; }
  const BUILD_ONLY = process.argv.includes("--build-only"); // N3 (2026-09-27): 只重放下游构建, 跳过抓取(手动重建用)
  const report = { run_at: null, updated: [], stale: [], stale_detail: {}, drift: [], calendar_days: 0, rewrite: {} }; // G2: stale_detail记失败原因(timeout/status/empty)
  const stages = []; // R9-A2 (2026-09-27): 阶段结果落盘, 看门狗读chain_done
  const stage = (s, ok, extra) => stages.push(Object.assign({ stage: s, ok: !!ok, at: new Date().toISOString() }, extra || {}));
  let store = {};
  if (fs.existsSync(REAL)) store = JSON.parse(fs.readFileSync(REAL, "utf8"));

  if (BUILD_ONLY) { console.log("  [update] --build-only: 跳过抓取, 用现存real.json重放下游"); stage("fetch", true, { build_only: true }); }
  else {
  // G3 (2026-09-28): 网络就绪预检(唤醒即撞墙已发生两次00:48/18:52)。轻量探活最多等约1分钟, 不通也继续(各序列自有重试与stale记录)
  let _netOk = false;
  for (let _t = 0; _t < 3 && !_netOk; _t++) {
    try { const _p = await fetchKline("sh510300", "qfq", new Date(Date.now() - 86400000).toISOString().slice(0, 10)); _netOk = _p.length > 0; } catch (e) {}
    if (!_netOk && _t < 2) await sleep(20000);
  }
  console.log("  [preflight] network " + (_netOk ? "ready" : "NOT-ready(继续, 各序列自理)"));
  for (const [code, fq] of SERIES) {
    const key = code + (fq ? "_qfq" : "_raw");
    const existing = store[key] || [];
    const lastDate = existing.length ? existing[existing.length - 1].d : "2013-01-01";
    const start = existing.length
      ? new Date(Date.parse(lastDate) - 7 * 86400000).toISOString().slice(0, 10)
      : "2013-01-01";
    try {
      const rows = await fetchKline(code, fq, start);
      if (!rows.length) { report.stale.push(key); report.stale_detail[key] = "empty-response"; console.log("  [stale] " + key); continue; }
      const cut = rows[0][0];
      const kept = existing.filter(r => r.d < cut);
      const merged = kept.concat(rows.map(r => ({ d: r[0], o: +r[1], c: +r[2], h: +r[3], l: +r[4], v: +r[5] })));
      const added = merged.length - kept.length; // ==抓取窗口长度, 非真新增(语义见true_new)
      const true_new = merged.filter(r => r.d > lastDate).length; // 真新增：超过昨日尾日的行数
      // R9-B2 rewrite观测: cut之后旧值 vs 新抓逐日比对(复权改写可观测)
      const oldM = new Map(existing.filter(r => r.d >= cut).map(r => [r.d, r]));
      let rwChg = 0, rwMax = 0;
      for (const r of rows) { const o = oldM.get(r[0]); if (!o) continue; const rel = Math.abs(r[2] / o.c - 1); if (rel > 1e-9) { rwChg++; if (rel > rwMax) rwMax = rel; } }
      report.rewrite[key] = { changed: rwChg, maxPct: +(rwMax * 100).toFixed(3) };
      store[key] = merged;
      report.updated.push({ key: key, added: added, true_new: true_new, last: merged[merged.length - 1].d });
      console.log("  [update] " + key + ": +" + added + " 行(真新增" + true_new + ") (至 " + merged[merged.length - 1].d + ")");
    } catch (e) {
      report.stale.push(key);
      report.stale_detail[key] = String(e.message).slice(0, 60);
      console.log("  [stale] " + key + ": " + String(e.message).slice(0, 60));
    }
    await sleep(2000);
  }
  } // end else: BUILD_ONLY跳过整段抓取(含预检)
  if (!BUILD_ONLY) stage("fetch", report.stale.length === 0, { updated: report.updated.length, stale: report.stale.length });
  // BK-VAL(2026-10-04): 备源(新浪)新鲜度自动校验 —— 备源尾 vs 主源尾(510300_qfq)，容差2个交易日；
  // 只读校验不自动抓取（备源800根上限/默认单标的，手动跑 node research/backup_fetch.js [symbol] 刷新）。
  try {
    const _bk = JSON.parse(fs.readFileSync(path.join(DIR, "backup_kline.json"), "utf8"));
    const _brows = _bk.rows || [];
    const _btail = _brows.length ? _brows[_brows.length - 1].day : null;
    const _mcal = (store.sh510300_qfq || []).map(r => r.d);
    const _mtail = _mcal.length ? _mcal[_mcal.length - 1] : null;
    const _gap = (_btail && _mtail) ? _mcal.filter(d => d > _btail && d <= _mtail).length : -1;
    const _ok = _gap >= 0 && _gap <= 2;
    if (_ok) console.log("  [backup] ok: 备源尾" + _btail + " vs 主源尾" + _mtail);
    else console.log("  [backup] STALE: 备源尾" + _btail + " vs 主源尾" + _mtail + " 差" + _gap + "个交易日 → 跑 node research/backup_fetch.js 刷新");
    stage("backup", _ok, { backup_tail: _btail, main_tail: _mtail, gap_trading_days: _gap });
  } catch (e) { console.log("  [backup] skip: " + String(e.message).slice(0, 80)); stage("backup", false, { err: String(e.message).slice(0, 80) }); }
  // G1 (2026-09-28): qfq/raw尾日对账(r13准则链上化; qfq滞后raw常见于节后因子重算)
  report.caliber_gap = [];
  for (const b of ["sh510300", "sh510500"]) {
    const q = (store[b + "_qfq"] || []), r = (store[b + "_raw"] || []);
    if (q.length && r.length) { const qt = q[q.length - 1].d, rt = r[r.length - 1].d; if (qt !== rt) report.caliber_gap.push({ base: b, qfq_tail: qt, raw_tail: rt }); }
  }
  if (report.caliber_gap.length) console.log("  [caliber] 口径尾差: " + JSON.stringify(report.caliber_gap));

  const BAND = { sh510300_qfq: 0.101, sz159915_qfq: 0.201, sh510500_qfq: 0.101, sh518880_qfq: 0.131, sh511010_qfq: 0.051,
    sh510300_raw: 0.101, sh000300_raw: 0.101, sh510500_raw: 0.101 }; // R9-B3 (2026-09-27): raw键纳入审计(此前结构性零审计)
  for (const key of Object.keys(store)) {
    const band = BAND[key]; if (!band) continue;
    const k = store[key];
    for (let i = 1; i < k.length; i++) {
      const chg = k[i].c / k[i - 1].c - 1;
      if (Math.abs(chg) > band) report.drift.push({ key: key, date: k[i].d, chg: +(chg * 100).toFixed(2), kind: "over-band" });
    }
  }
  // R9-B3三分类判据(2026-09-27): raw/qfq同日配对
  // raw>板宽→raw-dirty(序列本身脏); |raw|恰板宽且|qfq|>板宽→adj-collide(除权撞板); 板内但两口径差>0.5pp→adj-normal(普通除权日)
  for (const [qk, rk, bd] of [["sh510300_qfq", "sh510300_raw", 0.101], ["sh510500_qfq", "sh510500_raw", 0.101]]) {
    const Q = store[qk] || [], Rr = store[rk] || [];
    const rm = new Map(Rr.map(r => [r.d, r]));
    for (let i = 1; i < Q.length; i++) {
      const q0 = Q[i - 1], r1 = rm.get(Q[i].d), r0 = rm.get(q0.d);
      if (!r1 || !r0) continue;
      const qq = Math.abs(Q[i].c / q0.c - 1), rq = Math.abs(r1.c / r0.c - 1);
      if (rq > bd) report.drift.push({ key: qk + "|raw", date: Q[i].d, chg: +(rq * 100).toFixed(2), kind: "raw-dirty" });
      else if (Math.abs(rq - bd) <= 0.001 && qq > bd) report.drift.push({ key: qk + "|pair", date: Q[i].d, chg: +(qq * 100).toFixed(2), kind: "adj-collide" });
      else if (Math.abs(qq - rq) > 0.005) report.drift.push({ key: qk + "|pair", date: Q[i].d, chg: +((qq - rq) * 100).toFixed(2), kind: "adj-normal" });
    }
  }

  const cal = (store.sh510300_qfq || []).map(r => r.d);
  report.calendar_days = cal.length;
  fs.mkdirSync(path.join(ROOT, "cache"), { recursive: true });
  atomicWrite(CAL, JSON.stringify({ generated_at: new Date().toISOString(), source: "sh510300_qfq", days: cal }));
  report.run_at = new Date().toISOString();
  atomicWrite(REAL, JSON.stringify(store));
  // R9-B2 (2026-09-27): 每日快照(real-YYYY-MM-DD), 复权盲区变可见
  try { fs.mkdirSync(path.join(DIR, "snapshots"), { recursive: true }); const _d = new Date().toISOString().slice(0, 10); atomicWrite(path.join(DIR, "snapshots", "real-" + _d + ".json"), JSON.stringify(store)); console.log("  [snapshot] real-" + _d + ".json"); } catch (e) { console.log("  [snapshot] skip: " + String(e.message).slice(0, 80)); }
  atomicWrite(path.join(DIR, "update_report.json"), JSON.stringify(report, null, 2));
  console.log("  [done] 更新 " + report.updated.length + " 序列, stale " + report.stale.length + ", 漂移疑似 " + report.drift.length + ", 日历 " + cal.length + " 天");
  const hasNational = cal.some(d => d >= "2024-10-01" && d <= "2024-10-07");
  console.log("  [assert] 2024-10-01~07 不在日历: " + (!hasNational ? "PASS" : "FAIL"));
  try { require("./daily_report.js"); stage("daily", true); } catch (e) { console.log("  [daily] skip: " + String(e.message).slice(0, 80)); stage("daily", false, { err: String(e.message).slice(0, 80) }); }
  try {
    const cp = require("child_process");
    console.log("  [fills] " + cp.execSync("node research/trades_to_fills.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    console.log("  [replay] " + cp.execSync("node research/replay.js fills_backfill.jsonl isolated", { cwd: ROOT }).toString().trim().split("\n").pop());
    stage("fills", true);
  } catch (e) { console.log("  [fills] skip: " + String(e.message).slice(0, 80)); stage("fills", false, { err: String(e.message).slice(0, 80) }); }
  try {
    const cp2 = require("child_process");
    console.log("  [shadow] " + cp2.execSync("node research/shadow_wenlang.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    console.log("  [pools] " + cp2.execSync("node research/build_pools.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    stage("pools", true);
  } catch (e) { console.log("  [pools] skip: " + String(e.message).slice(0, 80)); stage("pools", false, { err: String(e.message).slice(0, 80) }); }
  try {
    const cp4 = require("child_process");
    console.log("  [paper] " + cp4.execSync("node research/paper_track.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    console.log("  [paper-J] " + cp4.execSync("node research/paper_track_J.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    // N2 (2026-09-27): Jbase对照盘步进(无对照盘则对照冻结；今日preview零新增，属no-op安全)
    console.log("  [paper-Jbase] " + cp4.execSync("node research/paper_track_J.js --cfg research/paper_cfg_Jbase.json", { cwd: ROOT }).toString().trim().split("\n").pop());
    stage("paper", true);
  } catch (e) { console.log("  [paper] skip: " + String(e.message).slice(0, 80)); stage("paper", false, { err: String(e.message).slice(0, 80) }); }
  // S1-INTENT(2026-10-06): 意图影子只打印不下单 —— 三纸面fills→影子单+对账, 落盘output/intent_shadow_<strat>.jsonl备查;
  // ARM恒DISARMED(只读IBKR_LIVE_ARMED, 不设; 即便ARM本阶段仍不传--live, 零发送); 对账不等即stage false。
  try {
    const cpI = require("child_process");
    const arm = process.env.IBKR_LIVE_ARMED === "1" ? "ARMED" : "DISARMED";
    const summ = [];
    for (const st of ["paper_J", "paper_Jbase", "paper_righttrack"]) {
      const out = cpI.execSync("node research/broker_adapter.js --strategy " + st + " --out output/intent_shadow_" + st + ".jsonl", { cwd: ROOT }).toString().trim();
      const m = out.match(/fills=(\d+) orders=(\d+) skipped=(\d+) reconcile=(\d+)\/(\d+)/);
      console.log("  [intent-" + st + "] " + (m ? m[0] : out.split("\n").pop()));
      summ.push({ strategy: st, fills: m ? +m[1] : null, orders: m ? +m[2] : null, skipped: m ? +m[3] : null, rec: m ? m[4] + "/" + m[5] : null });
    }
    const ok = summ.every(s => s.rec != null && s.rec.split("/")[0] === s.rec.split("/")[1]);
    stage("intent", ok, { arm, strategies: summ });
    if (arm !== "DISARMED") console.log("  [intent] WARN: ARM非DISARMED(" + arm + "), 本阶段仍只打印不下单");
  } catch (e) { console.log("  [intent] skip: " + String(e.message).slice(0, 80)); stage("intent", false, { err: String(e.message).slice(0, 80) }); }
  // S1.5-PRETRADE(2026-10-06): 预检网关影子版 —— 逐单verdict(整手/T+1/涨跌停/停牌/笼子/滑点影子档), 只打印不拦截。
  try {
    const cpP = require("child_process");
    const pl = cpP.execSync("node research/pretrade_gate.js", { cwd: ROOT }).toString().trim().split("\n");
    console.log("  [pretrade] " + pl.filter(l => l.indexOf("[pretrade]") === 0).join(" | "));
    const m = (pl.join("\n").match(/intents=(\d+) PASS=(\d+) BLOCK=(\d+).*slip15=(\d+)/) || []);
    stage("pretrade", m.length > 0, { intents: +(m[1] || 0), pass: +(m[2] || 0), blocked: +(m[3] || 0), slip15: +(m[4] || 0) });
  } catch (e) { console.log("  [pretrade] skip: " + String(e.message).slice(0, 80)); stage("pretrade", false, { err: String(e.message).slice(0, 80) }); }
  try {
    const cp3 = require("child_process");
    console.log("  [council] " + cp3.execSync("node research/council_vote.js && node research/council_score.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    stage("council", true);
  } catch (e) { console.log("  [council] skip: " + String(e.message).slice(0, 80)); stage("council", false, { err: String(e.message).slice(0, 80) }); }
  try {
    // S1 (2026-09-27): 试验数与DSR打印(log-only, 不写盘, 失败只skip)
    const cp7 = require("child_process");
    console.log("  [s1] " + cp7.execSync("node research/s1_trial_report.js", { cwd: ROOT }).toString().trim().split("\n").join(" | "));
    stage("s1", true);
  } catch (e) { console.log("  [s1] skip: " + String(e.message).slice(0, 80)); stage("s1", false, { err: String(e.message).slice(0, 80) }); }

  // ---- 构建链（屏幕数据包）----
  // 此前这四个脚本全仓无任何调用者，屏幕数据靠手工补跑（17:15 调度 vs 18:28 手工，差 73 分钟）。
  // 接进调度后：忘跑不再导致「屏幕停在上次手工构建、而 real.json/fills/议会已推进」的整块漂移。
  // 顺序不可乱：build_execution → build_perf → build_bundle_real（后者读前两者的 JSON 产物）。
  try {
    const cp5 = require("child_process");
    const run = cmd => cp5.execSync(cmd, { cwd: ROOT }).toString().trim().split("\n").pop();
    console.log("  [exec] " + run("node research/build_execution.js"));
    console.log("  [perf] " + run("node research/build_perf.js"));
    console.log("  [bundle] " + run("node research/build_bundle_real.js"));
    stage("builds", true);
  } catch (e) { console.log("  [build] skip: " + String(e.message).slice(0, 80)); stage("builds", false, { err: String(e.message).slice(0, 80) }); }
  try {
    const cp6 = require("child_process");
    console.log("  [yacangshi] " + cp6.execSync("node research/yacangshi_signal.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    stage("yacangshi", true);
  } catch (e) { console.log("  [yacangshi] skip: " + String(e.message).slice(0, 80)); stage("yacangshi", false, { err: String(e.message).slice(0, 80) }); }
  // R9-A2落盘 + N1锚钩子(2026-09-27): 阶段证据与内容锚, 写失败只记日志不断链
  try {
    atomicWrite(path.join(ROOT, "output", "stages.json"), JSON.stringify({ date: new Date().toISOString().slice(0, 10), run_at: report.run_at, build_only: !!BUILD_ONLY, stages: stages, chain_done: stages.length > 0 && stages.every(s => s.ok) && report.stale.length === 0 }, null, 2)); // G4(2026-09-28): chain_done=全段ok且无stale, 不再恒真
    console.log("  [stages] chain_done, " + stages.filter(s => s.ok).length + "/" + stages.length + " ok");
  } catch (e) { console.log("  [stages] skip: " + String(e.message).slice(0, 80)); }
  try {
    console.log("  [anchors] " + require("child_process").execSync("node research/write_anchors.js", { cwd: ROOT }).toString().trim().split("\n").pop());
  } catch (e) { console.log("  [anchors] skip: " + String(e.message).slice(0, 80)); }
})().catch(e => { console.error("[update] FATAL " + e.message); process.exit(1); });
