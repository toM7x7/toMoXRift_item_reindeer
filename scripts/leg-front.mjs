// The legs seen straight from the front, the back and from under the belly (?lab&bg=snow): do they cross, do the hooves sit under them
import {chromium} from 'playwright'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
const OUT=join(import.meta.dirname,'..','output','legs');mkdirSync(OUT,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:640,height:640}})
await page.goto('http://127.0.0.1:5345/?lab&bg=snow')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
const tag=process.argv[2]??'now'
const fr=n=>page.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r))},n)
await page.evaluate(()=>window.__deer.setTime(1000))
const views={front:[[0,0.55,2.4],[0,0.55,0]],back:[[0,0.55,-2.4],[0,0.55,0]],under:[[0.02,-0.6,0.01],[0,0.6,0]],frontlow:[[0,0.15,1.6],[0,0.5,0.3]]}
await page.evaluate(t=>window.__deer.test(t),{motion:'idle'})
for(const [vn,[p,t]] of Object.entries(views)){
 await page.evaluate(([p,t])=>window.__deer.view(p,t),[p,t]);await fr(3)
 await page.screenshot({path:join(OUT,`${tag}-${vn}.png`)})
}
await browser.close()
