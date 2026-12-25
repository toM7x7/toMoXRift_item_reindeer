// The bells load and play from the item's files: counts what was fetched and decoded, and what played.
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--autoplay-policy=no-user-gesture-required']})
const page=await browser.newPage()
const got=[],bad=[]
page.on('response',r=>{if(/bell-.*\.mp3/.test(r.url()))(r.ok()?got:bad).push(r.url().split('/').pop()+' '+r.status())})
// count what the page plays: every AudioBufferSourceNode started, with its buffer's length
await page.addInitScript(()=>{const s=AudioBufferSourceNode.prototype.start;window.__played=[];AudioBufferSourceNode.prototype.start=function(...a){if(this.buffer)window.__played.push(+this.buffer.duration.toFixed(2));return s.apply(this,a)}})
await page.goto('http://127.0.0.1:5345/?lab')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
await page.waitForTimeout(2500)
// a shake, then walking at a trot
const r=await page.evaluate(async()=>{
 const b=window.__deer
 b.setTime(1000)
 const a=b.actor()
 const h=a.hooks
 const step=async s=>{for(let i=0;i<Math.round(s*60);i++){b.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}}
 window.__played.length=0
 h.onSound('bellShake',1);h.onSound('bellSky',1);h.onSound('bellStep',1)
 await step(0.5)
 return {played:[...window.__played]}
})
console.log(JSON.stringify({fetched:got,failed:bad,...r}))
await browser.close()
process.exit(got.length===6&&!bad.length&&r.played.length>=3?0:1)
