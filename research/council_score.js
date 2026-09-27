// council_score.js — 记分牌：votes × 20日后收益 → research/scoreboard.json {guru: {n, hit_rate, avg_conf}}
// 诚实边界：只评有过非flat投票的卡（教练/弃权卡无记录，不是0分）；flat不计n；首跑数字即终稿，不挑卡。
// C9(2026-09-27): 禁用表态率/共识天数当KPI(当前分布下奖励摆设)；共识分母=表态卡数(dayConsensus用nz)。
// 诚实边界：只评有过非flat投票的卡（教练/弃权卡无记录，不是0分）；flat不计n；首跑数字即终稿，不挑卡。
const fs = require("fs"), path = require("path");
const B = require("./bt.js");
const X = B.PREP["510300"];
function buildScore(votesPath, outPath) {
  const rows = fs.readFileSync(votesPath || path.join(__dirname, "votes.jsonl"), "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l));
  const px = new Map(X.d.map((d, i) => [d, i]));
  const acc = {};
  for (const r of rows) {
    if (r.stance === "flat") continue;
    const i = px.get(r.date);
    if (i == null || i + 20 >= X.n) continue;
    const fwd = X.c[i + 20] / X.c[i] - 1;
    const hit = (r.stance === "long" && fwd > 0) || (r.stance === "short" && fwd < 0) ? 1 : 0;
    const a = acc[r.guru] || (acc[r.guru] = { n: 0, hit: 0, conf: 0 });
    a.n++; a.hit += hit; a.conf += r.conf;
  }
  const out = {};
  for (const [g, a] of Object.entries(acc)) out[g] = { n: a.n, hit_rate: +(a.hit / a.n).toFixed(3), avg_conf: +(a.conf / a.n).toFixed(3) };
  fs.writeFileSync(outPath || path.join(__dirname, "scoreboard.json"), JSON.stringify(out, null, 2));
  console.log("[score] gurus=" + Object.keys(out).length + " " + Object.entries(out).map(([g, a]) => g + ":" + a.n + "/" + a.hit_rate).join(" "));
  return out;
}
if (require.main === module) buildScore();
module.exports = { buildScore };
