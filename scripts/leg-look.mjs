// Close-ups of where the legs meet the body, in daylight (?lab&bg=snow). Output: output/legs/*.png
import {chromium} from 'playwright'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
const OUT=join(import.meta.dirname,'..','output','legs');mkdirSync(OUT,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:640,height:480}})
await page.goto('http://127.0.0.1:5345/?lab&bg=snow')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
const tag=process.argv[2]??'now'
const fr=n=>page.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r))},n)
await page.evaluate(()=>window.__deer.setTime(1000))
const views={side:[[1.6,0.75,0.25],[0,0.8,0.25]],low:[[1.1,0.35,1.2],[0,0.75,0.2]],back:[[0.9,0.6,-1.3],[0,0.8,-0.3]],belly:[[0.6,0.25,0.3],[0,0.75,0.2]]}
const poses={idle:{motion:'idle'}}
for(const [g,v] of [['walk',1.0],['trot',2.6],['gallop',6]]){const p=await page.evaluate(v=>window.__deer.gait(v),v);for(const k of [0,0.25,0.5,0.75])poses[`${g}${k*100}`]={motion:'walk',phase:k,stride:p.stride,trot:p.trot,gallop:p.gallop,step:1}}
poses.lying={motion:'lying',ta:0.5}
for(const [pn,pt] of Object.entries(poses)){
 await page.evaluate(t=>window.__deer.test(t),pt)
 for(const [vn,[p,t]] of Object.entries(views)){
  if(pn!=='idle'&&pn!=='walk25'&&pn!=='trot25'&&pn!=='gallop50'&&pn!=='lying'&&vn!=='side')continue
  await page.evaluate(([p,t])=>window.__deer.view(p,t),[p,t]);await fr(3)
  await page.screenshot({path:join(OUT,`${tag}-${pn}-${vn}.png`)})
 }
}
await browser.close()
