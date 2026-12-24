import test from "node:test";
import assert from "node:assert/strict";
import {mkdtempSync,writeFileSync,readFileSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {spawnSync} from "node:child_process";
const root="http://127.0.0.1:8976";
const pairs=[["home","/"],...["repair","cleaning","installation","commercial"].map(s=>[s,"/services/"+(s==="commercial"?"commercial-ac":"ac-"+s)+"/"]),...["repair","cleaning","installation","commercial"].map(s=>["lp-"+s,"/lp/"+(s==="commercial"?"commercial-ac":"ac-"+s)+"/"])];
function fixture(fn,check) {
 const dir=mkdtempSync(join(tmpdir(),"wp06-fixture-"));
 try {
  for(const [slug,path] of pairs)for(let n=1;n<=3;n++){
   const id=slug+"-"+n+".json";
   const a={requestedUrl:root+path,finalDisplayedUrl:root+path,audits:{"largest-contentful-paint":{numericValue:[2400,2500,2600][n-1]},"cumulative-layout-shift":{numericValue:.1},"total-blocking-time":{numericValue:10000}}};
   const result=fn(id,a);
   if(result)writeFileSync(join(dir,id),JSON.stringify(result));
  }
  const result=spawnSync(process.execPath,["scripts/wp06-lighthouse-summarize.mjs",dir],{encoding:"utf8",env:{...process.env,WP06_MODE:"candidate",WP06_RUNS:"3"}});
  check(result,dir);
 }finally{rmSync(dir,{recursive:true,force:true});}
}
test("27 exact reports, median boundary passes, TBT informational",( )=>fixture((_,a)=>a,(r,d)=>{assert.equal(r.status,0,r.stderr);const s=JSON.parse(readFileSync(join(d,"summary.json")));assert.equal(s.pages.length,9);assert.equal(s.pass,true);}));
test("unrounded LCP and CLS fail just over boundaries",()=>fixture((_,a)=>{a.audits["largest-contentful-paint"].numericValue=2500.01;a.audits["cumulative-layout-shift"].numericValue=.10001;return a;},(r,d)=>{assert.equal(r.status,0);assert.equal(JSON.parse(readFileSync(join(d,"summary.json"))).pass,false);}));
test("wrong origin, invalid metric and missing run rejected",()=>{for(const transform of [(id,a)=>{a.finalDisplayedUrl="https://www.xusen.pro/";return a;},(id,a)=>{delete a.audits["total-blocking-time"];return a;},(id,a)=>id==="home-1.json"?null:a])fixture(transform,r=>assert.notEqual(r.status,0));});
