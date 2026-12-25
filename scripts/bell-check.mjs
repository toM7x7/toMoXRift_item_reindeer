// How far the collar bells swing in each motion, and which jingles sound (living on its own for a while).
// Usage: node scripts/bell-check.mjs [seconds] [start-time]
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:480,height:360}})
await page.goto('http://127.0.0.1:5345/?lab')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
const secs=+(process.argv[2]??60),start=+(process.argv[3]??5000),tune=JSON.parse(process.argv[4]??'{}')
const out=await page.evaluate(async([secs,start,tune])=>{
 const d=window.__deer,a=d.actor()
 Object.assign(d.bellTune,tune)
 const snd=[];a.bells.sound=(n,g)=>snd.push([a.motion,n,+g.toFixed(2),a.bells.lastJingle])
 d.setTime(start)
 const rows={}
 for(let i=0;i<60*secs;i++){
  d.advance(1/60);await new Promise(r=>requestAnimationFrame(r))
  const m=a.motion,s=a.bells.swing,r=rows[m]??(rows[m]={n:0,sum:0,max:0});r.n++;r.sum+=s;r.max=Math.max(r.max,s)
 }
 for(const k in rows){rows[k]={sec:+(rows[k].n/60).toFixed(1),mean:+(rows[k].sum/rows[k].n).toFixed(3),max:+rows[k].max.toFixed(3)}}
 const by={},speeds={};for(const [m,n,,v] of snd){by[m+':'+n]=(by[m+':'+n]??0)+1;(speeds[m]??=[]).push(v)}
 for(const k in speeds){const v=speeds[k].sort((x,y)=>x-y);speeds[k]=[v[0],v[Math.floor(v.length/2)],v[v.length-1]].map(x=>+x.toFixed(1))}
 return {rows,jingles:snd.length,by,speeds}
},[secs,start,tune])
console.log(JSON.stringify(out,null,1))
await browser.close()
