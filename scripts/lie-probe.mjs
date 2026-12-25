// Lying down and getting up, moment by moment: how high the lowest point, the front knees, the hocks and the hooves are (m)
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--enable-gpu','--mute-audio']})
const page=await browser.newPage({viewport:{width:200,height:160}})
await page.goto('http://127.0.0.1:5345/?lab');await page.waitForFunction(()=>window.__deer?.ready?.())
await page.evaluate(()=>window.__deer.setTime(1000))
let bad=0
for(const [m,end] of [['lieDown',2.6],['getUp',2.2]])for(let ta=0;ta<=end+1e-6;ta+=0.15){
 const r=await page.evaluate(async([motion,ta])=>{const b=window.__deer;b.test({motion,ta});for(let i=0;i<2;i++)await new Promise(r=>requestAnimationFrame(r));const y=n=>b.part(n)[1];return {low:['coat','hard'].map(n=>b.lowParts().find(p=>p[0].endsWith(n))?.[1]??9),chest:0,knee:y('canL'),hock:y('metL'),ff:y('fhoofL'),hf:y('hhoofL'),elbow:y('radL')}},[m,ta])
 const f=x=>x.toFixed(3).padStart(7)
 const low=r.low[0];if(low<-0.05||r.knee<0.03||r.hock<0.03)bad++
 console.log(m.padEnd(8),ta.toFixed(2),'coat',f(low),'hard',f(r.low[1]),'elbow',f(r.elbow),'knee',f(r.knee),'fetlock',f(r.ff),'hock',f(r.hock),'fetlockH',f(r.hf),low<-0.05||r.knee<0.03||r.hock<0.03?'  <--':'')
}
console.log(bad?`BAD ${bad}`:'OK');await browser.close()
