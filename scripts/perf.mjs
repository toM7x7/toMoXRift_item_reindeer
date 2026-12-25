// What the reindeer costs: draw calls, triangles, time per picture, and which functions take the time each frame.
// Usage: node scripts/perf.mjs [label]     (dev server on 5345)   -> output/perf-<label>.json, output/hitmap-<label>-*.png
import {chromium} from 'playwright'
import {writeFileSync,mkdirSync} from 'node:fs'
import {join} from 'node:path'
const label=process.argv[2]??'now',OUT=join(import.meta.dirname,'..','output')
mkdirSync(OUT,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--mute-audio']})
const page=await browser.newPage({viewport:{width:1280,height:900}})
await page.goto((process.env.DEER_BASE??'http://127.0.0.1:5345/')+'?lab&wear&ride')
await page.waitForFunction(()=>window.__deer?.ready?.()&&window.__deer.shown('user-me').meshes>0,null,{timeout:30000})
const D=(f,a)=>page.evaluate(f,a)
const step=s=>D(async s=>{for(let i=0;i<s*60;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}},s)
await D(()=>{window.__deer.setTime(5000);window.__deer.eyes([0,1.6,40])});await step(0.6)
const out={}
// the longest picture after each thing is done for the first time, on a processor 4 times slower than this one
if(process.argv[3]==='hitch'){
 const c=await page.context().newCDPSession(page);await c.send('Emulation.setCPUThrottlingRate',{rate:4})
 const worst=async(name,f)=>{out[name]=await D(async f=>{const n=[],w=async k=>{let last=performance.now();for(let i=0;i<k;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r));const t=performance.now();n.push(t-last);last=t}};await w(20);n.length=0;(0,eval)(f);await w(80);n.sort((a,b)=>b-a);return {worst:n.slice(0,3).map(x=>Math.round(x)),usual:Math.round(n[40])}},f)}
 await worst('nothing','0');await worst('get on','window.__deer.click("back")');await worst('sled out (first time)','window.__deer.key("KeyR")')
 await worst('get off','window.__deer.leave()');await worst('become it','window.__deer.click("body")');await worst('back again','window.__deer.key("KeyB")');await worst('become it again','window.__deer.click("body")')
 for(const [k,v] of Object.entries(out))console.log(k,JSON.stringify(v))
 writeFileSync(join(OUT,`hitch-${label}.json`),JSON.stringify(out,null,1));await browser.close();process.exit(0)
}
const cdp=await page.context().newCDPSession(page);await cdp.send('Profiler.enable');await cdp.send('Profiler.setSamplingInterval',{interval:200})
async function profile(name){
 await cdp.send('Profiler.start');await step(3);const {profile:p}=await cdp.send('Profiler.stop')
 const self=new Map(),dt=p.timeDeltas,by=new Map(p.nodes.map(n=>[n.id,n])),parent=new Map()
 for(const n of p.nodes)for(const c of n.children??[])parent.set(c,n.id)
 const total=new Map();let all=0
 p.samples.forEach((id,i)=>{const d=dt[i]/1000;all+=d
  const n=by.get(id),k=n.callFrame.functionName+' '+n.callFrame.url.split('/').pop().split('?')[0]
  self.set(k,(self.get(k)??0)+d)
  const seen=new Set();for(let x=id;x;x=parent.get(x)){const c=by.get(x).callFrame;if(!/\/src\//.test(c.url))continue;const kk=c.functionName+' '+c.url.split('/').pop().split('?')[0];if(!seen.has(kk)){seen.add(kk);total.set(kk,(total.get(kk)??0)+d)}}})
 const top=m=>[...m].sort((a,b)=>b[1]-a[1]).slice(0,14).map(([k,v])=>[k,+(v/180).toFixed(3)])
 out[name]={...out[name],itemMsPerFrame:top(total)}
}
async function cost(name){
 out[name]=await D(()=>{const b=window.__deer,w=b.drawCost(60);b.hideItem(true);const o=b.drawCost(60);b.hideItem(false);return {calls:w.calls-o.calls,tris:w.tris-o.tris,ms:+(w.ms-o.ms).toFixed(3),sceneMs:+o.ms.toFixed(3)}})
}
const near=async(d=3.2)=>{const p=(await D(()=>window.__deer.ride())).at;await D(([p,t])=>window.__deer.view(p,t),[[p[0]+d,p[1]+1.6,p[2]+d*0.6],[p[0],p[1]+0.9,p[2]]]);await step(0.1)}
await near();await cost('alone');await profile('alone')
await D(()=>window.__deer.view([0,1.6,8],[0,1.6,40]));await step(0.1);await cost('alone, behind the camera')
await D(()=>window.__deer.click('back'));await step(0.4);await D(()=>window.__deer.key('KeyR'));await step(1.5);await near();await cost('ridden + sled')
await D(()=>window.__deer.input(1,0.6,true));await profile('ridden + sled');await D(()=>window.__deer.input(0,0))
await step(1.5);await D(()=>window.__deer.leave());await step(1)
await D(()=>window.__deer.crowd(12));await step(0.1);out['looking for bones, 12 more people (ms a time)']=await D(()=>window.__deer.scanCost());await D(()=>window.__deer.crowd(0))
console.log('at',JSON.stringify(await D(()=>window.__deer.ride())))
// the map of what can be pressed: after somebody has ridden, with the sled out
const maps=async(name,from)=>{
 const r=await D(()=>window.__deer.ride()),mid=[(r.at[0]+r.sled.x)/2,0.8,(r.at[2]+r.sled.z)/2],s=Math.sin(r.yaw),c=Math.cos(r.yaw)
 await D(([p,t])=>window.__deer.view(p,t),[[mid[0]+from[0]*c+from[2]*s,from[1],mid[2]-from[0]*s+from[2]*c],mid]);await step(0.05)
 const [W,H]=[128,90],m=await D(([w,h])=>window.__deer.hitMap(w,h),[W,H]),count={}
 for(const x of m){const k=x.replace(/^.*:(?=\w+$)/,'');count[k||'none']=(count[k||'none']??0)+1}
 await page.screenshot({path:join(OUT,`hitmap-${label}-${name}.png`)});writeFileSync(join(OUT,`hitmap-${label}-${name}.json`),JSON.stringify({w:W,h:H,m}))
 out['press '+name]=count
}
await maps('side',[3.6,1.6,0]);await maps('rear',[1.4,1.6,-4]);await maps('front',[1.4,1.6,4])
writeFileSync(join(OUT,`perf-${label}.json`),JSON.stringify(out,null,1))
for(const [k,v] of Object.entries(out))console.log(k,JSON.stringify(v))
await browser.close()
