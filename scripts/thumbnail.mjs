// Marketplace thumbnail (512 x 512) from the lab page: the reindeer with its nose lit, and the sled behind it, on snow at dusk.
// The dev server must be running on 5345.   node scripts/thumbnail.mjs [file]  ->  public/thumbnail.png
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const out=process.argv[2]??join(import.meta.dirname,'..','public','thumbnail.png')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--enable-gpu','--mute-audio']})
const page=await browser.newPage({viewport:{width:512,height:512},deviceScaleFactor:1})
await page.goto('http://127.0.0.1:5345/?lab&wear&bg=snow')
await page.waitForFunction(()=>window.__deer?.shown?.('user-me').meshes>0,null,{timeout:30000})
const step=s=>page.evaluate(async s=>{for(let i=0;i<s*60;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}},s)
await page.evaluate(()=>{const b=window.__deer;b.setTime(5000);b.avatar('user-me',{at:[0,0,0],yaw:0.0});b.avatar('user-a',{at:[60,0,60]});b.eyes?.([0,1.6,40])})
await step(0.3);await page.evaluate(()=>window.__deer.click('body'));await step(1.2)
await page.evaluate(()=>{const b=window.__deer;b.key('KeyR');b.key('KeyN')});await step(2.5)
// back to myself (the key hints go; the sled and the nose stay)
await page.evaluate(()=>{const b=window.__deer;b.key('KeyB');b.avatar('user-me',{at:[60,0,-60]})});await step(1.5)
const h=await page.evaluate(()=>[window.__deer.part('head'),window.__deer.part('loin')])
console.log(JSON.stringify(h))
await page.evaluate(([h,l])=>{const b=window.__deer,f=[h[0]-l[0],h[2]-l[2]],n=Math.hypot(...f);f[0]/=n;f[1]/=n;const s=[f[1],-f[0]]
 const at=(a,c,y)=>[l[0]+f[0]*a+s[0]*c,y,l[2]+f[1]*a+s[1]*c]
 b.view(at(4.0,-3.25,1.65),at(-0.72,0.1,1.02))},h)
await page.evaluate(async()=>{for(let i=0;i<8;i++)await new Promise(r=>requestAnimationFrame(r))})
await page.screenshot({path:out})
await browser.close()
console.log('wrote',out)
