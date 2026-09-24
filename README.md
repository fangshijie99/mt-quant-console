# MT-QUANT Console · 前端模板（v4 · 交易终端工作台）

一个独立的、双击即开的**多大师推演交易终端**前端外壳。**深色优先 · 固定视口 · 分格工作台**：命令栏 + 行情 ticker + 左导航 + 平铺面板 + 底部状态栏，把"推演即交易内核"直接摆在主屏。**自带设计系统与示意假数据，不依赖构建工具、不依赖项目文件。**

> v4 重设计：从 v3 的"浅色研究产品叙事页"全面转向**交易终端工作台**——固定视口、分格平铺、行情+决策一体主屏、数据即墨。旧的滚动叙事外壳已废弃；`views.css` 并入 `components.css`（现在只有 3 个样式文件）。

```
mt-quant-console/
├── index.html            终端外壳：.term 网格 = 命令栏 cmdbar · 行情 ticker · 主体 term-body(左 rail + #main) · 底部 statusstrip；命令面板 + 详情抽屉
├── data.js               封存 mock（D2 已禁自动加载，仅离线开发占位）
├── app.js                终端路由 + 工作台/研究/运行渲染器 + 行情 ticker + 命令面板 + 本地 AI 推演助手 + 偏好持久化（原生 JS）
└── styles/
    ├── tokens.css        深色优先 graphite 令牌；价格方向(--up/--down)与 regime/健康/溯源**语义解耦**
    ├── base.css          Reset + 排版 + 终端 shell（term 网格 / cmdbar / ticker / rail / viewhead / statusstrip / 分格 .ws）
    └── components.css    Panel · KPI · Chip · Provenance · Table · Chart(+bands/markers) · Gauge · Signal · Gate · Tabs · Timeline · Speech · Meter · Heat · Drawer · Cmdk · Council 图谱
```

## 快速开始

1. 双击 `index.html`（Chrome / Edge / Arc / Firefox）。
2. 或本地起服务：`python -m http.server 8848` → `http://localhost:8848/`。
3. **Ctrl/⌘+K** 打开命令面板（跳转视图 / 搜大师 / order_id / 决策日 / 切色向）。
4. **键盘优先**（终端的灵魂）：`1`–`7` 切换视图，`?` 开/关键位帮助层，`a` 开/关**推演助手**（右侧 AI 对话框），工作台上 `j`/`k`（或 `→`/`←`、`]`/`[`）沿决策日游标移动、`t` 回到今日、点击图表/成交标记直接选中该决策日。
5. 命令栏右侧三开关：**色向**（红涨绿跌 ⇄ 绿涨红跌）、**密度**（舒适 ⇄ 紧凑）、**明暗**（☀ / ◐，默认深色）；左栏底部 ‹ **折叠侧栏**。偏好（含工作台分格尺寸）写入 localStorage，刷新保留。

## 设计语言（v4 · 交易终端）

- **固定视口工作台**：`.term` 是一个 100vh 的四行网格（命令栏 / ticker / 主体 / 状态栏），主体内部**分格平铺**、各面板独立滚动，不是一条从头滚到底的长文。信息以"格"组织，像终端而非网页。
- **行情 ticker（第二行）**：指数/ETF 报价、涨跌、当前 regime、共识、目标仓位、R12 累计/Sharpe/回撤——交易员一眼扫到的横向行情带，色向开关联动。**动效**：连接**脉冲点**、真实**本地时钟**（每秒走）、溢出时**跑马灯**滚动（hover 暂停、`prefers-reduced-motion` 下自动停）、数值**闪烁**高亮。全部为 UI 体征，不伪造逐笔行情 tick。
- **主屏 = 行情+决策一体工作台**（`.ws`，`layout:"ws"`）：见下节。
- **底部状态栏（第四行）**：`statusstrip` 常驻一瞥层（系统健康 / 数据新鲜度 / 状态 / 共识 / 风控 / 数据源），异常才上色，点击直达对应视图。
- **渐进披露**：重细节收进右侧 `drawer` 详情抽屉（思维链相位 / 决策日摘要 / 大师个体观点）；✕ / 遮罩 / Esc 关闭。思维链同一轮给三看法——树(时间线+耗时瀑布)/列表(相位表)/表格(决策日)，对应 Langfuse / AgentOps 的 trace 三态。
- **面板化视觉**：扁平 1px 描边（`--line`）、几乎无圆角（`--r-sm/md`）、无投影浮起；数字一律等宽 tabular，列对齐即"终端感"。品牌靛蓝 `--accent` 仅用于 active/focus/主曲线/链路。

### 主屏工作台（行情 + 决策一体）

`.ws` 网格：左栏占两行（上=图、下=账本），右栏决策列纵向合并。**决策列宽 / 图-账本行高可拖拽**（`.gut` 分隔栏，尺寸持久化）；窄屏（<1180px）自动收单列、隐藏分隔栏。**只画 bundle 支持的真图**，不伪造 K 线或盘口深度：

- **决策日 / 市场状态游标（`.scrub`）**：主屏不再钉死"今天"。用 `◀ / ▶`、日期下拉、或键盘 `j/k`、或**直接点击图表**沿全部 3114 个决策日巡航；被选中的决策日以一条**常驻 accent 竖线**标在三条 strip 上，决策列整块随之重绘（表头 chip 在"· 今日 / · 查看"间切换，历史日改展示该日 `decision_id`/轮数/参与数/共识→暴露 —— 这些字段**当前未产出**，故历史日实际显示 `—`，而非今日委托）。**这不是把市场改成某种状态**，而是诚实浏览每一天**真实标注**的 regime（共识/仓位仅尾部有值）。
- **价格区（area-chart）**
  - R12 净值折线（`curves.master_R12`）+ 可切换基准/消融曲线（buy_hold / vol_target / R72 …）。
  - **regime 背景带**：`states.states`（与净值同一 x 轴）按四态渲成纵向色带，用**固定** regime 色（`--bull/bear/range/crisis`），低透明度铺在网格下。
  - **成交标记**：`ledger` 中已成交委托按其日期落在净值线上的买(▲)/卖(▼)三角，色随方向开关；**点击标记**即把游标移到该成交决策日。
  - **回撤带 underwater** + **目标仓位带**：各自一条独立小 strip（`.uw`）；仓位带读 `position_w`，**该字段当前 0/3114 全覆盖（未产出）**，故仓位带实际为空 —— 不编数。
  - **三 strip 十字联动**：净值/回撤/仓位共用同一 x 轴，鼠标悬停任一 strip → 三条同时画虚线十字 + 一份对齐 tooltip（日期、各曲线净值、回撤 %、若为决策日则含目标仓位与共识、当日状态）。
  - 图例右侧叠 **provenance 徽标**（读 `meta.data_source`；`live_run` 与 `paper_day` 均**无** `data_source` / `freshness`），把"哪些字段是 real / proxy"直接标在图上。
- **决策列（area-decision）**：目标暴露大字 + **共识仪表**（-1..+1 指针）+ state/HALT chip；**委托小票**（读 `paper_day.orders`，**当前未产出** → 仅在有值时显示）；**三道风险闸**（PASS/FAIL，固定好/危色）；**共识贡献 Top**（读 `nonzero_views_top8` 按 |weight| 排序，**当前未产出** → 显示诚实空态；点击开大师抽屉）；**数据新鲜度**（读 `paper_day.freshness`，**当前未产出**）；底部"≡ 在思维链路查看此日"一键跳转回放。
- **账本（area-blotter）**：底部标签切换 **挂单 / 成交 / 持仓**；持仓页如实标注为"目标暴露（state→position 映射结果），非逐标的持仓"，**点持仓表某行 = 把游标移到该决策日**。

## 推演助手（本地 AI 对话框）

命令栏右侧 **✳ 助手**（或快捷键 `a`）打开右侧**非模态**聊天面板，用来帮你**看懂并整理这套量化系统**——不懂某个指标/字段/某一天的委员会怎么想时，直接问它。

- **纯本地、基于 BUNDLE 作答，不联网、不编数字**：这是一个**意图路由 + 术语表 + 数据复述**的本地助手（终端无后端/构建、也不碰仓库），不是接了大模型的对话。答不上来会直说"数据里没有"，绝不臆造。`answer()` 是**唯一接缝**——将来若要接真实模型，替换这一处即可。
- **能回答的几类**：① 任意指标/字段含义与算法（共识度、p↑、权重/贡献、命中率、Sharpe、Calmar、最大回撤、三道风控闸、溯源/消融/校准…，约 22 条术语）；② 某个决策日委员会怎么想（多/空/中人数、主导观点、少数派、净共识→仓位）；③ 回测绩效（R12 vs 买入持有，含超额）；④ 大师战绩排名、当前市场状态、目标仓位与挂单溯源；⑤ "打开<某视图>"直接 `go()` 跳转。
- **诚实可视化**：每条回答的数值都实时取自 `B.perf / days / scoreboard / meta / paper_day / ledger`，消息底部带 `ⓘ 来源：<字段>` 引用；示例答案见右侧快捷 chip。样式仅用 `--accent/--surface` 等中性令牌，**不吃涨跌色向**（涨跌开关不改变助手配色）。
- **真实依据链 + 结果卡（对齐"可审计"）**：委员会 / 挂单类回答把每条主导观点、每笔委托、每条溯源渲染成 **`.ai-card` 结果卡**（标题 + 中性标签 + 明细 + 来源字段）；每条答案尾部有可折叠的 **`.ai-proc`（"ⓘ 依据 · N 项字段（本机实测）"）**——展开即列出这次读了哪些 `BUNDLE` 字段路径（如 `days.consensus`、`perf.strategies.buy_hold.ret`）与取到的值。这是"依据可反查"的**诚实版**：只列真读过的字段与真值，不伪造耗时 / 重试 / 链路步数。结果卡标签恒为中性灰、`.ai-proc` 只用中性令牌，**不吃涨跌色向**。
- **坦白系统边界**：问"哪里没做到 / 可信吗 / 是实盘吗"触发**「宣称 vs 实测」面板**（`.ai-hon`），与风控视图的 `宣称 vs 实测` 分区**读同一份 `honestyRows()`**（单一数据源，不重复、不编造）：逐行列出界面易误读说法 → 当前真实状态，`✓ 实测 / ~ 代理 / ! 告警 / × 契约未提供` 用固定语义色（`--real/--proxy/--txt-mute`），同样不吃涨跌色向。

## 色向系统（v4 最关键的正确性修正）

价格方向令牌 `--up / --down` **只驱动价格语义**（涨跌、买/卖 side、KPI 盈亏、underwater/月度色相、图谱立场与反驳边）。其余语义**全部走固定令牌，绝不随色向开关翻转**，避免把"一个市场阶段 / 一次 PASS / 一种数据源"误读成盈亏方向：

| 语义 | 令牌 | 是否吃色向 |
|---|---|---|
| 涨/跌 · 买/卖 · 多空立场 | `--up` / `--down` | ✅ 切换（红涨绿跌 ⇄ 绿涨红跌） |
| regime 四态 bull/bear/range/crisis | `--bull/--bear/--range/--crisis`（固定） | ❌ |
| 健康 / 风险闸 pass | `--good`（固定绿） | ❌ |
| 溯源 real/cache/proxy/stale | `--real/--cache/--proxy/--stale`（固定） | ❌ |

`[data-colors="cn"]`（默认）`--up=红 --down=绿`；`[data-colors="west"]` 互换。浏览器实机断言：切到 west 时 `.tk .chg.up/.down` 颜色互换，而 `.chip.bull / .gate .result.pass / .prov.real / .meter .pass>i` 全部保持不变。

## 诚实性（宣称 = 实测）

- 界面不 fabricate 关系：推演图谱**每条都直接由当日 `views` 真实字段画出**（每位大师一行、条向本方延伸，方向/颜色= `stance` 立场、长度∝ `conf` 置信、名字后小字= `scoreboard` 命中率；⚖ 合力行= 真实 `consensus` 读数）。**顶部多空梁需 `weight`，而 `views` 实产仅 `{guru_id,stance,conf,rule}` → 当前不画梁（避免伪 0%/0%）**；思维链**决策日选择器真实切换该日 `chain`，但 `days` 当前不载 `chain`/`consensus_track` → 收敛脊线与相位瀑布为空态**；工作台成交标记来自 `ledger` 实字段。
- **市场态非固定牛市**：工作台决策日游标可在 `days` 里全部 3114 个**真实、已标注 regime** 的日间浏览（牛/熊/震荡/危机都实测可达），焦点线/决策列/元信息随之切换——是"回看不同市况下的真实推演"，不是"选定一个想要的大牛市"。运行/展示不生成契约外数据。
- `lineChart` 现支持 `bands`（regime 背景）与 `markers`（成交三角）与固定 y 域；仍只画契约数值，不加装饰性随机。研究实验室的分歧热力图已改为**真数据渲染**（`days[].views`，14 大师 × 90 日；窗口内仅 2 天有非中性表态，稀疏本身就是事实）。
- `data.js` 为封存 mock（D2 后不再自动加载），真包路径见上（接真数据一节）。
- **AI 助手不 fabricate**：本地意图路由 + 术语表 + BUNDLE 数据复述，所有数值实时取自契约字段并带 `ⓘ 来源` 引用；每条答案尾部 `ⓘ 依据 · N 项字段` 可折叠链**只列真读过的字段路径与真值**（不伪造耗时/重试/链路步数，区别于同类产品的装饰性"处理过程"条）；无后端、无联网、无大模型，答不上来直说"数据里没有"而非编造。接入真实 `bundle_real.js` 后即复述实测值。
- **宣称 vs 实测面板（主动坦白边界）**：风控视图与助手共用**同一份 `honestyRows()`**（单一数据源，不重复、不编造），逐行把界面"易误读说法"对到当前真实字段状态：`✓ 已实测 / ~ 代理数据 / ! 有告警 / × 契约未提供`（如"估值已入模"→ 实测 `proxy:price`、"每位大师 Sharpe"→ 契约只有命中率、"绩效=实盘"→ 否，固定种子仿真）。等级色走**固定** `--real/--proxy/--txt-mute`，涨跌开关不改写系统边界判断。

## 如何接真数据

`window.BUNDLE` 结构完全对齐项目 `bundle_real.js`：

```
window.BUNDLE = {
  _contract_version, perf, health, ablation, gain, calib, state_acceptance, meta, execution,
  alerts,              // 人工推送通道：output/alerts.jsonl（daily_report.js 落盘）
                       // 触发条件：跌停口径>21R / 止损口径>8R / 连续 20 日>12R；状态条亮灯 + 风控视图「告警通道」分区
  curves: { buy_hold, ma_cross, momentum20, vol_target, master_R1, master_R12, master_R72 },
                       // 各 {dates, nav}，共用同一 x 轴（当前 3334 根，2013-01-04 起全历史）
  chain_sample,        // { _prov, risk_gates }；**不是** days.at(-1).chain（days 不载 chain）
  days: [ {            // 当前 3114 个决策日。**实产 17 个字段**（全部有真实来源，无编造）：
    date, state,       //   全覆盖（3114/3114）
    position_w,        //   3074/3114 —— 压舱石影子回放的逐日目标权重（真实策略仓位）
    risk_halt,         //   3074/3114 —— exec_policy kill_switch（跌停口径单日>21R 或连续 20 日>12R）
    // ---- 聚合层：覆盖【全样本】（标量，代价约 +140KB）----
    consensus,         //   825/3114 —— 净共识（≥2 张非 flat 票时才有值）
    consensus_shadow,  //   825/3114 —— 一律 true：合力函数从未交易，全部是影子读数
    consensus_track,   //   825/3114 —— 逐卡累加的加权净共识
    minority_report,   //   645/3114 —— 反向高置信少数派（最近一天 2025-09-01）
    // ---- 明细层：仅近 90 日（体积所限）----
    views,             //   仅近 90 日；每项 {guru_id, guru, stance, conf, rule, weight, p_up}
                       //     weight = 立场方向×conf（定义式）；p_up = 0.5±conf/2（明示映射，**非**大师自报概率）
    avg_conf,          //   仅近 90 日；views 的置信均值
    decision_id, session_id, rounds, rounds_used, roster, chain,
                       //   仅近 90 日；rounds = rounds_used = 1（真相：规则投票是**单轮**）
                       //   chain = {decision_id, session_id, date, state, rounds_used, phases,
                       //            speeches, redteam_flags, risk_gates, + 当日摘要}
                       //   ⚠ chain.phases **一律不给 dur** —— 规则投票没有「相位耗时」概念，不编
    nonzero_views_top8,//   仅 2 日（窗口内仅 2 天有非 flat 表态；按 conf 排序）
  } ],
                       //   ⚠ 层级不一致（有意）：历史日可能「有 consensus 但无 views」（聚合覆盖全样本、明细限 90 日）。
                       //      界面已如实处理 —— 显示「该日无逐位明细（views 仅载近 90 日）」，而不是「多 0 / 空 0 / 中 0」。
  ledger, scoreboard, masters,
  states: { dates, states },   // 与 curves 同一 x 轴 → 供 regime 背景带
  live_run: { run_at, index_symbol, index_close, data_freshness_days },
  paper_day: { date, strategy, gate, in_pool, action, position, disclaimer },
                       //   ⚠ 设计曾声明含 orders / freshness / regime_whitelist，当前均未产出
}
```

**只需一步**：终端读根目录 `bundle_real.js`（core）＋`bundle_days.js`（懒加载），`index.html` 已禁回落 `data.js`（D2，缺包由 app.js 契约门红条拒渲染，诊断进 `#datasrc`）。缺字段（如 `gain/calib/scoreboard`）时渲染器以 `?.` 与诚实空态容错，不会崩，不编数。

## 设计令牌（tokens.css）

- **Surface 分层（dark-first）**：`--bg → --surface → --surface-2 → --surface-3`，配 3 条 divider（`--line / --line-hi / --line-strong`）与下沉 `--sunken`（chart well、表头、ticker 底）。`[data-theme="light"]` 有完整 graphite-paper 重映射，业务样式零改动。
- **语义色**：`--accent`（唯一品牌蓝）· `--violet`（council 副色）· 方向 `--up/--down`（受色向驱动）· regime `--bull/bear/range/crisis`（固定）· `--good`（固定通过绿）· 溯源 `--real/cache/proxy/stale`（固定）· 多系列 `--c1..c7`。
- **字族**：`--font` Inter + 苹方/雅黑；`--mono` JetBrains Mono + 兜底。**所有数字 tabular-nums**。终端字号偏小（body 13.5px，mono 为墨）。
- **尺度**：spacing 4 倍；`--gap/--pad/--section-gap` 受密度开关；小圆角 `--r-sm/md`；elevation 三档；动效三档 + `prefers-reduced-motion` 降级。
- **布局**：`--cmdbar-h/--ticker-h/--statusbar-h/--rail-w/--rail-w-collapsed` 定义终端网格行高与侧栏宽度；`--col:1420px`。

## 组件目录（components.css）

| 组件 | class | 用途 |
|---|---|---|
| Panel | `.panel > .p-hd + .p-bd[.pad/.nos]` | 视口平铺面板（工作台用），扁平 1px、内部滚动 |
| Card | `.card > header + .body` | 堆叠视图的区块卡；`.hover` 描边提亮 |
| KPI | `.kpi[data-accent] > .label .tick + .value` | 等宽数据砖；accent 仅上色小点，value.up/down 走方向色 |
| Chip | `.chip.up/down`（价格）· `.chip.bull/bear/range/crisis/pass/fail/info/violet`（固定） | 短状态标签 |
| Provenance | `.prov.real/cache/proxy/stale` | 溯源徽标，固定色，不吃色向 |
| Tabs | `.tabs > button.on` | 底部账本切换（挂单/成交/持仓） |
| Data table | `.dt`（+ `.click/.miniwf/.kindtag/.trace`） | 紧凑等宽表；行 hover；可点击行开抽屉 |
| Chart | `.chart > canvas + .tooltip` · `.uw` · `.legend/.chart-bar` | Canvas 折线 + regime bands + 成交 markers + underwater/仓位 strip；三 strip 共享十字准星(crosshair)+焦点竖线(focus)+联动 tooltip |
| Scrub（决策日游标） | `.scrub > .scrub-mv(‹/›) + .scrub-sel + .scrub-state + .scrub-today` | 工作台顶栏：在 90 个真实决策日间前后步进/直选/回到今日，联动焦点线·决策列·viewhead 元信息 |
| Gut（可拖分隔条） | `.gut.gut-v / .gut.gut-h` | 工作台图/账本、图/决策列间的拖拽调节条，宽窄阈值内启用，尺寸写入 localStorage |
| Gauge | `.gauge > .mid + .pin + .sc` | 共识 -1..+1 指针 |
| Signal / Field | `.signal` · `.field > .k + .v[.up/.down]` | 委托小票与字段行 |
| Gate | `.gate[data-pass] > .name + .result.pass/fail + .reason` | 风险闸，左描边固定 pass/fail 色 |
| Fresh | `.fresh > .frow` | 数据新鲜度行 |
| Timeline | `.timeline > .tl-phase[data-kind]`（+ `.wf-bar`） | 思维链相位 + 耗时瀑布 |
| Speech / Meter / Heat | `.speech[data-stance]` · `.meter .mrow.pass/warn/fail` · `.heat`/`.mheat` | 发言条 / 贡献·健康条 / 分歧·月度热力 |
| State strip | `.state-strip > .cell[data-s]` | 四态时间轴（固定 regime 色） |
| Council 多空天平 | `.cf-bal > .cf-lean / .cf-scale / .cf-rows`，行 `.cf-row > .cf-name-col(.cf-mark/.nm/.hr) + .cf-cell>.cf-bar + .cf-val-col` | **纯 HTML/CSS（不再用 SVG，规避 `el()` 用 `createElement` 造 SVG 变 `HTMLUnknownElement`、几何零尺寸不显示的 bug）**：共用中轴，`.cf-bar` 从中性向本方延伸，`.long→--up / .short→--down / .flat→--flat`（随涨跌开关翻转），宽度=`conf/0.9·50%`；`.cf-beam` 顶部=多/空合计 \|weight\| 占比；`.cf-row.cons` 净共识行同尺度；`.cf-rows:hover .cf-row:not(:hover){opacity:.4}` 悬停聚焦淡出；单击/回车开大师抽屉 |
| Chain 收敛脊线/瀑布 | `.conv-wrap>canvas`（`convergenceChart`）· `.wf > .wf-seg[data-kind]` · `.rec-strip > .rec` · `.timeline > .tl-phase[data-kind]`（`.head .kt/.ttl/.sum` + `.wf-bar`） | 收敛脊线=真实 `consensus_track`（0 基线、按最终符号着色面积、逐轮点、末 3 轮摆幅）；相位瀑布段宽=`phase.dur` 占比、按 kind 固定色、点击定位时间线；`tl-phase` 头常驻类型小徽标 + 摘要 |
| Status strip | `.statusstrip > .st > .sdot.ok/warn/bad + .k + .v` | 底部常驻体征，点击跳转 |
| Ticker motion | `.tk .pulse`（连接呼吸点）· `.tk-roller>.tk-track`（溢出跑马灯）· `.tk.clock .v`（走动时钟） | 横向行情带的动效，仅在内容真溢出时滚动；无伪造逐笔跳价 |
| Drawer / Cmdk / Keyhelp | `.drawer-overlay.on > .drawer` · `.cmdk-overlay` · `.keyhelp-overlay`（`?` 快捷键面板） | 右详情抽屉 / ⌘K 命令面板 / 快捷键帮助 |
| AI 助手 | `#ai-panel.on`（`.ai-hd/.ai-log/.ai-quick/.ai-in`）· `.ai-msg.user/.bot`（内含 `.ai-h/.ai-p/.ai-kv/.ai-ul/.ai-inline-chips/.ai-cite`）· 结果卡 `.ai-card(.rt .ttl/.ai-tag/.rd/.rs)` · 依据链 `.ai-proc>summary + .ai-ev(.f/.val)` · 宣称面板 `.ai-hon .hr(real/proxy/warn/gap)` · `#ai-toggle` | 右侧**非模态**聊天面板（`a` 或 ✳助手开）：本地意图路由 + 22 条术语表 + BUNDLE 数据复述作答，每条带 `ⓘ 来源` 引用 + 可折叠 `ⓘ 依据` 真字段链，可"打开<视图>"跳转，"哪里没做到/可信吗"触发宣称vs实测；仅用中性令牌、不吃涨跌色向 |
| 宣称 vs 实测（风控视图） | `.honest-grid > .hhead + .hrow(real/proxy/warn/gap) > .hc + .ha(.mk/.atext/.at/.hf)` | 风控视图分区，读 `honestyRows()`（与助手同一数据源）：界面易误读说法 → 真实状态；等级用固定色 `--real/--proxy/--txt-mute`，不吃涨跌色向 |

## 视图清单

| 视图 | 组 | 内容 | 关键 bundle 字段 |
|---|---|---|---|
| **交易工作台** | 交易 | 行情+决策一体：**决策日游标（90 个真实日任意步进/直选，市场态非固定牛市）**+净值+regime 背景带+成交标记+三 strip 十字联动+回撤/仓位带 · 共识仪表/小票/三闸/贡献榜/新鲜度 · 挂单/成交/持仓分栏 · 可拖分隔条 | `curves, states, days, ledger, paper_day, live_run, perf` |
| **执行台** | 交易 | **把决策变成合规的单**（策略脊线落地层）：① 事前风险预算仪表盘（止损口径在险合计 R / **8R 硬顶**（强制空仓复核线；另有 6R 目标线＝exec_filter 缩量线） + 名义敞口 + 日/周/连亏三枚熔断灯 + 左/右仓桶拆分）② **Unit 仓位计算器**（现价/ATR/每点价值/风险预算/N×ATR 可编辑实时重算手数，并叠 **A 股最坏可成交价折算**：跌停下取小降仓）③ 持仓风险生命周期 + **吊灯止损阶梯 canvas**（入场/初始 2ATR/吊灯 −3ATR/当前止损，chip 或表行切换，逻辑止损仓自动隐吊灯线）④ **R 记账 · 20 笔样本块**（胜率×盈亏比×块期望×最大连亏 + 逐笔 R 柱，亏小密/赚大疏的凸性分布）⑤ **盘前 6 问 GO/NO-GO 票据**（任一闸门未过即禁开，含触发/跌停限仓 fail）。⚠ `execution` 块为**引擎回放实测**（ATR = 真实 Wilder ATR(20)、sizing 来自 fills 回填台账，见 `execution._prov`），非交易所直连/实盘风控回传；六问中第 3、5 问为构造恒真 | `execution`（新增），`curves, days` |
| **净值与绩效** | 交易 | 离线回测视角：4 KPI（累计/**超额 vs 买入持有**/Sharpe/Calmar，脚注 CAGR·回撤·换手）+ 多策略净值曲线 + underwater + 全策略绩效对照表 + 大师战绩榜 + 月度热力 | `perf, curves, scoreboard` |
| **推演图谱** | 研究 | **多空天平（纯 HTML/CSS diverging ballot）**：每位大师一行、共用一条中轴线，条向本方延伸（看多→右 · 看空→左 · 中性无条），方向/颜色=`stance` 立场（随涨跌开关翻转）、条长∝`conf` 置信（全同尺度可直接比长短）、名字后小字=`scoreboard` 命中率；⚖ 合力行按同尺度画真实 `consensus`。**`views` 实产仅 `{guru_id,stance,conf,rule}` → 无 `weight` 故顶部多空梁不画、无 `p_up` 故不显示 p↑、行序按 conf**；**`nonzero_views_top8` 未产出**；**悬停聚焦单行并淡出其余 · 单击/回车开大师抽屉**；决策日可选 | `days[].views, nonzero_views_top8（仅 2 日）, scoreboard` |
| **思维链路** | 研究 | **收敛脊线 + 相位瀑布 + 三视图**：大尺寸 `convergenceChart`（真实 `consensus_track`：0 基线、按最终符号着色的面积、逐轮点、R1→R12 起终点值与末 3 轮摆幅）+ 下方相位耗时瀑布（15 段宽=`phase.dur` 占比、按 kind 固定色、点击定位时间线）+ 决策记录 chip 条（含 `decision_id`/风控/总耗时）。轨迹树/列表/表格三视图 + 抽屉 + 回放；`tl-phase` 头常驻类型小徽标 + 摘要，质疑相位含立场阵容 chip；少数派独立卡（反向高置信）。相位着色 议题/发言=蓝 · 质疑=紫 · 红队=红 · 风控=橙 · 归档=绿（固定语义色）。**`days[].chain` 已产出（近 90 日）；`chain.phases` 无 `dur` → 瀑布按等宽画并注明** | `days[].chain, days` |
| **研究实验室** | 研究 | 离一求多消融 + 轮数信息增益 + 校准曲线 + 分歧热力（占位标注） | `ablation, gain, calib, days, masters` |
| **交易台账** | 运行 | 段式关联 ID（decision→signal→order），过滤/搜索/CSV 导出/溯源列 | `ledger` |
| **风控与元数据** | 运行 | 三道闸 + 五轴健康 + **宣称 vs 实测边界面板（`honestyRows()`）** + 状态→仓位映射 + 四态时间轴 + 验收指标 | `chain_sample.risk_gates, health, meta, state_acceptance, states` |

## 添加新视图的四步

1. 在 `app.js` 的 `VIEWS` 注册：`{ id, title, icon, group:"交易|研究|运行", eyebrow, subtitle, layout /* "ws"=平铺工作台；缺省=滚动堆叠 */ }`（左栏按 `group` 自动出现）。
2. 实现 `RENDER.xxx = function (body, meta) { … }`。`viewShell` 已建好 `.viewhead`（标题 + eyebrow）与容器：`layout:"ws"` 时 `body` 是 `.ws`（用 `panel(title,"chart|blotter|decision")` 铺格）；否则是 `.vw-body`（用 `section(body,"标题","注") → card()` 堆叠）。`meta` 是 viewhead 里的元信息行，用 `heroMeta(meta,[[k,v],…])` 填充。
3. Canvas 首次绘制直接同步调用 `draw()`（元素此时已在文档流中，`getBoundingClientRect` 拿到真实尺寸）；命令面板自动收录新视图。
4. 新样式写进 `components.css`（若为某视图专属排版可新建 `views.css` 并在 `index.html` 引入）；不要动 tokens / base。

## 与原项目 web/dashboard.html 的差异

| 项 | 原 dashboard.html | 本模板（v4） |
|---|---|---|
| 布局 | 顶部水平 nav、单列滚动 | 固定视口终端工作台：命令栏 + ticker + 左栏 + 分格平铺 + 底部状态栏 |
| 主屏 | 概览叙事 | 行情+决策一体工作台（净值+regime 带+成交标记+回撤/仓位带 · 决策列 · 账本分栏） |
| 令牌 | 内联散落 | 四层分离 CSS + 全套自定义属性，深色优先 + 浅色重映射 |
| 色向 | 硬编码 | `--up/--down` 只驱动价格；regime/健康/溯源固定色，一键切色向不误读 |
| 图形 | 基础 | 只画契约支持的真图；lineChart 支持 regime bands + 成交 markers + 固定 y 域 |
| 主题/密度 | 无 | 明暗 + 密度 + 色向三开关，localStorage 持久 |
| 交互 | 静态 | ⌘K 命令面板、工作台账本分栏、图谱节点/大师抽屉、思维链三视图+回放、台账搜索+CSV |
| 数据契约 | 强绑 bundle | 键位一致但全 `?.` 容错，可渐进接入；缺包由契约门拒渲染（禁回落 `data.js`） |
| 依赖 | 无 | 无（字体走 CDN，可换本地 woff2） |

## 边界与免责

- 纯前端外壳，展示的是**多大师蒸馏推演的模拟 / 研究系统**，`data.js` 封存不用；**不构成任何投资建议**。
- 所有可视元素均来自 `window.BUNDLE` 契约字段；占位为 `meta.mock_fields` 所列 5 项（`calib / gain / ablation / chain_sample / state_acceptance`）。研究实验室的**分歧热力图已改为真数据渲染**（`days[].views` 全部可用窗口，14 大师 × 90 日）。接入真实 `bundle_real.js` 后即反映实测。
- 本目录（`~/Desktop/mt-quant-console/`）是**独立设计模板**，不读写、不修改 mt-quant 仓库自身的 `web/` 文件。
- **执行台**（`#execution`）读的是 `BUNDLE.execution` —— 策略落地层真引擎输出（Wilder ATR＋fills 回填台账）。ATR 与 sizing 均为引擎实测（见 `execution._prov`），无交易所直连，不冒充实盘回传。


---

## M1 施工日志（2026-09-22 起，真链，UTF-8）

### 每日链 Windows 任务 MTQ-Daily-Update（17:15，已验）

```
update.js（增量7序列→real.json＋日历＋漂移报告）
→ daily_report.js（require）
→ trades_to_fills.js（166笔→332事件，幂等）→ replay.js fills_backfill.jsonl isolated（5不变量）
→ shadow_wenlang.js → build_pools.js → paper_track.js → council_vote.js && council_score.js
→ build_execution.js（Wilder ATR/Unit/双口径/六问，独立户）→ build_perf.js（7策略，年化244统一）
→ build_bundle_real.js（core约685KB＋days_lazy约745KB）→ yacangshi_signal.js（压舱石信号卡→output/）
```

> **以上全部由 `update.js` 内的 `execSync` 串起**（2026-09-23 起「构建段」已接进调度）。
> 此前 `build_execution.js` / `build_perf.js` / `build_bundle_real.js` / `yacangshi_signal.js` **全仓无任何调用者**，屏幕数据靠手工补跑 —— 时间戳铁证：调度链产物 17:15，而 `bundle_*.js`/`perf.json`/`execution.json` 全在 18:28。忘跑会导致「屏幕停在上次手工构建、而 real.json/fills/议会已推进」的**整块漂移**。

### 验收（本机实测）
1. 缺包/错版/空轴只走红条拒渲染（REAL_WITH_MOCK/FAIL 见 `#datasrc`），禁回落 `data.js`
2. `output/yacangshi_signal.json` 17:15 新鲜（HOLD_CASH/空仓态以 gate 为准）
3. `research/fills_backfill.jsonl` 332事件（166往返，T2b后），复跑0差

### 回滚
- 停任务：`schtasks /change /tn "MTQ-Daily-Update" /disable`（查用 `/query`，删用 `/delete /f`）
- 回滚包：`git checkout -- bundle_real.js bundle_days.js`（重建确定性，时间戳除外）
- 回滚代码：按 `git status` 逐文件 `checkout`，`research/masters` 等未跟踪目录手动备份

### 已知事项
- 屏R12独立户1.37% vs 正文共享户4.61%（P0-10已闭T1选B，双列之前以屏独立户为准）
- 议会已上线：`scoreboard.json` 11 位大师、`votes.jsonl` 全历史；lab 随机演示已下线改诚实空
- 费用/raw/ATR三统未做（STEP7b，需动§8数，另案）
