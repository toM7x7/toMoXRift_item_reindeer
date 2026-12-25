// One motion at given moments from 8 sides (output/pose/<tag>.png is one sheet): node scripts/pose-look.mjs <tag> '<json test>' ['<json test>' ...]
import {chromium} from 'playwright'
import {join} from 'node:path'
import {mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
const OUT=join(import.meta.dirname,'..','output','pose');mkdirSync(OUT,{recursive:true})
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--mute-audio']})
const page=await browser.newPage({viewport:{width:480,height:380}})
await page.goto('http://127.0.0.1:5345/?lab&bg=snow')
await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
const [tag,...tests]=process.argv.slice(2)
const fr=n=>page.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r))},n)
await page.evaluate(()=>window.__deer.setTime(1000))
const H=0.45,D=2.7,t=[0,0.42,0.05]
const views=[[D,H+0.2,0.05],[D*0.7,H+0.5,D*0.75],[0.05,H,D],[-D*0.7,H+0.5,D*0.75],[-D,H+0.2,0.05],[-D*0.6,H+0.5,-D*0.8],[0.05,H+0.2,-D],[1.1,0.28,1.5]]
const files=[]
for(const [i,s] of tests.entries()){
 await page.evaluate(t=>window.__deer.test(t),JSON.parse(s))
 for(const [k,p] of views.entries()){
  await page.evaluate(([p,t])=>window.__deer.view(p,t),[p,k===7?[0,0.25,0]:t]);await fr(3)
  const f=join(OUT,`_${tag}-${i}-${k}.png`);await page.screenshot({path:f});files.push(f)
 }
}
await browser.close()
execFileSync('python',['-c',`import sys
from PIL import Image
fs=sys.argv[2:]
W,H=480,380
im=Image.new('RGB',(W*4,H*((len(fs)+3)//4)))
for i,f in enumerate(fs): im.paste(Image.open(f).convert('RGB'),((i%4)*W,(i//4)*H))
im.save(sys.argv[1])`,join(OUT,tag+'.png'),...files])
