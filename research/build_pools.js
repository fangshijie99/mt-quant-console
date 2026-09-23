// M1-U5: 策略池 manifest 生成器 → research/pools.json
// 结构化定义 active/shadow 与状态机切换条件 (用户 Q1 方向: 结构状态机, 拒绝按行情切换)
const fs = require("fs"), path = require("path");
const pools = {
  _note: "策略池 manifest — 切换只依据结构条件, 禁止按行情切换 (DALBAR 机械化为设计红线)",
  generated_at: new Date().toISOString(),
  strategies: [
    {
      id: "yacangshi_v1",
      name: "压舱石 v1.0",
      status: "active",
      mode: "executing",
      frequency: "weekly-exec/daily-status",
      rules_file: "STRATEGY.md §9 压舱石条款",
      signal_script: "research/yacangshi_signal.js",
      gates: { entry: "close>MA200 && MA200_slope_up", exit: "close<MA200 || price<=entry-2xATR14" },
      position: { satellite_cap: 0.30, vol_target: 0.18, stop: "2xATR14" },
      freeze_until: "2027-09-22",
    },
    {
      id: "wenlang_v23_shadow",
      name: "稳浪 v2.3 影子",
      status: "shadow",
      mode: "recording",
      frequency: "daily",
      shadow_script: "research/shadow_wenlang.js",
      shadow_since: "2026-09-22",
      shadow_days_required: 120,
      shadow_trades_required: 30,
      shadow_stats: (function () {
        try { return JSON.parse(fs.readFileSync(path.join(__dirname, "shadow_wenlang.json"), "utf8")); }
        catch (e) { return null; }
      })(),
    },
    {
      id: "council_ai (M2)",
      name: "云端 AI 议会 (待蒸馏卡)",
      status: "pending_m2",
      mode: "not_started",
      prereq: "蒸馏卡 5-8 张 (名单待定 O-1) + schema 定稿",
    },
  ],
  promotion: {
    shadow_to_active: {
      conditions: [
        "过程分 A >= 0.90 连续 2 个季度",
        "影子回撤 <= 0.10 全程",
        "影子笔数 >= 30 笔（含至少一次组合回撤>=5%窗口覆盖）",
        "跌停口径超6R天数 == 0 且止损口径超6R天数 == 0",
        "无熔断触发记录",
      ],
      logic: "ALL",
    },
    active_to_shadow: {
      conditions: ["执行期回撤 > -0.12", "过程分 C > 0.10"],
      logic: "ANY",
      cooldown_days: 30,
    },
  },
  account_model: "isolated_1M_per_symbol (M2 统一)",
};
fs.writeFileSync(path.join(__dirname, "pools.json"), JSON.stringify(pools, null, 2));
console.log("[pools] strategies=" + pools.strategies.length + " active=" + pools.strategies.filter(s=>s.status==="active").length);
