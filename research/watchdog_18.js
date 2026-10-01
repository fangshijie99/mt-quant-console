// watchdog_18.js — 18:00 查岗: 今日调度跑没跑, 没跑则拉起(上限2次), 落盘TEMP + lane由人验
// 判定只认产物证据(daily_report.json generated_at 日期), 不认退出码(update.js fail-soft恒exit 0, 见STRATEGY审计)
// 动作: schtasks /run 重触发原任务(精确复用生产命令, 不自建管线); 上限2次防雪崩; 机器关机/任务禁用覆盖不了
// 用法: node research/watchdog_18.js [--dry-run] [--date YYYY-MM-DD]
//   --dry-run: 只判不定, 不触发不写state(今日未跑时应输出 WOULD-TRIGGER, 昨日日期应输出 OK)
const fs = require("fs"), path = require("path"), cp = require("child_process");
const DIR = __dirname, ROOT = path.join(DIR, "..");
const TMP = "C:\\Users\\outlo\\AppData\\Local\\Temp\\opencode";
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  if (process.argv[i] === "--dry-run") args.dry = true;
  else if (process.argv[i] === "--date") args.date = process.argv[++i];
}
const today = args.date || new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10); // 看门狗三修复(2026-09-27): 用北京时间(调度17:15是北京时间)，UTC切片在深夜恒判缺失
const statePath = path.join(TMP, "watchdog_state.json");
let state = {};
try { state = JSON.parse(fs.readFileSync(statePath, "utf8")); } catch (e) { state = {}; }
if (state.date !== today) state = { date: today, retries: 0 };
function ranToday() {
  try {
    const r = JSON.parse(fs.readFileSync(path.join(DIR, "daily_report.json"), "utf8"));
    const g = (r.generated_at || "").slice(0, 10);
    return { ok: g === today, generated_at: r.generated_at || null, report_date: r.date || null };
  } catch (e) { return { ok: false, err: String(e.message).slice(0, 60) }; }
}
const out = { date: today, at: new Date().toISOString(), dry: !!args.dry };
const ev = ranToday();
out.evidence = ev;
// 看门狗heartbeat (2026-09-27): guard显式跳过 → SKIPPED(预期空闲), 不触发不计重试
let skippedToday = false;
try { const rr = JSON.parse(fs.readFileSync(path.join(DIR, "update_report.json"), "utf8")); skippedToday = !!(rr.skipped && (rr.date === today || (rr.run_at || "").slice(0, 10) === today)); } catch (e) {}
if (ev.ok) {
  out.action = "none";
  out.result = "OK-ran";
} else if (skippedToday) {
  out.action = "none";
  out.result = "SKIPPED-guard-intraday";
} else if (state.retries >= 2) {
  out.action = "none";
  out.result = "GIVEUP-retries-exhausted-needs-human";
} else if (args.dry) {
  out.action = "would-trigger";
  out.result = "DRYRUN-no-action";
} else {
  try {
    // 竞态修复(2026-09-30): 触发前先查每日链是否Running(09-27/29两次同秒撞车REFUSED)。
    // 在跑→等落盘再判(至多6分钟)；等到证据即OK，避免与正在跑的链互斥。
    const dailyRunning = () => {
      try {
        const s = cp.execSync(`powershell -NoProfile -Command "(Get-ScheduledTask -TaskName 'MTQ-Daily-Update').State"`, { encoding: "utf8", timeout: 30000 }).trim();
        return /Running/i.test(s);
      } catch (e) { return false; }
    };
    for (let w = 0; w < 6; w++) {
      if (!dailyRunning()) break;
      if (w === 0) console.log("[watchdog] daily Running中，等待落盘再判");
      cp.execSync("powershell -NoProfile -Command Start-Sleep -Seconds 60", { timeout: 70000 });
      if (ranToday().ok) break;
    }
    if (ranToday().ok) { out.action = "none-waited"; out.result = "OK-ran"; }
    else {
    if (!args.dry) { const _jit = 5 + Math.floor(Math.random() * 85); cp.execSync("powershell -NoProfile -Command Start-Sleep -Seconds " + _jit, { timeout: 120000 }); } // 看门狗jitter(2026-09-27): 触发前随机0-90s避让，防与每日链同秒互斥；dry-run跳过
    cp.execSync('schtasks /run /tn "MTQ-Daily-Update"', { timeout: 30000 });
    out.action = "triggered";
    state.retries++;
    fs.writeFileSync(statePath, JSON.stringify(state));
    // 轮询至多10分钟等 generated_at 更新
    let ok = false;
    for (let k = 0; k < 10; k++) {
      cp.execSync("powershell -NoProfile -Command Start-Sleep -Seconds 60", { timeout: 70000 });
      if (ranToday().ok) { ok = true; break; }
    }
    out.result = ok ? "RECOVERED" : "STILL-MISSING";
    } // end else: 证据仍缺才走到触发
  } catch (e) {
    out.action = "trigger-failed";
    out.result = "ERROR-" + String(e.message).slice(0, 80);
  }
}
fs.writeFileSync(path.join(TMP, "watchdog.json"), JSON.stringify(out, null, 2));
console.log("[watchdog] " + today + " evidence-ok=" + ev.ok + " action=" + out.action + " result=" + out.result + (args.dry ? " (dry)" : ""));
process.exit(out.result === "OK-ran" || out.result === "RECOVERED" || out.result === "DRYRUN-no-action" || out.result === "SKIPPED-guard-intraday" ? 0 : 1);
