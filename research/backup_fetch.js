// M1-W2.2 备源拉取器: 新浪历史 K 线(近3.3年对账) + 实时快照(盘中校验)
// 用法: node research/backup_fetch.js [symbol]   (默认 sh510300)
// 产出: research/backup_kline.json (对账用), stdout 输出快照
// 范围注：datalen上限800根≈3.3年，只能对近期，12年仍以腾讯主链为准
const https = require("https");
const sym = process.argv[2] || "sh510300";

function get(url, headers) {
  return new Promise((res, rej) => {
    https.get(url, { headers }, r => {
      let b = ""; r.on("data", d => b += d); r.on("end", () => res(b));
    }).on("error", rej);
  });
}

(async () => {
  // 1) 历史 K 线对账 (datalen 上限 ≈800 ≈ 3.3 年)
  const klUrl = "https://quotes.sina.cn/cn/api/json_v2.php/CN_MarketDataService.getKLineData?symbol=" + sym + "&scale=240&ma=no&datalen=800";
  try {
    const rows = JSON.parse(await get(klUrl, { "User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn" }));
    const out = { source: "sina_kline", symbol: sym, count: rows.length, last: rows[rows.length - 1], rows };
    require("fs").writeFileSync(require("path").join(__dirname, "backup_kline.json"), JSON.stringify(out, null, 0));
    console.log("[backup] kline OK:", rows.length, "条, 末条", rows[rows.length - 1].day, "close", rows[rows.length - 1].close);
  } catch (e) { console.log("[backup] kline FAIL:", e.message.slice(0, 60)); }

  // 2) 实时快照
  try {
    const snap = await get("https://hq.sinajs.cn/list=" + sym, { "User-Agent": "Mozilla/5.0", "Referer": "https://finance.sina.com.cn" });
    const fields = snap.match(/"([^"]+)"/);
    if (fields) console.log("[backup] snapshot OK:", sym, "open", fields[1].split(",")[0], "last", fields[1].split(",")[3]);
  } catch (e) { console.log("[backup] snapshot FAIL:", e.message.slice(0, 60)); }
})();
