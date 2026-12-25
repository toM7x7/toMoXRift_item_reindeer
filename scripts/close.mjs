// Close looks at the standing reindeer: node scripts/close.mjs <tag>  -> output/close-<tag>.png
import {chromium} from 'playwright'
import {join} from 'node:path'
import {execFileSync} from 'node:child_process'
const O=join(import.meta.dirname,'..','output'),exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--enable-gpu','--mute-audio']})
const page=await browser.newPage({viewport:{width:640,height:480}})
await page.goto('http://127.0.0.1:5345/?lab');await page.waitForFunction(()=>window.__deer?.ready?.())
await page.evaluate(()=>{window.__deer.setTime(1000);window.__deer.test({motion:'idle'})})
const V={rump:[[0.7,1.45,-1.2],[0,1.05,-0.45]],rumptop:[[0.15,1.9,-1.0],[0,1.1,-0.4]],withers:[[0.9,1.6,0.6],[0.05,1.1,0.3]],shoulder:[[1.2,1.1,0.5],[0.1,0.95,0.3]],crown:[[0.55,1.75,1.5],[0,1.35,0.85]],face:[[0.9,1.3,1.3],[0,1.2,0.95]],
 nose:[[0.35,1.25,1.7],[0,1.12,1.05]],antlers:[[0.2,1.9,3.0],[0,1.75,0.8]],legs:[[1.1,0.4,0.9],[0,0.35,0]]}
const fs=[]
for(const [n,[p,t]] of Object.entries(V)){
 if(n==='nose')await page.evaluate(()=>{window.__deer.scene.traverse(()=>{});for(let i=0;i<90;i++)window.__deer.noseOn?.(true)})
 await page.evaluate(([p,t])=>window.__deer.view(p,t),[p,t]);await page.evaluate(async()=>{for(let i=0;i<4;i++)await new Promise(r=>requestAnimationFrame(r))})
 const f=join(O,'pose','_c'+n+'.png');await page.screenshot({path:f});fs.push(f)
 if(n==='nose')await page.evaluate(()=>window.__deer.noseOn?.(false))
}
await browser.close()
execFileSync('python',['-c',`import sys
from PIL import Image
f=sys.argv[2:];s=Image.new('RGB',(1920,1440))
for i,x in enumerate(f):s.paste(Image.open(x).convert('RGB'),((i%3)*640,(i//3)*480))
s.save(sys.argv[1])`,join(O,`close-${process.argv[2]??'now'}.png`),...fs])
