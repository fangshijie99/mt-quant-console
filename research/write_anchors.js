// write_anchors.js — N1 (2026-09-27): 内容锚落盘(output/anchors.json)
// 锚=文件×行数×md5前12×mtime。看门狗/人工比对：行数或md5变=内容变。
// 用法: node research/write_anchors.js (被update尾调用；也可单独跑)
const fs = require("fs"), path = require("path"), crypto = require("crypto");
const ROOT = path.join(__dirname, "..");
const FILES = ["output/paper_ledger.jsonl", "output/daily_history.jsonl", "output/alerts.jsonl",
  "research/execution.json", "research/fills_backfill.jsonl"];
function md5(p) { return crypto.createHash("md5").update(fs.readFileSync(p)).digest("hex").slice(0, 12); }
function lines(p) { const s = fs.readFileSync(p, "utf8").split("\n"); return s.length - (s[s.length - 1] === "" ? 1 : 0); }
const out = { generated_at: new Date().toISOString(), anchors: {} };
for (const f of FILES) {
  const p = path.join(ROOT, f);
  out.anchors[f] = { md5: md5(p), lines: lines(p), mtime: fs.statSync(p).mtime.toISOString(), bytes: fs.statSync(p).size };
}
fs.writeFileSync(path.join(ROOT, "output", "anchors.json"), JSON.stringify(out, null, 2));
console.log("[anchors] " + Object.keys(out.anchors).length + " files anchored");
if (require.main === module) console.log(JSON.stringify(out.anchors, null, 1).slice(0, 600));
