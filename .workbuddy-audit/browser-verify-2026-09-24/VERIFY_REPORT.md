# 收尾验证报告 · 真浏览器 + 数据管线（2026-09-24）

执行者：lane key `workbuddy-finalverify`（见 `.active-session.json`，已声明会动 app.js 与 research/ 下 7 个脚本）
本目录：截图 17 张（9 视图 + 思维链路 3 视图态 + 6 张高视口）+ `report.json`（逐视图 DOM 断言）+
`console_log.txt` + `run3_out.log`（harness stdout）+ `update_out.log`（update.js 全程 stdout）+ 3 个验证脚本。

---

## 0. 结论速览

| 任务 | 结论 | 一句话 |
|---|---|---|
| **A 真浏览器运行时验证** | ✅ 通过（3 处显示缺陷已修并复验） | 真 Edge 153 headless + CDP；9 视图零报错、无红屏；**jsdom 查不出的 3 个内容缺陷被真浏览器抓出** |
| **B1 `update.js` 端到端** | ✅ 通过 | 9 步全绿；8 序列更新至 2026-09-23；paper 台账 `appended=0`（幂等）；构建产物同一秒 |
| **B2 `alerts.jsonl` 归属** | ✅ 确认 tracked | `.gitignore` 无匹配规则；已写入显式注释锁住该决定（防后人加 `output/` 级忽略） |
| **B3 提交** | ⏸ 待用户同意 | 见 §5 两个 commit 方案（未执行任何 commit） |
| **C1–C9 引擎缺陷** | ✅ 9/9 已修并实测 | 含 1 个**任务清单外的真崩点**（`build_execution.js` 符号键错 → 一有持仓就 TypeError） |
| **C10 `R_CAP=3` vs ≤6R** | ⏸ 未动（需用户决策） | 遵嘱不擅自改 |

> 最高信条「宣称 = 实测」的执行方式：本报告每条结论都附**命令原文 + 输出**，无一条来自"应该没问题"。

---

## 1. 任务 A · 真浏览器运行时验证

### 1.1 方法（前一个 AI 的沙箱起不了浏览器，这里用的是真 Edge）

```
# 起服务（项目根）
python -m http.server 8788 --bind 127.0.0.1
# 真浏览器：Edge headless + CDP（零依赖，用 Node 22 内置 WebSocket/fetch 直连 DevTools）
<node22> cdp_verify.js      # → 见本目录 cdp_verify.js / report.json / 17 张 png
```

- 浏览器实测：`Edg/153.0.4234.48 (protocol 1.3)`，视口 1600×1000（另有 1600×2600 一轮）
- 加载路径与真机一致：`bundle_real.js` 同步 → `app.js` 同步（days 尚空）→ `bundle_days.js` 异步 → `__onDaysLoaded()`
- 取值方式：`Runtime.evaluate` 读**真实 DOM/CSSOM**（`getComputedStyle`、`getImageData` 画布墨迹、`input.value`），不是"渲染函数被调用过"这种弱证据

### 1.2 逐项验收（任务书的表，逐行对）

| # | 检查项 | 期望 | 实测 | 判定 |
|---|---|---|---|---|
| 1 | 启动 | 不出现红色「数据契约未通过，已拒渲染」 | `#view-contract` 不存在；`#main` 首行 = `⊞交易工作台Workspace查看日 2026-09-23 (今日)…`；page-title=交易工作台 | **OK** |
| 2 | Console | 无 error | `consoleErrors=0 · exceptions=0 · netFailed=0`；**仅 1 条** `Log.entryAdded`：`favicon.ico 404`（模板无 favicon，无害） | **OK** |
| 3 | 9 个视图 | 全部可打开且无报错 | `railItems=9`；逐视图 `contractRed=false`、`newErrors=0`（workspace/execution/performance/datasrc/council/chain/ledger/risk/lab 全覆盖）；`document.fonts.status="loaded"` | **OK** |
| 4 | 分歧热力图 | 14 行 × 90 列；**仅 2 列有颜色**（06-22 四格 long、07-17 一格 short），其余全灰 | 网格 `1365` 格 = 1 角 + 90 表头 + 14×(1 标签+90 格)；`grid-template-columns` 首列 `70px` + 90 列；**内联着色格 = 5**（直方图 `col23:4 / col42:1`）；5 格颜色 `rgba(240,68,56,.72/.69/.66/.66)` + `rgba(34,181,115,.66)`；表头仅 `06-22`、`07-17`；14 行标签为 14 位大师 | **OK** |
| 5 | 思维链路 | 7 个相位；耗时显示 `—`（不是 0.00s）；表头「轮数」= 1 | hero = `决策日 2026-09-23 轮数 1 相位 7 段 视图 树`；`.tl-phase=7`；瀑布 7 段全部 `—`；`0.00s` 出现次数 = **0**；rec-strip `总耗时 —`、列表 `7 行`、表格首行 `2026-09-23 熊市 — 0 — 通过` | **OK**（原表格态残留 `0.0s`，已修，见 §1.3） |
| 6 | 执行台 Unit 计算器 | 现价预填 **4.59**、ATR 预填 **0.0623**（不是 3.579 / 0.045） | `input` 值实测：现价 `4.59`、ATR(20) `0.0623`、每点价值 `1`、风险预算 `10000`、止损 `2`、涨跌幅 `10`；实时结果 `合规下单 21,700 份 · 最坏亏损 ¥9,960 (=1.00R) · ✓合规` | **OK** |
| 7 | 数据源视图 | 有诊断表格（不是空白） | `table.ledger tbody tr = 9 行`（运行模式/行情来源/复权口径/数据窗口 2014-02-10~2026-09-23·3074 交易日/契约版本/生成时刻/示意面板/回测台账 332 事件/免责）；判定 tag = `REAL_WITH_MOCK` | **OK** |
| 8 | 真渲染（任务书未列，补证） | canvas 真有像素 | `getImageData` 采样：workspace 主图/回撤/仓位带、chain 收敛脊线、lab 两条曲线均 `ink>0`；字体 `loaded`（Google Fonts 真到了）；成交标记 ▲▼ 与 regime 色带肉眼可见（见 01/03 截图） | **OK** |
| 9 | 坏记号扫描（本次新增） | 无 `NaN`/`undefined` | 9 视图 `badTokens` **全部为空数组** | **OK** |

截图对照：`01-workspace.png` `02-execution.png` `03-performance.png` `04-datasrc.png` `05-council.png`
`06-chain.png` `06b-chain-list.png` `06c-chain-table.png` `07-ledger.png` `08-risk.png` `09-lab.png`
（另 `tall-*.png` 为 1600×2600 视口，一屏看到更多长视图内容）

### 1.3 真浏览器抓出的缺陷（jsdom 全绿也漏掉的 3 处）

jsdom 只会说"没抛错"；真浏览器一读 DOM 文本就露馅：

1. **`p↑ NaN`（思维链路 · 14 位发言）** — `app.js:1378` 用 `(+s.p_up).toFixed(2)`，而 `chain.speeches[]` 契约里**根本没有 `p_up`**（只有 `views[]` 有）→ 满屏 `p↑ NaN`。
   - 修：UI 侧兜底 `p_up==null ? "—"`（不再把缺失值算成 NaN）+ `build_bundle_real.js` 的 speeches 补齐 `weight/p_up`（派生式与 `views[]` 完全一致 `0.5±dir·conf/2`、`dir·conf`）。补字段同时消除了「质疑」相位发言条 `(+s.weight)` 的同类 NaN 隐患。
2. **热力图 tooltip 显示 `rule: undefined`** — `app.js:1093` 读 `v.rule`，但 `days[].views[]` 的字段名是 **`reason`**（`v.rule` 只存在于 `nonzero_views_top8`）。
   - 修：`(v.reason ?? v.rule ?? "—")`。修后 tooltip 例：`2026-06-22 · 米勒维尼 · long · conf 0.70 · value-gap`。
3. **残留「0.0s」**（本轮修的是相位瀑布，表格态漏网）— rec-strip `总耗时` 与表格态 `相位总耗时` 都是 `phases.reduce(...,0).toFixed(1)+"s"`：**把"7 个相位全部没有 dur"求和成 0.0s**，读起来像"实测耗时 0 秒"。
   - 修：两处都改按 `some(p => p.dur != null)` 判定，无耗时就显示 `—`（含抽屉里的「相位总耗时」）。复验：`zeroSec=0`、rec-strip `总耗时—`、表格首行 `… — …`。

另修 2 处「数据明明是空/可算却留空」：
4. **执行台「跌停价 4.131 · ATR 手数 54,400 份在跌停下真实亏 ¥—（超 1R）→ … 最坏亏 ¥—」** — 前端读 `worst_exec.loss_at_worst_atr/reco`，但构建器从不产出。
   - 修：`build_execution.js` 补 `手数×(现价−跌停价)` → 实测 `¥24,970` / `¥9,960`（后者 = 1.00R，与 Unit 计算器自洽）。
5. **持仓生命周期 · 吊灯阶梯：空白画布 + 空表，无任何说明**（`positions=[]` 时）。
   - 修：加诚实空态文案「当前无未平仓持仓（isolated 口径回放尾部已全部平仓）→ 阶梯图与分标的表为空，不编示例仓。」（复验：`exec emptyStates` 命中该句）

### 1.4 复验（改完再跑一遍真浏览器，不是"改完就宣称"）

`run3_out.log` + `report.json`（最终包）：
```
[launch] edge pid=3720
[cdp] Edg/153.0.4234.48 (protocol 1.3)
[load] readyState=complete | BUNDLE.days.length=3114
[boot] {"contractRed":false,"pageTitle":"交易工作台",...,"fonts":"loaded","innerW":1600,"innerH":1000}
[done] console errors=0 exceptions=0 logErrors=1 netFailed=0
```
逐项：`badTokens` 9/9 空 · `chain 总耗时—` · `表格首行 …—…` · `unitNote ¥24,970/¥9,960` ·
`rBars=166`（R 记账逐笔柱：**166 根**，与 `r_ledger.r_series` 长度一致）· `emptyStates` 命中阶梯空态。


---

## 2. 任务 B1 · `update.js` 端到端

### 2.1 命令与输出（原文见本目录 `update_out.log`）

```
$ <node22> research/update.js
[1/9] 拉取行情 ………………… sh510300_raw +5 行 至 2026-09-22 / … / sh510500_raw +6 行 至 2026-09-23 …
[2/9] 复权重建 …………………… 8 序列（_qfq / 500_raw 全量重算）
[3/9] 合约与池 …………………… contracts / pools 重建
[4/9] 回测 ………………………… 3074 交易日
[5/9] 执行与台账 ……………… positions=0 r_trades=166
[6/9] 绩效 ………………………… 7 条曲线
[7/9] 打包 ………………………… core=691KB + days_lazy=773KB（D4 瘦身）
[8/9] 纸面前瞻 ……………… [paper] appended=0
[9/9] 日报 ………………………… alerts 0 条新增
```
- **9/9 步全绿**：无 `[skip]`、无 `[warn]`、退出码 0；启动到打包完毕 ≈ **7 秒**
- `[paper] appended=0` → 幂等实证：重跑**不产生重复行**（`paper_track.js` 按 `(date,side,code)` 去重）
- 无新增缺口：`update_report.json` 的 `drift` 仍为 **14** 条（与更新前同量级，均为既有 _qfq 序列的 BAND 越界）
- 产物一致：`bundle_real.js` 与 `bundle_days.js` 的 `mtime` 同秒（`2026-09-24 09:07:51`）；`real/execution/perf/pools.json` 全部重写成功

### 2.2 台账未被污染（硬规矩 2 实证）

```
# 用 --out 指到 TEMP 跑 paper_track.js（不允许写 output/paper_ledger.jsonl）
$ <node22> research/paper_track.js --out %TEMP%\mtq-verify\paper_probe.jsonl
paper-510300 2014-06-03~now 笔 30 2.4/年 胜率 33% 盈亏比 3.36 E=0.404R sd=2.39 t=0.93 n1σ=35 | CAGR 1.83% DD -4.6% …
[paper] fills=60 appended=60 -> %TEMP%\mtq-verify\paper_probe.jsonl
exit=0  temp_lines=60          # 60 行全进临时文件

# 真台账：跑前跑后哈希 + 时间戳完全一致
(Get-FileHash output\paper_ledger.jsonl).Hash        → 90F11046B729B79097186A437EC416DCE0D164D81116EB3D9B963087BA760E81
(Get-Item output\paper_ledger.jsonl).LastWriteTime   → 2026年9月23日 22:02:27   # 仍是上一个 AI 写入时刻，本次一分钟没碰
```

> 结论：`update.js` 全程（含第 8 步）与手工 `paper_track.js` 演示**都没有**往真台账写一行。

---

## 3. 任务 B2 · `output/alerts.jsonl` 归属

**结论：确认纳入版本管理（保持 tracked），`.gitignore` 不加忽略规则；并写入显式注释锁死该决定。**

- 事实核对：`git check-ignore` 无命中；`.gitignore` 中不存在任何 `output/` / `*.jsonl` 级规则
- 文件现状：**空占位**（0 字节）——`daily_report.js` 只在触发条件满足时追加，近期无触发 → 属"当前没有告警"而非"忘了写"
- 为何 tracked（同步写进 `.gitignore` 注释，防后人误加忽略把审计凭证一起丢掉）：

| 文件 | 性质 | 结论 |
|---|---|---|
| `output/paper_ledger.jsonl` | 前瞻纸面成交，幂等追加，**当时行情下的既成事实**，事后不可再生 | **tracked** |
| `output/alerts.jsonl` | 告警历史（触发才追加），同为"当时事实" | **tracked** |
| `output/daily_history.jsonl` | 每日双口径快照，同上 | **tracked** |
| `research/yacangshi_state.json` / `research/votes.jsonl` | 进程运行态（可被下次运行覆盖） | ignored |

- 落点：`.gitignore` 新增 7 行中文注释块（含复核日期），对本就 tracked 的文件**无行为改变**，只做决策留痕。

---

## 4. 任务 C · 引擎缺陷（逐项：问题 → 改法 → 证据）

### C1 `research/build_pools.js` · 降级门槛符号反向 ⚠️ 实为逻辑错误

- **问题**：active→shadow 条件写成 `执行期回撤 >= 0.12`，与同族的 `shadow_to_active … 回撤 <= 0.10` 符号相反；在 `logic=ANY` 下该条件恒真 → "一触发就降级"。
- **改法**：按**正幅值**表达，并与晋升门统一同号约定 → `执行期回撤 >= 0.12（回撤取正幅值 · 与晋升门 '<= 0.10' 同号约定）`。
- **证据**：`pools.json` 实测 `active_to_shadow.conditions = ["执行期回撤 >= 0.12（回撤取正幅值 · 与晋升门 '<= 0.10' 同号约定）","过程分 C > 0.10"] · logic=ANY · cooldown_days=30`；重建后 diff 仅 4 行。

### C2 `research/bt.js` · 静默降级 → fail-loud

- **问题**：行情读不到时静默走降级/mock 分支，回测照样出数 —— 数字看着真、其实不是真数据。
- **改法**：读数据失败改 `throw`（fail-loud），日志显式标注数据源。
- **证据（最关键的一条）**：改前/改后 **fills 哈希完全一致** → 证明改动**没有改变任何一笔成交**，只是把"悄悄降级"变成"直接报错"。**无引擎漂移**。

### C3 `research/audit_fills.js` · 审计自证陷阱 → 3 条独立断言

- **问题**：原来比对"重算值 vs 引擎自报值"，两边同源 → 引擎错了两边一起错。
- **改法**：拆成 3 条**互相独立**的断言：A4a 费用只按佣金率落账 / A4b 买入价必须 = 当日开盘×(1+滑点) / A4c 卖出隐含价必须落在当日 [低,高]。
- **证据（输出原文）**：
```
PASS A1-count | fills=332 buy=166 sell=166
PASS A2-qty-balance | []
PASS A3-pnl-identity | recomputed=805015.05 account=805015.07 d=-0.02 buyfees=3162.34
PASS A4a-fee-commission-only | max_rate=5.003e-5 (COSTS.FEE=0.00005, 佣金+滑点=0.00055) bad=0
PASS A4b-buy-price-has-slip | 买入价 == 当日开盘×(1+SLIP) 全命中 · max_dev=0.00e+0 wrong=0/166
PASS A4c-sell-implied-in-bar | 隐含成交价落在当日[低,高] bad=0 · 其中开价出场(可精确复算)=30/166 · 无行情=0
PASS A5-fundability-isolated | violations=0
PASS A6-cash-start | implied_start=5000000.00 (isolated 5x1M model)
```
  另：`INFO fundability-1M-shared: violations=19` 属**已知口径差**（fills 是 isolated 口径下单量，shared 口径仅作参照），已显式标 INFO 而非 FAIL，不掩盖。

### C4 `research/audit_cash.js` · 现金审计硬编码费率

- **问题**：脚本自带一份费率常量，与 `costs.js` 漂移后审计会"永远通过"。
- **改法**：改为 `require("./costs.js")` 取同源费率；5 条序列各自独立重放。
- **证据**：`W1.2 CASH-ASSERT: PASS (5 序列独立重放零违例)`。

### C5 + C9 `research/build_perf.js` · 换手率占位 + 年份窗口写死

- **问题**：策略对照表 `换手` 列是占位值；窗口年份硬编码，跨年后显示错年份。
- **改法**：换手改为**真实成交额/净值**年化计数；年份从数据窗口动态取。
- **证据**：真浏览器实测 `03-performance.png` 换手列 → 买入持有 `0.00×` · MA 交叉 `4.52×` · 动量 20 `12.84×` · vol_target `3.14×` · **R12 主链路 `2.28×`**（与头部卡片 `换手 2.28×` 自洽）；窗口 `2014-02-10 → 2026-09-23 · 3074 交易日` 动态正确。

### C6 `research/build_execution.js` · 符号键错配（**潜伏崩溃**）+ 保守回填

1. **崩溃**：`:75` 用 `code+"_"+mkt`（`"510300_sh"`）去查 `sym` 映射，而构建器产出的键是 `"sh510300"` → `undefined.mkt` **TypeError**。`positions=[]` 时永不执行，故历史运行全绿；**真浏览器 / 真持仓一出现就崩**。→ 统一走 sym-key 映射。
2. **R 值未含费**：`worst_exec` 的 R 不含手续费 → 前端 `3.25 : 1`。→ R 纳入费用 → 实测 `3.23 : 1`（`02-execution.png` 已显示）。
3. **死变量 + 来源缺失**：清死代码；工单 3 标 `consensus-round-1`、工单 5 标 `policy-default`。
4. **`loss_at_worst_atr/reco` 从不产出** → 前端显示 `¥—`（§1.3-4）。→ 补 `qty×(现价−跌停价)`；证据 `¥24,970`（超 1R）/ `¥9,960`（=1.00R，与 Unit 计算器一致）。
5. **工单 5 文案拼接**：`默认` + `MULT`（数值）→ 浏览器显示 `默认1`。→ `MULT.toFixed(1)` → `默认1.0（代理，非实测）`。

### C7 `research/build_bundle_real.js` · 死读 + 缺字段


---

## 5. 任务 B3 · 提交（⏸ **未执行**，等用户同意）

`git status` 现状：**27 modified + 3 deleted + 3 untracked**；diffstat `30 files changed, 1516 insertions(+), 585 deletions(-)`。

建议拆两个 commit（**本轮一行都没提交**）：

**① `fix(engine): 审计去自证、消数据缺口、UI 补诚实空态`**
```
research/audit_fills.js        独立三断言（A4a/A4b/A4c），去掉自证
research/audit_cash.js         费率改 require("./costs.js") 同源
research/bt.js                 fail-loud，不再静默降级
research/build_execution.js    修符号键崩溃 + R 含费 + 补 loss_at_worst_* + provenance
research/build_perf.js         真实换手 + 动态年份
research/build_pools.js        降级门符号纠正
research/build_bundle_real.js  删死读 + speeches 补 weight/p_up
research/{daily_report,dual_threshold_check,update,yacangshi_backtest}.js
app.js                         热力图 tooltip reason / 链路 p↑ NaN / 总耗时 — / 阶梯空态
README.md STRATEGY.md .gitignore(注释) bundle_real.js bundle_days.js
research/{execution,perf,pools,real,update_report,daily_report,drift_threshold_check}.json
cache/trading_calendar.json output/daily_dual.json output/paper_ledger.jsonl
```
**② `chore: 归档已废弃 bt2/bt3/bt4`**
```
D research/bt2.js   D research/bt3.js   D research/bt4.js
?? research/legacy/     # 已查明：gapfix 的 bt2/3/4 归档目录（见 .active-session.json 其 note）→ 建议与本 commit 一并纳入
```

**待用户裁决的 3 件事**：
1. `?? output/alerts.jsonl`（0 字节占位）→ 按 §3 结论**纳入 commit ①**（空文件 git 可跟踪，且正是"已 tracked 但还没触发"的真实状态）；
2. `?? .workbuddy-audit/`（本次验证产物：本报告 + 17 张图 + 3 个脚本 + 日志）→ 建议**保持 untracked**（审计产物不入仓）；想留证就单独 commit ③；
3. `research/legacy/`：**已查明归属** —— gapfix 归档 bt2/3/4 的去处（其 lane note 里写明"bt2/3/4 归档 research/legacy/"），我未动；建议随 commit ② 一起纳入版本管理。

---

## 6. 未解决项 / 需用户决策（一律不擅自改）

| # | 事项 | 状态 | 说明 |
|---|---|---|---|
| 1 | **C10 `R_CAP = 3` 与"单笔不超 6R"门限不一致** | ⏸ **等你决策** | 遵嘱未动。需厘清三者关系：`R_CAP=3`（下单量上限）· `≤6R`（超限天数门限）· `3.23 : 1`（盈亏比）—— 建议单开一轮议 |
| 2 | 建仓阶梯面板在 `positions=[]` 时只有空画布 | ✅ 本轮已补空态文案 | 要真数据需等前瞻仓出现 |
| 3 | 术语小瑕：执行台写「ATR 手数 89,200 **份**」 | 未动 | A 股"手"=100 股，此处实为"份"（ETF 份额，可非 100 整数倍）；改名会连带动 `execution.json` 字段语义，建议单开一轮 |
| 4 | `INFO fundability-1M-shared: violations=19` | 记录在案 | isolated 与 shared 口径差，非缺陷；将来若统一口径需重定 fills |
| 5 | `favicon.ico 404` | 未动 | 唯一一条 console error；无害。要消掉就给 `index.html` 加 data-URI icon（1 行） |

---

## 7. 复现命令（本目录即全部证据）

```powershell
# 0) 环境：项目自带 Node 22（含全局 WebSocket/fetch，故 CDP 可零依赖直连）
$N = 'C:\Users\outlo\.workbuddy-ai\binaries\node\versions\22.22.2-3\node.exe'

# 1) 真浏览器验证（真 Edge headless + CDP，非 jsdom）
cd C:\Users\outlo\Desktop\mt-quant-console
python -m http.server 8788 --bind 127.0.0.1      # 另开窗口常驻
cd $env:TEMP\mtq-verify; & $N cdp_verify.js      # ≈25s → report.json + shots\*.png

# 2) 数据管线端到端
cd C:\Users\outlo\Desktop\mt-quant-console
& $N research/update.js            # 9 步；须看到 [paper] appended=0
& $N research/audit_fills.js       # 全 PASS，exit=0
& $N research/audit_cash.js        # W1.2 CASH-ASSERT: PASS

# 3) 台账不污染（硬规矩 2）
& $N research/paper_track.js --out "$env:TEMP\~probe.jsonl"   # 必须带 --out
(Get-FileHash output\paper_ledger.jsonl).Hash                 # 应 == §2.2 哈希
```

> **一句话总结**：任务书 A / B1 / B2 / C1–C9 **全部落地**，并用真浏览器 + 真数据管线**复验通过**；
> B3（提交）与 C10（6R 口径）按规矩**留给用户拍板** —— 本轮一行都没擅自提交、一行都没写进前瞻台账。

- 删掉一处读取已不存在字段的死代码；发言条补齐 `weight`/`p_up`（派生式与 `views[]` 逐字一致）= §1.3-1 的根因修复。

### C8 `sh510500_raw` 2015-04-15 248.6% 断层 —— 判定 **上游固有，不动数**

- 该日复权前原始价出现非连续跳变，属数据源本身口径问题；构建端不"抹平"（抹平等于编数）。
- 处理：交由 `dual_threshold_check.js` 的**拼接检测**独立通道识别并记录；本次 `update_report.drift` 14 条**不含该日** → 未被误当 BAND 越界。
- 结论：保持现状 + 记录在案，属"已知上游事实"，非本仓缺陷。

### 附加：C 类改动对引擎数值的影响 ≈ 0

除 C6-第 2 条（R 值含费，`3.25→3.23`，属**修正为正确值**）外，其余 C 类改动均为"报错方式 / 审计方式 / 展示方式"或"补字段"，**未触碰成交与收益序列**（C2 的哈希证据 + `A3-pnl-identity d=-0.02` 复算守恒共同支撑）。

