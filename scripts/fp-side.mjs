// The first-person setup seen from the side: where the camera (the avatar's eyes, a red ball) is against the reindeer.
import {chromium} from 'playwright'
import {join} from 'node:path'
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu']})
const page=await browser.newPage({viewport:{width:800,height:560}})
await page.goto('http://127.0.0.1:5345/?lab&wear')
await page.waitForFunction(()=>window.__deer?.shown?.('user-me')?.meshes>0,null,{timeout:30000})
const step=s=>page.evaluate(async s=>{const n=Math.round(s*60);for(let i=0;i<n;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}},s)
await page.evaluate(()=>{const b=window.__deer;b.setTime(5000);b.eyes([0,1.6,40])});await step(0.3)
await page.evaluate(()=>window.__deer.click('body'));await step(0.6)
await page.evaluate(()=>window.__deer.viewpoint('first-person',true));await step(0.5)
const info=await page.evaluate(async()=>{
 const b=window.__deer
 let feet=null;b.scene.traverse(o=>{if(o.name==='dev-vrm-user-me')feet=o.getWorldPosition(o.position.clone())})
 const eye=b.eye('user-me')
 const cam=[feet.x,feet.y+eye,feet.z]
 b.marker(cam)
 // seen from the side (the avatar faces the way the mannequin looks)
 const yaw=b.bridge().debug().heading
 const sx=Math.cos(yaw),sz=-Math.sin(yaw)
 b.view([cam[0]+sx*2.6,cam[1]-0.2,cam[2]+sz*2.6],[cam[0]-Math.sin(yaw)*0.4,cam[1]-0.45,cam[2]-Math.cos(yaw)*0.4])
 for(let i=0;i<4;i++)await new Promise(r=>requestAnimationFrame(r))
 return {cam,yaw}
})
await page.screenshot({path:join(import.meta.dirname,'..','output','capture','fp-side.png')})
console.log(JSON.stringify(info))
await browser.close()
