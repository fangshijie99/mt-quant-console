/* cdp_probe.js — 定向复核（真浏览器）：热力图着色格 / 表头日期 / 执行台 canvas 与 R 柱 / 「0.0s」出处 */
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const EDGE = "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";
const PORT = 9334, OUT = __dirname;
const sleep = ms => new Promise(r => setTimeout(r, ms));
class CDP {
  constructor(ws) {
    this.ws = ws; this.id = 0; this.pending = new Map(); this.listeners = [];
    ws.addEventListener("message", ev => {
      let m; try { m = JSON.parse(ev.data); } catch (e) { return; }
      if (m.id != null && this.pending.has(m.id)) {
        const { res, rej } = this.pending.get(m.id); this.pending.delete(m.id);
        if (m.error) rej(new Error(JSON.stringify(m.error))); else res(m.result);
      } else if (m.method) this.listeners.forEach(fn => fn(m));
    });
  }
  send(method, params) {
    const id = ++this.id;
    return new Promise((res, rej) => {
      this.pending.set(id, { res, rej });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); rej(new Error("timeout " + method)); } }, 30000);
    });
  }
  on(fn) { this.listeners.push(fn); }
}
async function waitHttp(url, tries = 80) {
  for (let i = 0; i < tries; i++) { try { const r = await fetch(url); if (r.ok) return await r.json(); } catch (e) {} await sleep(250); }
  throw new Error("not ready " + url);
}
const HEATCOL = `JSON.stringify((function(){var g=document.querySelector('#view-lab .mheat');var kids=Array.prototype.slice.call(g.children);
  var cols=getComputedStyle(g).gridTemplateColumns.split(' ').length;var hist={};var colors=[];
  kids.forEach(function(c,i){ if(c.style.background){ var col=i%cols; hist['col'+col]=(hist['col'+col]||0)+1; colors.push({col:col,bg:c.style.background,title:(c.title||'').slice(0,70)}); } });
  var hdrs=kids.filter(function(c){return c.classList.contains('h')&&c.textContent.trim();}).map(function(c){return c.textContent.trim()});
  var labs=kids.filter(function(c){return c.classList.contains('y')}).map(function(c){return c.textContent.trim()});
  return {cols:cols, hist:hist, colors:colors, dateHeaders:hdrs, labelCount:labs.length, labels:labs, total:kids.length};})())`;
const P = {
  lab: {
    heat_cells_total: "document.querySelectorAll('#view-lab .mheat > div.c').length",
    heat_inline_colored: "document.querySelectorAll('#view-lab .mheat > div.c[style*=background]').length",
    heat_col_hist: HEATCOL,
    head: "window.__txt('#view-lab .viewhead')",
  },
  execution: {
    canvases: `JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution canvas'), function(c){var r=c.getBoundingClientRect();
      return {w:c.width,h:c.height,cssW:Math.round(r.width),cssH:Math.round(r.height),cls:c.className,parent:(c.parentElement||{}).className};}))`,
    rstrip_count: "document.querySelectorAll('#view-execution .rstrip > *').length",
    rstrip_first: `JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution .rstrip > *'), function(n){return {tag:n.tagName,cls:n.className,title:(n.getAttribute('title')||'').slice(0,50)}}).slice(0,4))`,
    empties: `JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-execution .empty'), function(n){return n.textContent.trim().slice(0,90)}))`,
    worst_note: "window.__txt('#view-execution .muted')",
  },
  chain: {
    secs: `JSON.stringify((function(){
      var out=[];
      Array.prototype.forEach.call(document.querySelectorAll('#view-chain *'), function(n){
        var t=(n.textContent||'').trim();
        if(n.children.length===0 && /^[0-9.]+s$/.test(t)) out.push({cls:n.className,txt:t,parent:(n.parentElement||{}).className});
      });
      return out.slice(0,8);
    })())`,
    hero: "window.__txt('#view-chain .viewhead')",
    phase_durs: `JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#view-chain .tl-phase .sum'), function(n){return n.textContent.trim()}))`,
  },
};

(async () => {
  const edgeLog = fs.openSync(path.join(OUT, "edge_probe.log"), "w");
  const child = spawn(EDGE, ["--headless=new", "--remote-debugging-port=" + PORT,
    "--user-data-dir=" + path.join(OUT, "edge-profile-probe"),
    "--no-first-run", "--no-default-browser-check", "--window-size=1600,1000", "about:blank"],
    { stdio: ["ignore", edgeLog, edgeLog] });
  const ver = await waitHttp("http://127.0.0.1:" + PORT + "/json/version");
  console.log("[cdp] " + ver.Browser);
  const tgt = await (await fetch("http://127.0.0.1:" + PORT + "/json/new?about:blank", { method: "PUT" })).json();
  const ws = new WebSocket(tgt.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.addEventListener("open", res); ws.addEventListener("error", () => rej(new Error("ws"))); });
  const cdp = new CDP(ws);
  await cdp.send("Runtime.enable"); await cdp.send("Page.enable");
  await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  const ev = async (expr) => {
    const r = await cdp.send("Runtime.evaluate", { expression: expr, returnByValue: true });
    if (r.exceptionDetails) return "ERR: " + r.exceptionDetails.text + " " + ((r.exceptionDetails.exception || {}).description || "");
    return r.result.value;
  };
  await cdp.send("Page.navigate", { url: "http://127.0.0.1:8788/" });
  for (let i = 0; i < 100; i++) { if (await ev("document.readyState") === "complete") break; await sleep(100); }
  for (let i = 0; i < 100; i++) { if (await ev("(window.BUNDLE&&window.BUNDLE.days||[]).length>0")) break; await sleep(100); }
  await sleep(900);
  const res = {};
  for (const view of Object.keys(P)) {
    await ev(`document.querySelector('.rail .item[data-v="${view}"]').click()`);
    await sleep(view === "chain" ? 2000 : 1000);
    res[view] = {};
    for (const [k, expr] of Object.entries(P[view])) {
      let v = await ev(expr);
      try { v = JSON.parse(v); } catch (e) {}
      res[view][k] = v;
    }
  }
  fs.writeFileSync(path.join(OUT, "probe.json"), JSON.stringify(res, null, 2), "utf8");
  console.log(JSON.stringify(res, null, 1));
  try { ws.close(); } catch (e) {}
  try { child.kill(); } catch (e) {}
  await sleep(300);
  process.exit(0);
})().catch(e => { console.error("[FATAL] " + e.stack); process.exit(1); });

