// M1-W2.4+W2.1+W2.3 合并交付: 交易日历反推 + 增量 fetch + qfq 漂移检测
// 用法: node research/update.js
// 产出: real.json(增量) + cache/trading_calendar.json + research/update_report.json
const https = require("https"), fs = require("fs"), path = require("path");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const REAL = path.join(DIR, "real.json"), CAL = path.join(ROOT, "cache", "trading_calendar.json");
const SERIES = [["sh510300","qfq"],["sz159915","qfq"],["sh510500","qfq"],["sh518880","qfq"],["sh511010","qfq"],["sh510300",""],["sh000300",""]];

function get(url) {
  return new Promise((res, rej) => {
    https.get(url, { headers: { Referer: "https://gu.qq.com/" } }, r => {
      let b = ""; r.on("data", d => b += d); r.on("end", () => res(b));
    }).on("error", rej);
  });
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  const report = { run_at: null, updated: [], stale: [], drift: [], calendar_days: 0 };
  let store = {};
  if (fs.existsSync(REAL)) store = JSON.parse(fs.readFileSync(REAL, "utf8"));

  for (const [code, fq] of SERIES) {
    const key = code + (fq ? "_qfq" : "_raw");
    const existing = store[key] || [];
    const lastDate = existing.length ? existing[existing.length - 1].d : "2013-01-01";
    const start = existing.length
      ? new Date(Date.parse(lastDate) - 7 * 86400000).toISOString().slice(0, 10)
      : "2013-01-01";
    try {
      const rows = await fetchKline(code, fq, start);
      if (!rows.length) { report.stale.push(key); console.log("  [stale] " + key); continue; }
      const cut = rows[0][0];
      const kept = existing.filter(r => r.d < cut);
      const merged = kept.concat(rows.map(r => ({ d: r[0], o: +r[1], c: +r[2], h: +r[3], l: +r[4], v: +r[5] })));
      const added = merged.length - kept.length;
      store[key] = merged;
      report.updated.push({ key: key, added: added, last: merged[merged.length - 1].d });
      console.log("  [update] " + key + ": +" + added + " 行 (至 " + merged[merged.length - 1].d + ")");
    } catch (e) {
      report.stale.push(key);
      console.log("  [stale] " + key + ": " + String(e.message).slice(0, 60));
    }
    await sleep(2000);
  }

  const BAND = { sh510300_qfq: 0.101, sz159915_qfq: 0.201, sh510500_qfq: 0.101, sh518880_qfq: 0.131, sh511010_qfq: 0.051 };
  for (const key of Object.keys(store)) {
    const band = BAND[key]; if (!band) continue;
    const k = store[key];
    for (let i = 1; i < k.length; i++) {
      const chg = k[i].c / k[i - 1].c - 1;
      if (Math.abs(chg) > band) report.drift.push({ key: key, date: k[i].d, chg: +(chg * 100).toFixed(2) });
    }
  }

  const cal = (store.sh510300_qfq || []).map(r => r.d);
  report.calendar_days = cal.length;
  fs.mkdirSync(path.join(ROOT, "cache"), { recursive: true });
  fs.writeFileSync(CAL, JSON.stringify({ generated_at: new Date().toISOString(), source: "sh510300_qfq", days: cal }));
  report.run_at = new Date().toISOString();
  fs.writeFileSync(REAL, JSON.stringify(store));
  fs.writeFileSync(path.join(DIR, "update_report.json"), JSON.stringify(report, null, 2));
  console.log("  [done] 更新 " + report.updated.length + " 序列, stale " + report.stale.length + ", 漂移疑似 " + report.drift.length + ", 日历 " + cal.length + " 天");
  const hasNational = cal.some(d => d >= "2024-10-01" && d <= "2024-10-07");
  console.log("  [assert] 2024-10-01~07 不在日历: " + (!hasNational ? "PASS" : "FAIL"));
  try { require("./daily_report.js"); } catch (e) { console.log("  [daily] skip: " + String(e.message).slice(0, 80)); }
  try {
    const cp = require("child_process");
    console.log("  [fills] " + cp.execSync("node research/trades_to_fills.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    console.log("  [replay] " + cp.execSync("node research/replay.js fills_backfill.jsonl isolated", { cwd: ROOT }).toString().trim().split("\n").pop());
  } catch (e) { console.log("  [fills] skip: " + String(e.message).slice(0, 80)); }
  try {
    const cp2 = require("child_process");
    console.log("  [shadow] " + cp2.execSync("node research/shadow_wenlang.js", { cwd: ROOT }).toString().trim().split("\n").pop());
    console.log("  [pools] " + cp2.execSync("node research/build_pools.js", { cwd: ROOT }).toString().trim().split("\n").pop());
  } catch (e) { console.log("  [pools] skip: " + String(e.message).slice(0, 80)); }
  try {
    const cp4 = require("child_process");
    console.log("  [paper] " + cp4.execSync("node research/paper_track.js", { cwd: ROOT }).toString().trim().split("\n").pop());
  } catch (e) { console.log("  [paper] skip: " + String(e.message).slice(0, 80)); }
  try {
    const cp3 = require("child_process");
    console.log("  [council] " + cp3.execSync("node research/council_vote.js && node research/council_score.js", { cwd: ROOT }).toString().trim().split("\n").pop());
  } catch (e) { console.log("  [council] skip: " + String(e.message).slice(0, 80)); }
})().catch(e => { console.error("[update] FATAL " + e.message); process.exit(1); });
