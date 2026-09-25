// broker_adapter.js — 券商网关影子层 v1 (只组单+对账, 默认dry-run, 不发单)
// 安全 rails:
//   1. 默认 dry-run: 只写影子日志(TEMP默认, --out可指走), dry-run 路径零网络调用(无下单协议代码)。
//   2. live 路径显式拒绝: 需 IBKR_LIVE_ARMED=1 且网关TCP可达(仅做可达探测), 且即便如此 v1 无发单实现
//      (需 ibapi 依赖+运行中网关+用户在场监督, 另立项)。拒绝信息写清缺什么, 不静默。
//   3. 未映射标的一律 fail-loud 跳过 (不静默替代, 见skipped)。
// 用法: node research/broker_adapter.js [--ledger PATH] [--strategy NAME] [--out PATH|-] [--live]
const fs = require("fs"), os = require("os"), path = require("path"), net = require("net");
const { load: loadKeys } = require("./broker_keys.js");
const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a === "--live") args.live = true;
  else if (a.startsWith("--")) args[a.slice(2)] = process.argv[++i];
}
const LEDGER = args.ledger || path.join(__dirname, "..", "output", "paper_ledger.jsonl");
const STRAT = args.strategy || "paper_J";
const OUT = args.out || path.join(os.tmpdir(), "broker_shadow.jsonl");
const MAP = JSON.parse(fs.readFileSync(path.join(__dirname, "broker_map.json"), "utf8"));
const fills = fs.readFileSync(LEDGER, "utf8").split("\n").filter(l => l.trim()).map(l => JSON.parse(l)).filter(f => f.strategy === STRAT);
const orders = [], skipped = [];
for (const f of fills) {
  const m = MAP[f.symbol];
  if (!m || !m.proxy) { skipped.push({ id: f.id, reason: !m ? "symbol-not-in-map" : "proxy-null-unvalidated", symbol: f.symbol }); continue; }
  orders.push({ id: "SHADOW-" + f.id, strategy: STRAT, action: f.side === "buy" ? "BUY" : "SELL",
    symbol: m.proxy, local_symbol: f.symbol, qty: f.qty, orderType: "MKT", tif: "DAY",
    ref_price: f.price, validated_proxy: !!m.validated, source_fill: f.id });
}
function reconcile() {
  const byId = new Map(fills.map(f => [f.id, f]));
  let mm = 0;
  for (const o of orders) {
    const f = byId.get(o.source_fill);
    if (f && o.qty === f.qty && Math.abs(o.ref_price - f.price) < 1e-9) mm++;
  }
  return { match: mm, total: orders.length };
}
if (!args.live) {
  const rec = reconcile();
  const lines = orders.map(o => JSON.stringify(o));
  if (OUT !== "-") fs.writeFileSync(OUT, lines.join("\n") + "\n");
  console.log("[broker] dry-run strategy=" + STRAT + " fills=" + fills.length + " orders=" + orders.length +
    " skipped=" + skipped.length + " reconcile=" + rec.match + "/" + rec.total + " -> " + OUT);
  for (const s of skipped.slice(0, 5)) console.log("  skip: " + s.id + " (" + s.reason + ")");
  process.exit(rec.match === rec.total ? 0 : 1);
}
// ---- live 路径: 显式拒绝, 说明缺什么 ----
const keys = loadKeys();
if (process.env.IBKR_LIVE_ARMED !== "1") {
  console.error("[broker] REFUSED: live needs IBKR_LIVE_ARMED=1 (default dry-run). Nothing sent.");
  process.exit(2);
}
const sock = net.connect({ host: keys.host, port: keys.port, timeout: 5000 });
sock.on("connect", () => {
  sock.end();
  console.error("[broker] REFUSED: gateway reachable, but v1 has no order-sending implementation (needs ibapi + supervised session, separate project). Nothing sent.");
  process.exit(3);
});
sock.on("error", e => { console.error("[broker] REFUSED: gateway unreachable at " + keys.host + ":" + keys.port + " (" + String(e.message).slice(0, 60) + "). Nothing sent."); process.exit(4); });
sock.on("timeout", () => { console.error("[broker] REFUSED: gateway timeout. Nothing sent."); process.exit(4); });
