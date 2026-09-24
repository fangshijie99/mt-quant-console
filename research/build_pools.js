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
      rules_file: "research/yacangshi_signal.js + pools.json yacangshi_v1 entry (code-as-policy, S5-locked; dual_pool_ruling=放)",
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
    evaluation_basis: "仅统计shadow_since(2026-09-22)之后的前瞻数据，回填（2014-02-10起62事件）不计入任何门",
    spec_role: "晋升门（严格，逻辑ALL）；转正后运营健康线见exec_policy gap6<=15%",
    shadow_to_active: {
      conditions: [
        "影子回撤 <= 0.10 全程",
        "影子往返笔数 >= 30 笔（按平仓计，约60 fill事件）（含至少一次组合回撤>=5%窗口覆盖）",
        "跌停口径超6R天数 == 0 且止损口径超6R天数 == 0",
        "无熔断触发记录",
      ],
      logic: "ALL",
    },
    active_to_shadow: {
      // C1 修复（2026-09-23）：原为 "执行期回撤 > -0.12" —— 方向反了：回撤是负数，该式在 −5% 就成立、
      // 在 −30% 反而不成立（越亏越不降级）；且与晋升门 "影子回撤 <= 0.10"（正幅值约定）符号相反。
      // 现统一为【正幅值】约定，与晋升门同号。
      conditions: ["执行期回撤 >= 0.12（回撤取正幅值 · 与晋升门 '<= 0.10' 同号约定）", "过程分 C > 0.10"],
      logic: "ANY",
      cooldown_days: 30,
    },
  },
  dual_pool_ruling: "放：承认双策略池（压舱石executing＋右轨研究），2026-09-23；收（提右轨为active）待walk-forward验证后重议；收门槛：前瞻纸面≥6个月且E>0且跟踪偏离≤3%且无熔断且流程符合率100%（边缘主张仍以后验为准；paper tracker已建（research/paper_track.js，510300关；J组合版待续））",
  account_model: "isolated_1M_per_symbol (M2 统一)",
};
fs.writeFileSync(path.join(__dirname, "pools.json"), JSON.stringify(pools, null, 2));
console.log("[pools] strategies=" + pools.strategies.length + " active=" + pools.strategies.filter(s=>s.status==="active").length);
