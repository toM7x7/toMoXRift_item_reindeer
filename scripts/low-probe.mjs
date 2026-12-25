// Which part goes lowest in a held pose (lab): the lowest point of each mesh under the reindeer.
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11']})
const page=await browser.newPage({viewport:{width:320,height:240}})
await page.goto((process.env.DEER_BASE??'http://127.0.0.1:5345/')+'?lab')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
const test=JSON.parse(process.argv[2]??'{"motion":"lying","ta":0.5}')
await page.evaluate(t=>window.__deer.test(t),test)
await page.evaluate(async()=>{for(let i=0;i<4;i++)await new Promise(r=>requestAnimationFrame(r))})
const out=await page.evaluate(()=>window.__deer.lowParts())
console.log(JSON.stringify(out,null,1))
await browser.close()
