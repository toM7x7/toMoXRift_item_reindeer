// Which functions the longest pictures are made of, after getting on and after bringing the sled out (first time).
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const b=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--mute-audio']}),page=await b.newPage({viewport:{width:1280,height:900}})
await page.goto('http://127.0.0.1:5345/?lab&wear&ride');await page.waitForFunction(()=>window.__deer?.ready?.()&&window.__deer.shown('user-me').meshes>0)
const step=s=>page.evaluate(async s=>{for(let i=0;i<s*60;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}},s)
await page.evaluate(()=>window.__deer.setTime(5000));await step(1)
const c=await page.context().newCDPSession(page);await c.send('Profiler.enable');await c.send('Profiler.setSamplingInterval',{interval:100})
for(const [name,f] of [['get on','window.__deer.click("back")'],['sled','window.__deer.key("KeyR")'],['off','window.__deer.leave()'],['become','window.__deer.click("body")']]){
 await c.send('Profiler.start');await page.evaluate(f);await step(0.7);const {profile:p}=await c.send('Profiler.stop')
 const by=new Map(p.nodes.map(n=>[n.id,n])),up=new Map();for(const n of p.nodes)for(const k of n.children??[])up.set(k,n.id)
 // slices of 16 ms, the busiest one
 let t=0;const S=[];p.samples.forEach((id,i)=>{t+=p.timeDeltas[i]/1000;const k=Math.floor(t/20);const fn=by.get(id).callFrame.functionName;if(!/idle|program/.test(fn)){(S[k]??=[]).push([id,p.timeDeltas[i]/1000])}})
 const busy=S.map((x,i)=>[i,x?x.reduce((a,[,d])=>a+d,0):0]).sort((a,b)=>b[1]-a[1]).slice(0,2)
 for(const [k,ms] of busy){const m=new Map();for(const [id,d] of S[k]){const seen=new Set();for(let x=id;x;x=up.get(x)){const f=by.get(x).callFrame,n=f.functionName+' '+f.url.split('/').pop().split('?')[0];if(!seen.has(n)){seen.add(n);m.set(n,(m.get(n)??0)+d)}}}
  console.log(name,'slice',k,ms.toFixed(1),'ms:',[...m].filter(([n])=>!/^\(root|^ |rAF/.test(n)).sort((a,b)=>b[1]-a[1]).slice(0,26).map(([n,d])=>n+' '+d.toFixed(1)).join(' | '))}
}
await b.close()
