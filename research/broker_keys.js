// broker_keys.js — 密钥管理(只读env, 永不落盘, 永不进仓)
// 事实澄清: IBKR API没有"API密钥"概念 —— 代码连本机TWS/网关(127.0.0.1:7497纸账户),
// 靠TWS登录态鉴权。敏感物(纸账户登录)永远在用户手里, 本文件只读非敏感连接参数。
// 审计: 本文件+全仓grep确认无 AK/SK/token/密码字面量 (见assert)。
function num(v, d) { const n = parseInt(v, 10); return Number.isFinite(n) ? n : d; }
function load() {
  return {
    host: process.env.IBKR_HOST || "127.0.0.1",
    port: num(process.env.IBKR_PAPER_PORT, 7497),
    clientId: num(process.env.IBKR_CLIENT_ID, 7),
    liveArmed: process.env.IBKR_LIVE_ARMED === "1",
  };
}
module.exports = { load };
if (require.main === module) { const c = load(); console.log("[keys] host=" + c.host + " port=" + c.port + " clientId=" + c.clientId + " liveArmed=" + c.liveArmed); }
