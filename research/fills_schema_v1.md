# fills.jsonl · 事件流账本 schema v1 (M1-W3.1)

> 每行一个 JSON 事件。账本的唯一事实来源是事件流本身——持仓/现金/R 全部由重放器从事件流导出，不单独存储。

## 事件类型

### order_intent (信号意图, t 日收盘生成)
```json
{"ts":"2026-09-25T15:05:00+08:00","type":"order_intent","strategy":"yacangshi_v1","symbol":"510300.SH","side":"buy","qty":24100,"ref_price":4.58,"stop":4.456,"signal_id":"SIG-20260925-01","decision_hash":"sha16:..."}
```

### fill (成交, t+1 日开盘)
```json
{"ts":"2026-09-26T09:25:00+08:00","type":"fill","strategy":"yacangshi_v1","symbol":"510300.SH","side":"buy","qty":24100,"price":4.572,"fee":13.55,"signal_id":"SIG-20260925-01","order_id":"ORD-20260926-001"}
```

### reject / skip (被拒或未触发)
```json
{"ts":"...","type":"reject","strategy":"...","symbol":"...","reason":"insufficient_cash|limit_down|gate_off|cooldown","signal_id":"..."}
```

## 重放不变量 (replay.js 必须断言)
1. 现金守恒: 每笔 fill 后 `cash == prev_cash - side*qty*price - fee` (buy 为负向)
2. 确定性: 同一 fills 流重放两次 → account.json 字节相同
3. 无负现金: 任一时刻 cash ≥ -0.01
4. 持仓非负: 禁做空 (Q2 拍板), shares ≥ 0
5. R 可导: 每笔平仓事件的 R = pnl / (entry_stop_dist × qty), entry_stop_dist 从配对 fill 取

## 与稳浪/压舱石的关系
- strategy 字段区分来源; pools.json 决定哪个 strategy 的 intent 转 fill
- 影子策略照常产 intent+fill (模拟撮合), 但 pools.json 标记 shadow=true 时 fill 不影响真实账户
