const https=require("https"),fs=require("fs");
function get(url){return new Promise((res,rej)=>{const attempt=(left)=>{const req=https.get(url,{headers:{Referer:"https://gu.qq.com/"},timeout:15000},r=>{let b="";r.on("data",d=>b+=d);r.on("end",()=>{if(r.statusCode!==200){if(left>0)return attempt(left-1);rej(new Error("status "+r.statusCode));}else res(b);});});req.on("timeout",()=>{req.destroy();if(left>0)attempt(left-1);else rej(new Error("timeout 15s"));});req.on("error",e=>{if(left>0)attempt(left-1);else rej(e);});};attempt(1);});} // R9-A3硬边界(同update.js)
async function kline(code,fq){
  const S="2013-01-01"; let end=new Date().toISOString().slice(0,10); const all=[]; // R9-A6补齐(2026-09-27): end动态, 不再钉死旧日期
  for(let g=0;g<12;g++){
    const u=`https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${code},day,${S},${end},800,${fq}`;
    const j=JSON.parse(await get(u)); const d=(j.data||{})[code]||{}; const rows=d[fq==="qfq"?"qfqday":"day"]||[];
    if(!rows.length)break;
    all.unshift(...rows);
    const first=rows[0][0]; if(first<=S)break;
    end=new Date(Date.parse(first)-86400000).toISOString().slice(0,10);
    if(rows.length<800)break;
  }
  const seen=new Set(),out=[];
  for(const r of all){ if(seen.has(r[0]))continue; seen.add(r[0]); out.push(r); }
  out.sort((a,b)=>a[0]<b[0]?-1:1);
  return out;
}
(async()=>{
  const list=[["sh510300","qfq"],["sh510300",""],["sh000300",""],["sz159915","qfq"],["sh511010","qfq"],["sh518880","qfq"],["sh510500","qfq"],["sh510500",""]]; // R9-A6补齐: 与update SERIES同8键(含sh510500_raw)
  const store={};
  for(const [c,fq] of list){
    const rows=await kline(c,fq);
    const k=c+(fq?"_qfq":"_raw");
    store[k]=rows.map(r=>({d:r[0],o:+r[1],c:+r[2],h:+r[3],l:+r[4],v:+r[5]}));
    console.log(k,rows.length,rows.length?rows[0][0]+" .. "+rows[rows.length-1][0]:"EMPTY");
  }
  fs.writeFileSync("real.json.tmp",JSON.stringify(store)); fs.renameSync("real.json.tmp","real.json"); // R9-A6原子化保留(2026-09-28 用户圈原子化保留): 全量重建仍保留为逃生门, 但落盘原子防半截文件
  console.log("bytes",fs.statSync("real.json").size);
})();
