// Opens the walk-around page (the official DevEnvironment) and the lab page, and reports page errors and failed requests.
import {chromium} from 'playwright'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--mute-audio','--autoplay-policy=no-user-gesture-required']})
mkdirSync(join(import.meta.dirname,'..','output','capture'),{recursive:true})
let bad=0
for(const q of ['','?lab']){
 const page=await browser.newPage({viewport:{width:1280,height:800}})
 const errors=[]
 page.on('pageerror',e=>errors.push('pageerror '+e))
 page.on('console',m=>{if(m.type()==='error')errors.push('console '+m.text())})
 page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())})
 await page.goto('http://127.0.0.1:5345/'+q)
 await page.waitForTimeout(q?4000:12000)
 const st=await page.evaluate(()=>[...(globalThis.__reindeerDev?.actors?.values()??[])].map(a=>a.motion))
 await page.screenshot({path:join(import.meta.dirname,'..','output','capture','smoke'+(q?'_lab':'_walk')+'.png')})
 console.log(q||'(walk)','reindeer',st,errors.length?errors:'no errors')
 if(!st.length||errors.some(e=>!/favicon/.test(e)))bad++
 await page.close()
}
await browser.close()
process.exit(bad?1:0)
