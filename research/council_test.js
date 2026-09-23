// council_test.js — STEP8a用例（node research/council_test.js），非0退出=红
// T1 2024-10-08突破日趋势组long；T2 2022熊市趋势flat+价值long；T3 三弃权卡全flat；T4 记分牌形状+范围
const assert = require("assert");
const fs = require("fs"), path = require("path");
const mod = require("./council_vote.js");
function ok(name, cond) { assert(cond, "FAIL " + name); console.log("PASS " + name); }
const byId = id => mod.CARDS.find(c => c.id === id).vote;
const B = require("./bt.js"), X = B.PREP["510300"];
const at = d => X.d.indexOf(d);
// T1: 趋势组行为（slope 是真门槛，不是摆设）
// 2024-10-08：突破成立但MA200仍向下 → minervini flat（对，规则要求斜率），livermore long（纯关键点）
{
  const i = at("2024-10-08");
  ok("T1-date", i > 260);
  ok("T1-slope-gate", byId("minervini")(i).stance === "flat" && byId("livermore")(i).stance === "long");
}
// 2025-08-18：牛市确认 → 双long（已用实跑验证，非拍脑袋）
{
  const i = at("2025-08-18");
  ok("T1-bull", byId("minervini")(i).stance === "long" && byId("livermore")(i).stance === "long");
}
// T2: 2022-10-31（熊市深处）趋势flat、但斌long（深度价值）
{
  const i = at("2022-10-31");
  ok("T2-date", i > 260);
  ok("T2-trend-flat", byId("minervini")(i).stance === "flat" && byId("livermore")(i).stance === "flat");
  ok("T2-danbin-long", byId("danbin")(i).stance === "long");
}
// T3: 弃权三卡全历史flat
{
  let ab = 0, total = 0;
  for (let i = 260; i < X.n; i += 37) {
    total++;
    if (byId("bogle")(i).stance === "flat" && byId("steenbarger")(i).stance === "flat" && byId("dalio")(i).stance === "flat") ab++;
  }
  ok("T3-abstain", ab === total && total > 80);
}
// T4: 记分牌形状与范围（跑全量回放，小样本文件不入库）
{
  const os = require("os");
  const tmpd = path.join(os.tmpdir(), "opencode");
  fs.mkdirSync(tmpd, { recursive: true });
  const out = path.join(tmpd, "council_check.json");
  const sc = require("./council_score.js");
  const votes = path.join(__dirname, "votes.jsonl");
  if (!fs.existsSync(votes)) { console.log("SKIP T4-score (先跑 node research/council_vote.js)"); }
  else {
    const o = sc.buildScore(votes, out);
    for (const [g, a] of Object.entries(o)) ok("T4-range-" + g, a.n > 0 && a.hit_rate >= 0 && a.hit_rate <= 1 && a.avg_conf > 0.5 && a.avg_conf < 0.8);
    ok("T4-no-abstain", !("bogle" in o) && !("steenbarger" in o) && !("dalio" in o));
  }
}
// T5: bundle enrichment honesty — views只进个体四键，无weight/p_up/consensus（合力函数未定，不编）
{
  const dv = mod.dayViews(90);
  const all = [...dv.values()].flat();
  const badKeys = all.filter(v => Object.keys(v).sort().join(",") !== "conf,guru_id,rule,stance");
  const badStance = all.filter(v => !["long", "short", "flat"].includes(v.stance));
  const blob = JSON.stringify(all);
  ok("T5-shape", dv.size === 90 && all.length === 90 * 14 && badKeys.length === 0 && badStance.length === 0);
  ok("T5-no-fabrication", !blob.includes("weight") && !blob.includes("consensus") && !blob.includes("position_w"));
}
// T6: 影子共识形状 — ≥2有效票才有共识（0622全long=+1.0），单票/全flat无共识，无position_w键
{
  const dv = mod.dayViews(4000);
  const g = mod.dayConsensus(dv.get("2026-06-22"));
  ok("T6-unanimous", g.consensus === 1 && g.minority == null);
  const f = mod.dayConsensus(dv.get("2026-09-22"));
  ok("T6-flat-none", f.consensus == null && f.minority == null);
  let nc = 0;
  for (const vs of dv.values()) if (mod.dayConsensus(vs).consensus != null) nc++;
  ok("T6-count", nc > 100 && nc < dv.size);
}
console.log("ALL-PASS");
