/* cdp_verify.js — 真浏览器（Edge headless）+ CDP 驱动，零依赖
 * 用途: Task A 真浏览器运行时验证（canvas/CSS/字体/滚动/控制台）
 * 用法: <node22> cdp_verify.js            （需先起 http.server 8788）
 * 输出: shots/*.png + console_log.txt + report.json
 * 说明: 只用 Node 22 内置 WebSocket/fetch；不改仓库任何文件。
 */
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");

const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const APP = "http://127.0.0.1:8788/";
const PORT = 9333;
const OUT = __dirname;
const SHOTS = path.join(OUT, "shots");
const PROFILE = "C:/Users/outlo/AppData/Local/Temp/mtq-edge-profile";
fs.mkdirSync(SHOTS, { recursive: true });

const VIEWS = [
  { id: "workspace",   title: "交易工作台" },
  { id: "execution",   title: "执行台" },
  { id: "performance", title: "净值与绩效" },
  { id: "datasrc",     title: "数据源" },
  { id: "council",     title: "推演图谱" },
  { id: "chain",       title: "思维链路" },
  { id: "ledger",      title: "交易台账" },
  { id: "risk",        title: "风控与元数据" },
  { id: "lab",         title: "研究实验室" },
];
const sleep = ms => new Promise(r => setTimeout(r, ms));
const log = [];
function say(s) { log.push(s); console.log(s); }

/* ---------------- CDP client (single flat session) ---------------- */
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = [];
    ws.addEventListener("message", ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id != null && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) rej(new Error(m.method + " " + JSON.stringify(m.error))); else res(m.result);
      } else if (m.method) this.listeners.forEach(fn => fn(m));
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error("CDP timeout: " + method)); } }, 30000);
    });
  }
  on(fn) { this.listeners.push(fn); }
}

async function waitHttp(url, tries = 80, gap = 250) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) {}
    await sleep(gap);
  }
  throw new Error("endpoint not ready: " + url);
}

/* ---------------- main ---------------- */
(async () => {
  const edgeLog = fs.openSync(path.join(OUT, "edge_stderr.log"), "w");
  const child = spawn(EDGE, [
    "--headless=new", "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + PROFILE, "--no-first-run", "--no-default-browser-check",
    "--disable-extensions", "--disable-sync", "--disable-background-networking",
    "--window-size=1600,1000", "--force-device-scale-factor=1",
    "about:blank",
  ], { stdio: ["ignore", edgeLog, edgeLog], detached: false });
  say("[launch] edge pid=" + child.pid);

  const ver = await waitHttp("http://127.0.0.1:" + PORT + "/json/version");
  say("[cdp] " + ver.Browser + " (protocol " + ver["Protocol-Version"] + ")");

  const created = await (await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" })).json();
  const ws = new WebSocket(created.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", () => rej(new Error("ws error"))); });
  const cdp = new CDP(ws);

  const consoleMsgs = [], exceptions = [], logEntries = [], netFailed = [];
  cdp.on(m => {
    if (m.method === "Runtime.consoleAPICalled") {
      const txt = (m.params.args || []).map(a => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(" ");
      consoleMsgs.push({ level: m.params.type, text: txt });
    } else if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails || {};
      exceptions.push({ text: d.text, desc: (d.exception && (d.exception.description || d.exception.value)) || "", url: d.url, line: d.lineNumber });
    } else if (m.method === "Log.entryAdded") {
      const e = m.params.entry || {};
      logEntries.push({ level: e.level, source: e.source, text: e.text, url: e.url });
    } else if (m.method === "Network.loadingFailed") {
      netFailed.push({ id: m.params.requestId, err: m.params.errorText, type: m.params.type });
    }
  });
  await cdp.send("Runtime.enable"); await cdp.send("Page.enable");
  await cdp.send("Log.enable"); await cdp.send("Network.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  const evalJs = async (expr) => {
    const r = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) return { __err: r.exceptionDetails.text + " " + ((r.exceptionDetails.exception || {}).description || "") };
    return r.result.value;
  };
  const shot = async (name) => {
    const r = await cdp.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    fs.writeFileSync(path.join(SHOTS, name + ".png"), Buffer.from(r.data, "base64"));
    return path.join(SHOTS, name + ".png");
  };

  await cdp.send("Page.navigate", { url: APP });
  let ready = null;
  for (let i = 0; i < 120; i++) { ready = await evalJs("document.readyState"); if (ready === "complete") break; await sleep(100); }
  const t0 = Date.now();
  let daysLen = 0;
  for (let i = 0; i < 200; i++) {
    daysLen = await evalJs("(window.BUNDLE&&window.BUNDLE.days&&window.BUNDLE.days.length)||0");
    if (daysLen > 0) break;
    await sleep(100);
  }
  const daysMs = Date.now() - t0;
  say("[load] readyState=" + ready + " | BUNDLE.days.length=" + daysLen + " (到货 " + daysMs + "ms)");
  await sleep(700);

  const bootInfo = await evalJs(`JSON.stringify({
    contractRed: !!document.querySelector('#view-contract'),
    pageTitle: (document.querySelector('#page-title')||{}).textContent,
    mainText: ((document.querySelector('#main')||{}).textContent||'').replace(/\\s+/g,' ').slice(0,200),
    railItems: document.querySelectorAll('.rail .item').length,
    tickerLen: ((document.querySelector('#ticker')||{}).textContent||'').length,
    statusLen: ((document.querySelector('#statusstrip')||{}).textContent||'').length,
    fonts: (document.fonts && document.fonts.status) || 'n/a',
    innerW: innerWidth, innerH: innerHeight
  })`);
  say("[boot] " + bootInfo);


  const HELPERS = `
    window.__ink = function(){
      const out=[];
      document.querySelectorAll('canvas').forEach(function(cv,i){
        const ctx=cv.getContext('2d'); const w=cv.width,h=cv.height;
        if(!ctx||!w||!h){ out.push({i:i,w:w,h:h,ink:null}); return; }
        let n=0; try{ const d=ctx.getImageData(0,0,w,h).data;
          for(let p=3;p<d.length;p+=4*53) if(d[p]>8) n++;
        }catch(e){ out.push({i:i,w:w,h:h,ink:'err:'+e.message}); return; }
        out.push({i:i,w:w,h:h,ink:n});
      });
      return out;
    };
    window.__txt = function(sel){ const n=document.querySelector(sel); return n? (n.textContent||'').replace(/\\s+/g,' ').trim() : null; };
    window.__grid = function(sel){
      const g=document.querySelector(sel); if(!g) return null;
      const cs=getComputedStyle(g); const cells=Array.prototype.slice.call(g.children);
      const isClear=function(b){ return !b || b==='transparent' || /^rgba\\(0, 0, 0, 0\\)$/.test(b); };
      const colored=cells.filter(function(c){ return !isClear(getComputedStyle(c).backgroundColor); });
      return { template:cs.gridTemplateColumns, children:cells.length, colored:colored.length,
               coloredText:colored.slice(0,12).map(function(c){return c.textContent+'@'+c.style.background;}),
               firstSixBg:cells.slice(0,6).map(function(c){return getComputedStyle(c).backgroundColor;}) };
    };
    window.__nav = function(id){ const a=document.querySelector('.rail .item[data-v="'+id+'"]'); if(!a) return 'no-nav'; a.click(); return 'clicked'; };
    window.__seg = function(view,txt){ const b=Array.prototype.find.call(document.querySelectorAll('#view-'+view+' .seg button'), function(x){return x.textContent.indexOf(txt)>=0}); if(b){b.click(); return 'clicked';} return 'no-seg'; };
    'ok'`;
  say("[helpers] " + JSON.stringify(await evalJs(HELPERS)));
  return { cdp, evalJs, shot, consoleMsgs, exceptions, logEntries, netFailed, child, ws, bootInfo, daysLen, daysMs };
})().then(mainReport).catch(e => { console.error("[FATAL] " + e.stack); process.exit(1); });

/* ================= per-view checks (real browser) ================= */
async function mainReport(H) {
  const { cdp, evalJs, shot } = H;
  const report = { boot: JSON.parse(H.bootInfo), daysLen: H.daysLen, daysMs: H.daysMs, views: {} };
  const INK = "JSON.stringify(window.__ink())";
  const errCount = () => H.exceptions.length + H.consoleMsgs.filter(m => m.level === "error").length;
  const goto = async (id) => {
    const before = errCount();
    const r = await evalJs("window.__nav(" + JSON.stringify(id) + ")");
    await sleep(800);
    return { click: r, newErrors: errCount() - before };
  };
  const clickSeg = async (view, txt) => { const r = await evalJs("window.__seg(" + JSON.stringify(view) + "," + JSON.stringify(txt) + ")"); await sleep(500); return r; };
  const red = () => evalJs("!!document.querySelector('#view-contract')");

  /* ---- 1. 交易工作台 ---- */
  report.views.workspace = Object.assign(await goto("workspace"), {
    contractRed: await red(),
    title: await evalJs("(document.querySelector('#page-title')||{}).textContent"),
    wsChildren: await evalJs("document.querySelectorAll('#view-workspace .ws > *').length"),
    canvases: await evalJs("document.querySelectorAll('#view-workspace canvas').length"),
    ink: JSON.parse(await evalJs(INK)),
    blotterTabs: await evalJs("Array.prototype.map.call(document.querySelectorAll('#view-workspace .tabbar button, #view-workspace .blot-tabs button, #view-workspace .panel button'), function(b){return b.textContent.trim()}).filter(function(t,i,a){return t&&a.indexOf(t)===i}).slice(0,8).join('|')"),
    hero: await evalJs("window.__txt('#view-workspace .viewhead')"),
    decScope: await evalJs("window.__txt('#view-workspace .dec-scope')"),
    bodyLen: await evalJs("(window.__txt('#view-workspace')||'').length"),
  });
  report.views.workspace.shot = await shot("01-workspace");

  /* ---- 2. 执行台 ---- */
  report.views.execution = Object.assign(await goto("execution"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-execution .viewhead')"),
    unitInputs: JSON.parse(await evalJs(`JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution .uc-f'), function(f){
        return { label:(f.querySelector('span')||{}).textContent, value:(f.querySelector('input')||{}).value }; }))`)),
    unitOut: await evalJs("window.__txt('#view-execution .uc-out')"),
    unitFlag: await evalJs("window.__txt('#view-execution .uc-flag')"),
    unitNote: await evalJs("window.__txt('#view-execution .muted')"),
    ticket: JSON.parse(await evalJs(`JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution .gk'), function(r){
        return { k:(r.querySelector('.gk-n')||{}).textContent, pass:r.getAttribute('data-pass'), mark:(r.querySelector('.gk-m')||{}).textContent }; }))`)),
    verdict: await evalJs("window.__txt('#view-execution .verdict')"),
    rBars: await evalJs("document.querySelectorAll('#view-execution .r-bars .rb').length"),
    emptyStates: JSON.parse(await evalJs("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution .empty'), function(n){return n.textContent.replace(/\\s+/g,' ').trim().slice(0,110)}))")),
    ink: JSON.parse(await evalJs(INK)),
    bodyLen: await evalJs("(window.__txt('#view-execution')||'').length"),
  });
  report.views.execution.shot = await shot("02-execution");

  /* ---- 3. 净值与绩效 ---- */
  report.views.performance = Object.assign(await goto("performance"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-performance .viewhead')"),
    stratRows: await evalJs("document.querySelectorAll('#view-performance table tbody tr').length"),
    heatCells: await evalJs("document.querySelectorAll('#view-performance .mheat > div').length"),
    ink: JSON.parse(await evalJs(INK)),
    bodyLen: await evalJs("(window.__txt('#view-performance')||'').length"),
  });
  report.views.performance.shot = await shot("03-performance");

  /* ---- 4. 数据源 ---- */
  report.views.datasrc = Object.assign(await goto("datasrc"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-datasrc .viewhead')"),
    rows: JSON.parse(await evalJs(`JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-datasrc table.ledger tbody tr'), function(tr){ return tr.textContent.replace(/\\s+/g,' ').trim(); }))`)),
    tag: await evalJs("window.__txt('#view-datasrc .tag')"),
    bodyLen: await evalJs("(window.__txt('#view-datasrc')||'').length"),
  });
  report.views.datasrc.shot = await shot("04-datasrc");

  /* ---- 5. 推演图谱 ---- */
  report.views.council = Object.assign(await goto("council"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-council .viewhead')"),
    rows14: await evalJs("document.querySelectorAll('#view-council .balrow, #view-council .cf-row, #view-council .mbal').length"),
    svgCount: await evalJs("document.querySelectorAll('#view-council svg').length"),
    bodyLen: await evalJs("(window.__txt('#view-council')||'').length"),
  });
  report.views.council.shot = await shot("05-council");

  /* ---- 6. 思维链路 ---- */
  await goto("chain");
  await sleep(1600);                       // 回放动画跑完
  report.views.chain = {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-chain .viewhead')"),
    phases: await evalJs("document.querySelectorAll('#view-chain .tl-phase').length"),
    phaseSums: JSON.parse(await evalJs("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-chain .tl-phase .sum'), function(n){return n.textContent.replace(/\\s+/g,' ').trim()}))")),
    wfSegs: JSON.parse(await evalJs("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-chain .wf-seg'), function(n){return n.textContent.replace(/\\s+/g,' ').trim()}))")),
    wfCap: await evalJs("window.__txt('#view-chain .wf-cap')"),
    recStrip: await evalJs("window.__txt('#view-chain .rec-strip')"),
    zeroSec: await evalJs("((window.__txt('#view-chain')||'').match(/0\\.00s/g)||[]).length"),
    ink: JSON.parse(await evalJs(INK)),
  };
  report.views.chain.shot = await shot("06-chain");
  report.views.chain.listHead = await clickSeg("chain", "列表") && await evalJs("window.__txt('#view-chain .table-wrap thead')");
  report.views.chain.listRows = await evalJs("document.querySelectorAll('#view-chain .table-wrap tbody tr').length");
  report.views.chain.listFirstRow = await evalJs("window.__txt('#view-chain .table-wrap tbody tr')");
  report.views.chain.shotList = await shot("06b-chain-list");
  await clickSeg("chain", "表格");
  report.views.chain.tableHead = await evalJs("window.__txt('#view-chain .table-wrap thead')");
  report.views.chain.tableFirstRow = await evalJs("window.__txt('#view-chain .table-wrap tbody tr')");
  report.views.chain.shotTable = await shot("06c-chain-table");
  await clickSeg("chain", "树");

  /* ---- 7. 交易台账 ---- */
  report.views.ledger = Object.assign(await goto("ledger"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-ledger .viewhead')"),
    rows: await evalJs("document.querySelectorAll('#view-ledger table tbody tr').length"),
    bodyLen: await evalJs("(window.__txt('#view-ledger')||'').length"),
  });
  report.views.ledger.shot = await shot("07-ledger");

  /* ---- 8. 风控与元数据 ---- */
  report.views.risk = Object.assign(await goto("risk"), {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-risk .viewhead')"),
    gateRows: JSON.parse(await evalJs(`JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-risk .gk, #view-risk .gate'), function(n){return n.textContent.replace(/\\s+/g,' ').trim().slice(0,70)}))`)),
    honesty: await evalJs("document.querySelectorAll('#view-risk .hon, #view-risk .hon-row, #view-risk [class*=hon]').length"),
    bodyLen: await evalJs("(window.__txt('#view-risk')||'').length"),
  });
  report.views.risk.shot = await shot("08-risk");

  /* ---- 9. 研究实验室 ---- */
  const labGrid = await (async () => { await goto("lab"); return JSON.parse(await evalJs("JSON.stringify(window.__grid('#view-lab .mheat'))")); })();
  report.views.lab = {
    contractRed: await red(),
    hero: await evalJs("window.__txt('#view-lab .viewhead')"),
    heat: labGrid,
    heatNotes: JSON.parse(await evalJs("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-lab .muted'), function(n){return n.textContent.replace(/\\s+/g,' ').trim().slice(0,220)}))")),
    emptyStates: JSON.parse(await evalJs("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-lab .empty'), function(n){return n.textContent.trim().slice(0,120)}))")),
    ink: JSON.parse(await evalJs(INK)),
    bodyLen: await evalJs("(window.__txt('#view-lab')||'').length"),
  };
  report.views.lab.shot = await shot("09-lab");

  /* ---- 坏记号扫描：9 视图逐个体检 NaN / undefined（真浏览器，jsdom 树里查不出的那类）---- */
  report.badTokens = {};
  for (const v of VIEWS) {
    await goto(v.id); await sleep(700);
    const hits = await evalJs(`JSON.stringify(((window.__txt('#view-${v.id}')||'').match(/.{0,36}(NaN|undefined).{0,36}/g) || []).slice(0, 6))`);
    report.badTokens[v.id] = JSON.parse(hits);
  }

  /* ---- tall pass：1600x2600 视口再截一轮（长视图一屏看得更多）---- */
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 2600, deviceScaleFactor: 1, mobile: false });
  await sleep(900);
  report.tallShots = {};
  for (const id of ["workspace", "execution", "datasrc", "chain", "risk", "lab"]) {
    await goto(id); await sleep(1000);
    report.tallShots[id] = await shot("tall-" + id);
  }
  report.tallLabHeat = JSON.parse(await evalJs("JSON.stringify(window.__grid('#view-lab .mheat'))")).colored;
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });

  /* ---- 汇总 ---- */
  report.consoleAll = H.consoleMsgs;
  report.consoleErrors = H.consoleMsgs.filter(m => m.level === "error" || m.level === "assert");
  report.consoleWarns = H.consoleMsgs.filter(m => m.level === "warning" || m.level === "warn");
  report.exceptions = H.exceptions;
  report.logErrors = H.logEntries.filter(e => e.level === "error");
  report.netFailed = H.netFailed;
  fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify(report, null, 2), "utf8");
  fs.writeFileSync(path.join(OUT, "console_log.txt"), [
    "=== console calls (" + H.consoleMsgs.length + ") ===",
    ...H.consoleMsgs.map(m => "[" + m.level + "] " + m.text),
    "", "=== exceptions (" + H.exceptions.length + ") ===",
    ...H.exceptions.map(e => "[exception] " + e.text + " | " + e.desc + " | " + e.url + ":" + e.line),
    "", "=== Log.entryAdded (" + H.logEntries.length + ") ===",
    ...H.logEntries.map(e => "[" + e.level + "/" + e.source + "] " + e.text + " " + (e.url || "")),
    "", "=== Network.loadingFailed (" + H.netFailed.length + ") ===",
    ...H.netFailed.map(n => "[" + n.type + "] " + n.err),
  ].join("\n"), "utf8");
  say("[done] console errors=" + report.consoleErrors.length + " exceptions=" + report.exceptions.length +
      " logErrors=" + report.logErrors.length + " netFailed=" + report.netFailed.length);
  say("[shots] " + fs.readdirSync(SHOTS).join(", "));
  try { H.ws.close(); } catch (e) {}
  try { H.child.kill(); } catch (e) {}
  await sleep(500);
  process.exit(0);
}




