// Screenshots and checks on the lab page (?lab) with GPU Chrome. The dev server must be running on 5345.
// Usage: node scripts/capture.mjs [scenario ...]     (default: all)
// Afterwards `python scripts/sheets.py` puts each group of frames on one sheet (output/sheet-*.png).
import {chromium} from 'playwright'
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'

const BASE=process.env.DEER_BASE??'http://127.0.0.1:5345/'
const ROOT=join(import.meta.dirname,'..')
const OUT=join(ROOT,'output','capture')
const exe=join(process.env.LOCALAPPDATA??'','ms-playwright','chromium-1243','chrome-win64','chrome.exe')
mkdirSync(OUT,{recursive:true})
const browser=await chromium.launch({executablePath:exe,args:['--use-angle=d3d11','--ignore-gpu-blocklist','--enable-gpu','--mute-audio','--autoplay-policy=no-user-gesture-required']})
const results={},errors=[]
const check=(name,ok,detail)=>{results[name]={ok:!!ok,detail};console.log(ok?'PASS':'FAIL',name,detail===undefined?'':JSON.stringify(detail).slice(0,600))}

export async function open(query='lab',size={width:720,height:540}){
 const page=await browser.newPage({viewport:size})
 page.on('pageerror',e=>errors.push(String(e)))
 page.on('console',m=>{if(m.type()==='error'||(m.type()==='warning'&&/reindeer|THREE/.test(m.text())&&!/deprecated/.test(m.text())))errors.push(m.text())})
 await page.goto(BASE+'?'+query)
 await page.waitForFunction(()=>window.__deer?.ready?.(),null,{timeout:30000})
 await page.waitForTimeout(300)
 return page
}
const frames=(page,n=2)=>page.evaluate(async n=>{for(let i=0;i<n;i++)await new Promise(r=>requestAnimationFrame(r))},n)
const setTime=(page,t)=>page.evaluate(t=>window.__deer.setTime(t),t)
const step=(page,s)=>page.evaluate(async s=>{
 const n=Math.round(s*60)
 for(let i=0;i<n;i++){window.__deer.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}
 await new Promise(r=>requestAnimationFrame(r))
},s)
const fast=(page,s)=>page.evaluate(async s=>{
 const n=Math.max(1,Math.round(s*20))
 for(let i=0;i<n;i++){window.__deer.advance(s/n);await new Promise(r=>requestAnimationFrame(r))}
 await new Promise(r=>requestAnimationFrame(r))
},s)
const report=page=>page.evaluate(()=>window.__deer.report())
const view=(page,p,t)=>page.evaluate(([p,t])=>window.__deer.view(p,t),[p,t])
const test=(page,t)=>page.evaluate(t=>window.__deer.test(t),t)
const shot=async(page,name)=>{await frames(page,2);await page.screenshot({path:join(OUT,name+'.png')})}
async function rideLab(){
 const page=await open('lab&wear&ride',{width:640,height:460})
 await page.waitForFunction(()=>window.__deer.shown('user-me').meshes>0&&window.__deer.shown('user-a').meshes>0,null,{timeout:30000})
 await setTime(page,5000);await page.evaluate(()=>window.__deer.eyes([0,1.6,40]));await step(page,0.5)
 return page
}
const ROUND=(h,d,y)=>[['side',[d,h,0.05],[0,y,0.05]],['threeq',[d*0.7,h+0.2,d*0.75],[0,y,0.1]],['front',[0.05,h,d],[0,y,0]],['backq',[-d*0.6,h+0.5,-d*0.8],[0,y,0]],['top',[0.01,h+d,0.05],[0,y-0.2,0.05]],['rside',[-d,h,0.05],[0,y,0.05]]]

const scenarios={
 /** standing still, from all round, and close on the head */
 async shape(){
  const page=await open('lab',{width:720,height:540})
  await setTime(page,1000)
  await test(page,{motion:'idle'})
  for(const [name,p,t] of ROUND(1.1,4.2,0.95)){await view(page,p,t);await shot(page,`shape-${name}`)}
  await view(page,[1.0,1.55,1.9],[0,1.35,0.95]);await shot(page,'face-threeq')
  await view(page,[1.25,1.35,1.0],[0,1.3,0.95]);await shot(page,'face-side')
  await view(page,[0.05,1.45,2.3],[0,1.3,0.9]);await shot(page,'face-front')
  await view(page,[0.9,0.35,0.9],[0,0.15,0.4]);await shot(page,'face-hooves')
  const r=await report(page)
  check('shape: about 1.15 m at the withers and on the ground',Math.abs(r.min[1])<0.02&&r.max[1]>1.7&&r.max[1]<2.3,{min:r.min[1],max:r.max[1]})
  await page.close()
 },
 /** one stride of each gait, from the side (compare making/refs/motion_walk.png, motion_trot.png, motion_gallop.png) */
 async gaits(){
  const page=await open('lab',{width:560,height:400})
  await setTime(page,1000)
  for(const [g,v] of [['walk',1.0],['trot',3.0],['gallop',6.0]]){
   const plan=await page.evaluate(v=>window.__deer.gait(v),v)
   let low=0,high=-1
   for(let k=0;k<8;k++){
    await test(page,{motion:'walk',phase:k/8,stride:plan.stride,trot:plan.trot,gallop:plan.gallop,step:1})
    await view(page,[4.0,1.0,0.1],[0,0.85,0.1]);await shot(page,`gait-${g}-${k}`)
   }
   for(let k=0;k<24;k++){await test(page,{motion:'walk',phase:k/24,stride:plan.stride,trot:plan.trot,gallop:plan.gallop,step:1});await frames(page,2);const r=await report(page);low=Math.min(low,r.min[1]);high=Math.max(high,r.min[1])}
   check(`gaits: ${g} stays on the ground`,low>-0.03,{low,high})
  }
  await page.close()
 },

 /** what it does on its own, each stopped part-way (compare making/refs/motion_graze.png, motion_lie.png, motion_idle.png) */
 async acts(){
  const page=await open('lab',{width:560,height:420})
  await setTime(page,1000)
  const cam=[[3.4,1.3,2.4],[0,0.75,0.2]]
  const list=[['graze_paw',{motion:'graze',ta:1.75}],['graze_eat',{motion:'graze',ta:5}],['graze_chew',{motion:'graze',ta:9.2}],
   ['lie_kneel',{motion:'lieDown',ta:1.3}],['lie_down',{motion:'lying',ta:0.5}],['lie_look',{motion:'lying',ta:0.5,set:{n1Yaw:1.0,n2Yaw:0.6,hYaw:0.5,n1Pitch:0.25,hPitch:0.2,hRoll:0.25}}],
   ['getup_half',{motion:'getUp',ta:1.0}],['shake',{motion:'shake',ta:0.65}],['skyrun',{motion:'skyrun',phase:0.3,stride:0.8}],
   ['greet',{motion:'greet',ta:0.7}],['look_left',{motion:'idle',gazeYaw:1.0,gazePitch:-0.1}],['trot_face',{motion:'walk',phase:0.3,stride:1.6,trot:1,gallop:0,step:1}]]
  for(const [k,[name,t]] of list.entries()){
   await test(page,t)
   if(name==='trot_face')await view(page,[1.4,1.55,1.7],[0,1.3,0.9]);else await view(page,...cam)
   await shot(page,`act-${String(k).padStart(2,'0')}_${name}`)
  }
  await test(page,{motion:'lying',ta:0.5});await frames(page,2)
  const r=await report(page)
  check('acts: lying, the body rests on the ground',r.min[1]>-0.04&&r.pose.by<-0.4,{min:r.min[1],by:r.pose.by})
  await page.close()
 },

 /** becoming it (?lab&wear): the stand, walking at different paces, keys, a jump, first person, stepping out */
 async wear(){
  const page=await open('lab&wear',{width:600,height:440})
  await page.waitForFunction(()=>window.__deer.shown('user-me').meshes>0&&window.__deer.shown('user-a').meshes>0,null,{timeout:30000})
  await setTime(page,5000)
  await page.evaluate(()=>window.__deer.eyes([0,1.6,40]))
  await step(page,0.5)
  const B=()=>page.evaluate(()=>window.__deer.bridge().debug())
  const key=code=>page.evaluate(c=>window.__deer.key(c),code)
  const avatar=(id,o)=>page.evaluate(([id,o])=>window.__deer.avatar(id,o),[id,o])
  const feet=()=>page.evaluate(()=>{let p=null;window.__deer.scene.traverse(o=>{if(o.name==='dev-vrm-user-me')p=o.getWorldPosition(o.position.clone()).toArray()});return p})
  const r2=x=>Math.round(x*100)/100
  check('wear: aiming at it says what a click does; no stand on the floor',await page.evaluate(()=>window.__deer.text('body'))==='トナカイになる'&&await page.evaluate(()=>window.__deer.text('stand'))===null)
  check('wear: aiming at the saddle says ride',await page.evaluate(()=>window.__deer.text('back'))==='背中に乗る')
  check('wear: a key does nothing before I become it',await key('KeyR')===false)
  await page.evaluate(()=>window.__deer.click('body'))
  await step(page,0.6)
  let d=await B()
  check('wear: clicking the stand makes me the reindeer (my avatar hidden while it is drawn)',d.status==='worn'&&d.hidden>0&&(await page.evaluate(()=>window.__deer.shown('user-me'))).visible>0,{status:d.status,hidden:d.hidden})
  const hint=await page.evaluate(()=>window.__deer.hintText())
  check('wear: the hint shows B, R and N, nothing about crouching or snow; it cannot be pressed while I am it',/B戻る/.test(hint)&&/Rソリ/.test(hint)&&/N赤い鼻/.test(hint)&&!/伏せ|雪/.test(hint)&&await page.evaluate(()=>window.__deer.text('body'))===null,hint)
  check('wear: standing still, it stands',d.motion==='idle',{motion:d.motion})
  // walking at a few paces: the gait follows
  for(const [v,want,name] of [[1.2,'walk','walk'],[3.2,'trot','trot'],[6,'gallop','gallop']]){
   await avatar('user-me',{at:[-5,0,3.2],walk:[0,0]});await step(page,0.6)
   await avatar('user-me',{walk:[v,0]});await step(page,1.6)
   d=await B()
   const a=await page.evaluate(()=>{const a=window.__deer.actor();return {trot:a.ctx.trot,gallop:a.ctx.gallop,phase:a.ctx.phase}})
   const ok=d.motion==='walk'&&Math.abs(d.speed-v)<0.25&&Math.abs(d.heading-Math.PI/2)<0.2&&(want==='walk'?a.trot<0.2:want==='trot'?a.trot>0.8&&a.gallop<0.2:a.gallop>0.8)
   check(`wear: I go at ${v} m/s, it ${name}s the way I go`,ok,{motion:d.motion,speed:r2(d.speed),heading:r2(d.heading),trot:r2(a.trot),gallop:r2(a.gallop)})
   const f=await feet()
   for(let k=0;k<6;k++){await page.evaluate(([f])=>{},[f]);const g=await feet();await view(page,[g[0],1.0,g[2]+4.2],[g[0],0.85,g[2]]);await step(page,1/20);await shot(page,`wear-${name}-${k}`)}
   await avatar('user-me',{walk:[0,0]});await step(page,1.2)
  }
  d=await B()
  check('wear: I stop, it stops',d.motion==='idle'&&d.speed<0.15,{motion:d.motion,speed:r2(d.speed)})
  // looking round: its head follows
  // a jump: it runs on the air while it is up, and lands walking
  await avatar('user-me',{jump:true});await step(page,0.3);d=await B()
  check('wear: I jump, it runs on the air',d.motion==='skyrun'&&d.air,{motion:d.motion,air:d.air});let g=await feet();await view(page,[g[0]+0.5,1.4,g[2]+4.2],[g[0],1.1,g[2]]);await shot(page,'wear-jump')
  await step(page,1.0);d=await B()
  check('wear: back on the ground, it stands again',d.motion==='idle'&&!d.air,{motion:d.motion,air:d.air})
  check('wear: X and Z are left alone',await key('KeyX')===false&&await key('KeyZ')===false)
  // crouching (the platform's C): it lies down; standing up: it gets up
  g=await feet();await view(page,[g[0]+3,1.2,g[2]+2.5],[g[0],0.6,g[2]])
  await avatar('user-me',{crouch:0.42});await step(page,2.4);d=await B()
  check('wear: I crouch, it lies down',d.motion==='lying',{motion:d.motion,head:r2(d.head)});await shot(page,'wear-lying')
  await avatar('user-me',{crouch:0});await step(page,0.8);d=await B()
  check('wear: I stand up, it gets up',d.motion==='getUp',{motion:d.motion,head:r2(d.head)})
  await step(page,1.4);d=await B()
  check('wear: and stands',d.motion==='idle',{motion:d.motion})
  // walking off while still crouched gets it up
  await avatar('user-me',{crouch:0.42});await step(page,2.4)
  await avatar('user-me',{walk:[1.5,0]});await step(page,2.2);d=await B()
  check('wear: walking off crouched, it gets up and walks',d.motion==='walk',{motion:d.motion})
  await avatar('user-me',{walk:[0,0],crouch:0});await step(page,2)
  // somebody else sees it too
  check('wear: Aさん is still drawn',(await page.evaluate(()=>window.__deer.shown('user-a'))).visible>0)
  // first person: the head is left out, the body moves back so its head is under the camera
  await page.evaluate(()=>window.__deer.viewpoint('first-person',true))
  g=await feet()
  const eye=await page.evaluate(()=>window.__deer.eye('user-me'))
  // the platform's camera mode: still 'first person', but the photo camera is out in front (a selfie)
  await view(page,[g[0]+2.2,g[1]+1.4,g[2]+0.4],[g[0],g[1]+1.0,g[2]]);await step(page,0.3)
  d=await B()
  const placed=await page.evaluate(()=>{const o=window.__deer.actor().object;return {y:o.matrix.elements[13],sx:Math.hypot(o.matrix.elements[0],o.matrix.elements[1],o.matrix.elements[2])}})
  check('wear: a selfie (first person, the camera away from my head): its own size, on the ground, head on',Math.abs(d.scale-1)<0.01&&Math.abs(placed.y-g[1])<0.01&&await page.evaluate(()=>window.__deer.actor().look.uniforms.hideHead.value)===0,{scale:r2(d.scale),y:r2(placed.y),feet:r2(g[1])})
  await shot(page,'wear-selfie')
  // through my own eyes: the camera at my head
  await view(page,[g[0],g[1]+eye,g[2]],[g[0]+1,g[1]+eye-0.25,g[2]]);await step(page,0.3)
  d=await B()
  check('wear: first person through my eyes, scaled to my eyes and the head left out',Math.abs(d.scale-1)>0.01&&await page.evaluate(()=>window.__deer.actor().look.uniforms.hideHead.value)===1,{scale:r2(d.scale)})
  // VR: the camera has no parent and its world matrix carries the player's platform (here: moved away from the origin,
  // the camera's own position left at the eyes relative to it)
  const vr=await page.evaluate(async([g,eye])=>{
   const b=window.__deer,cam=b.camera()
   const rig=[g[0]-3,0,g[2]-2]
   b.vrCamera([g[0]-rig[0],g[1]+eye,g[2]-rig[2]],rig)
   for(let i=0;i<4;i++){b.advance(1/60);await new Promise(r=>requestAnimationFrame(r))}
   const d=b.bridge().debug(),hide=b.actor().look.uniforms.hideHead.value
   b.vrCamera(null)
   return {scale:d.scale,hide}
  },[g,eye])
  check('wear: VR first person (the camera inside the player rig, away from the origin), still its own view',Math.abs(vr.scale-1)>0.01&&vr.hide===1,vr)
  // (it faces +X here) down and a little back, down to the side, ahead, up
  for(const [name,d] of [['down',[-0.25,-1,0.02]],['downback',[-0.9,-0.75,0.05]],['side',[0.2,-0.8,0.7]],['ahead',[1,-0.25,0]],['up',[-0.3,0.9,0.15]]]){
   await view(page,[g[0],g[1]+eye,g[2]],[g[0]+d[0],g[1]+eye+d[1],g[2]+d[2]]);await shot(page,'wear-fp-'+name)
  }
  await page.evaluate(()=>window.__deer.viewpoint('third-person'));await step(page,0.3)
  // out: it stays where I stood and goes on as itself
  g=await feet()
  check('wear: B is taken',await key('KeyB')===true);await step(page,0.3)
  const r=await report(page);d=await B()
  check('wear: out again, it stays where I stood, my avatar is back',d.status==='off'&&Math.hypot(r.x-g[0],r.z-g[2])<0.6&&(await page.evaluate(()=>window.__deer.shown('user-me'))).visible>0,{status:d.status,at:[r2(r.x),r2(r.z)],feet:[r2(g[0]),r2(g[2])]})
  await page.close()
 },

 /** left to itself for a few minutes: it wanders inside its patch, grazes, lies down, and stays on the ground */
 async live(){
  const page=await open('lab',{width:720,height:500})
  await page.evaluate(()=>window.__deer.eyes([0,1.6,40]))
  await view(page,[4.5,2.8,6.0],[0,0.7,0])
  await setTime(page,5000);await frames(page,3)
  await page.evaluate(()=>{const a=window.__deer.actor();window.__jingles={};a.bells.sound=(n)=>{window.__jingles[n]=(window.__jingles[n]??0)+1}})
  let far=0,low=0,walked=0,last=null,seen=new Set(),swingWalk=0,swingIdle=0
  for(let k=0;k<240*4;k++){
   await fast(page,0.25)
   const r=await report(page)
   far=Math.max(far,Math.hypot(r.x,r.z));low=Math.min(low,r.min[1]);seen.add(r.motion)
   if(r.motion==='walk')swingWalk=Math.max(swingWalk,r.bells);if(r.motion==='idle')swingIdle=Math.max(swingIdle,r.bells)
   if(last)walked+=Math.hypot(r.x-last.x,r.z-last.z)
   last=r
   if(k%80===0)await shot(page,'live-'+String(k/80).padStart(2,'0'))
  }
  check('live: it wanders, but stays near where it was put',walked>4&&far<2.8,{walked:+walked.toFixed(1),far:+far.toFixed(2)})
  check('live: it never sinks into the ground',low>-0.04,{low})
  check('live: in four minutes it walks, stands, grazes, lies down and shakes itself',['walk','idle','graze','lie','shake'].every(m=>seen.has(m)),[...seen])
  const jingles=await page.evaluate(()=>window.__jingles)
  check('live: the bells swing as it walks (more than standing), and jingle when they swing back',swingWalk>0.25&&swingWalk<1.06&&(jingles.bellStep??0)+(jingles.bellSky??0)+(jingles.bellShake??0)>20,{swingWalk:+swingWalk.toFixed(2),swingIdle:+swingIdle.toFixed(2),jingles})
  await page.close()
 },
 /** pressing it: what a ray finds, and what a frame costs */
 async press(){
  const page=await open('lab',{width:720,height:500})
  await page.evaluate(()=>window.__deer.eyes([0,1.6,40]))
  await setTime(page,7000);await frames(page,3);await test(page,{motion:'idle',ta:0});await frames(page,3)
  const aims=await page.evaluate(()=>{const b=window.__deer,out={}
   for(const [n,from] of [['left',[3.4,1.6,0]],['right',[-3.4,1.6,0]],['front',[0.4,1.6,4]],['quarter',[2.6,1.6,2.6]],['rear',[1,1.6,-3.4]],['small',[2.4,0.9,0.4]]])
    out[n]={head:b.aimAt(from,b.part('head')),saddle:b.aimAt(from,b.part('loin').map((x,i)=>i===1?x+0.12:x)),leg:b.aimAt(from,b.part('radL'))}
   return out})
  const all=Object.entries(aims)
  check('press: aiming at the head or a leg, a click becomes it',all.every(([n,a])=>(n==='rear'||/:body$/.test(a.head??''))&&/:body$/.test(a.leg??'')),aims)
  check('press: aiming at the saddle, a click rides it',all.filter(([n])=>n!=='front'&&n!=='rear').every(([,a])=>/:back$/.test(a.saddle??'')),all.map(([n,a])=>n+' '+a.saddle))
  const ray=await page.evaluate(()=>window.__deer.rayCost())
  check('press: a ray through it is cheap',ray.ms<0.3,ray)
  const ms=await page.evaluate(()=>window.__deer.cost())
  check('press: working out one frame takes well under a millisecond',ms<0.6,{ms:+ms.toFixed(4)})
  await page.close()
 },
 /** riding on its back: getting on, trot, gallop, a ramp, a wall, the sky, getting off; the sled behind */
 async ride(){
  const page=await rideLab(),R=()=>page.evaluate(()=>window.__deer.ride()),r2=x=>Math.round(x*100)/100
  const input=(...a)=>page.evaluate(a=>window.__deer.input(...a),a),at=async()=>(await R()).at
  const see=async(name,dx,dy,dz)=>{const p=await at();await view(page,[p[0]+dx,p[1]+dy,p[2]+dz],[p[0],p[1]+1.1,p[2]]);await shot(page,'ride-'+name)}
  const before=await R()
  check('ride: the saddle can be pressed',await page.evaluate(()=>window.__deer.click('back')))
  await step(page,0.5);let r=await R()
  check('ride: getting on, it stays where it was',Math.hypot(r.at[0]-before.at[0],r.at[2]-before.at[2])<0.15&&Math.abs(r.at[1])<0.02,{before:before.at.map(r2),now:r.at.map(r2)})
  check('ride: my legs are found, the hint shows the keys',await page.evaluate(()=>window.__deer.legsFound())&&/駆ける/.test(await page.evaluate(()=>window.__deer.hintText())??''))
  check('ride: nobody can become it or sit on me meanwhile',await page.evaluate(()=>window.__deer.text('body'))===null&&await page.evaluate(()=>window.__deer.text('back'))===null)
  const yaw=r.yaw
  for(const [n,...d] of [['side',Math.cos(yaw)*3.6,1.5,-Math.sin(yaw)*3.6],['front',Math.sin(yaw)*3.8,1.6,Math.cos(yaw)*3.8],['back',-Math.sin(yaw)*3.4+0.6,2.0,-Math.cos(yaw)*3.4],['top',Math.cos(yaw)*0.8,4.2,-Math.sin(yaw)*0.8]])await see(n,...d)
  // go: turn to -Z, trot, gallop
  for(let i=0;i<40;i++){r=await R();const e=Math.atan2(Math.sin(Math.PI-r.yaw),Math.cos(Math.PI-r.yaw));if(Math.abs(e)<0.06)break;await input(0,Math.abs(e)<0.3?-Math.sign(e)*0.4:-Math.sign(e));await step(page,0.1)}
  await input(0,0);await step(page,0.6);r=await R()
  check('ride: A and D turn it on the spot',Math.abs(Math.sin(r.yaw))<0.15&&Math.cos(r.yaw)<0,{yaw:r2(r.yaw)})
  await input(1);await step(page,1.3);r=await R();let m=(await report(page)).motion
  check('ride: W, it trots',r.speed>2.5&&r.speed<3.7&&m==='walk'&&!r.air,{speed:r2(r.speed),motion:m});await see('trot',4,1.5,0.5)
  // up the ramp onto the deck
  for(let i=0;i<40&&(await R()).at[2]>-10.5;i++)await step(page,0.1)
  r=await R();check('ride: up the ramp, nose up, on the ground',r.at[1]>0.4&&!r.air,{at:r.at.map(r2),air:r.air});await see('ramp',4.4,1.2,0)
  await input(-1);await step(page,0.8);await input(0);await step(page,0.6)
  r=await R();check('ride: S stops it',Math.abs(r.speed)<0.9,{speed:r2(r.speed)})
  // get off on the ramp: it stays on it
  await page.evaluate(()=>window.__deer.leave());await step(page,1.2);r=await R()
  check('ride: getting off, it stays there on its own',Math.abs(r.at[1]-0.6)<1.6&&(await report(page)).min[1]>-0.6&&await page.evaluate(()=>window.__deer.text('back'))==='背中に乗る',{at:r.at.map(r2)})
  // gallop and take off: look up, W, Shift
  await page.evaluate(()=>window.__deer.click('back'));await step(page,0.3)
  await input(0,1);await step(page,1.95);await input(1,0,true);await step(page,2.2);r=await R()
  check('ride: Shift, it gallops',r.speed>5.5,{speed:r2(r.speed),at:r.at.map(r2)});await see('gallop',4.2,1.5,1)
  check('ride: a key works with Shift held',await page.evaluate(()=>!window.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyR',shiftKey:true,bubbles:true,cancelable:true}))))
  await step(page,0.8);r=await R();check('ride: R brings the sled out behind it',r.sled.out&&r.sled.shown&&Math.hypot(r.sled.x-r.at[0],r.sled.z-r.at[2])<2.9,r.sled);await see('gallop-sled',4.6,2.2,2.5)
  await input(1,0,true,0.55);await step(page,2.4);r=await R();m=(await report(page)).motion
  check('ride: looking up with W, it runs on the sky with the sled',r.flying&&r.air&&r.at[1]>2&&m==='skyrun'&&r.sled.y>1,{y:r2(r.at[1]),sledY:r2(r.sled.y),motion:m});await see('sky',5,1.6,3);await see('sky-under',4,-1.5,-2.5)
  await input(0);await step(page,Math.min(14,r.at[1]/1.1+2));r=await R()
  check('ride: letting go, it comes down and lands',!r.flying&&!r.air&&Math.abs(r.at[1])<0.05,{y:r2(r.at[1]),landings:r.landings})
  await page.close()
 },
 /** Santa in the sled: brought out while worn, somebody sits in it, both see it follow; alone in it, he drives */
 async sled(){
  const page=await rideLab(),R=()=>page.evaluate(()=>window.__deer.ride()),r2=x=>Math.round(x*100)/100
  const key=c=>page.evaluate(c=>window.__deer.key(c),c),avatar=(id,o)=>page.evaluate(([id,o])=>window.__deer.avatar(id,o),[id,o]),input=(...a)=>page.evaluate(a=>window.__deer.input(...a),a)
  check('sled: not there to begin with',(await R()).sled.shown===false&&await page.evaluate(()=>window.__deer.text('sled'))===null)
  await page.evaluate(()=>window.__deer.click('body'));await step(page,0.5)
  await avatar('user-me',{at:[-4,0,2],walk:[2.4,0]});await key('KeyR');await page.waitForTimeout(700);await step(page,1.2)
  await avatar('user-me',{walk:[0,0]});await step(page,1.0)
  let r=await R();const see=async(name,dx,dy,dz)=>{const p=(await R()).at;await view(page,[p[0]+dx,p[1]+dy,p[2]+dz],[p[0]-0.9,p[1]+0.8,p[2]]);await shot(page,'sled-'+name)}
  check('sled: R brings it out behind me',r.sled.ready&&Math.abs(r.sled.x-r.at[0]+2.5)<0.35&&Math.abs(r.sled.y)<0.03,{deer:r.at.map(r2),sled:[r2(r.sled.x),r2(r.sled.y),r2(r.sled.z)]})
  check('sled: I cannot sit in it while I pull it',await page.evaluate(()=>window.__deer.text('sled'))===null)
  await see('empty',0.6,1.9,5);await page.evaluate(()=>window.__deer.sit('sled','user-a'));await step(page,0.6)
  await see('santa-side',-1,1.5,5);await see('santa-front',3.6,1.9,2.6);await see('santa-back',-5.4,2.4,2.2);await see('santa-top',-1.2,5.2,0.6)
  await key('KeyR');await step(page,0.5);check('sled: it cannot be put away from under him',(await R()).sled.shown)
  // round a bend
  for(const [x,z] of [[3,0],[2.4,-1.8],[1,-2.8],[0,-3]]){await avatar('user-me',{walk:[x,z]});await step(page,0.45)}
  r=await R();const s=await page.evaluate(()=>window.__deer.seatAt('sled')),d=await page.evaluate(()=>window.__deer.doll('user-a'))
  check('sled: round a bend it swings in behind, he stays on the bench',Math.abs(Math.atan2(Math.sin(r.sled.yaw-r.yaw),Math.cos(r.sled.yaw-r.yaw)))<1&&Math.hypot(s.p[0]-d.p[0],s.p[2]-d.p[2])<0.06,{deer:r2(r.yaw),sled:r2(r.sled.yaw)});await see('bend',1.5,3.8,4.2)
  await avatar('user-me',{walk:[0,-4],fly:3});await step(page,2);r=await R();check('sled: I fly, it flies behind',r.sled.y>1.6&&r.air,{deer:r2(r.at[1]),sled:r2(r.sled.y)});await see('fly',5,1,1)
  await avatar('user-me',{walk:[0,0],fly:-1});await step(page,2);r=await R();check('sled: and lands',Math.abs(r.sled.y)<0.05,{sled:r2(r.sled.y)})
  // I leave it: he drives it from the sled, on another screen
  await key('KeyB');await step(page,0.4);r=await R()
  const p=r.at;await page.evaluate(([p,y])=>window.__deer.remoteBase(p,y),[[p[0],0,p[2]-3],r.yaw-Math.PI]);await step(page,2.5);r=await R()
  check('sled: I get out, he goes on driving from the bench',Math.abs(r.at[2]-(p[2]-3))<0.1&&Math.abs(r.sled.y)<0.05,{at:r.at.map(r2),want:r2(p[2]-3)})
  await page.evaluate(()=>{window.__deer.leave('user-a');window.__deer.remoteBase(null)});await step(page,0.5)
  // alone: I sit in it and drive
  check('sled: anybody can sit in it now',await page.evaluate(()=>window.__deer.click('sled')));await step(page,0.4)
  const z0=(await R()).at;await input(1);await step(page,1.5);r=await R();check('sled: alone in it, I drive',Math.hypot(r.at[0]-z0[0],r.at[2]-z0[2])>2,{speed:r2(r.speed)});await see('drive',-3.5,2.2,3.5)
  await input(0);await step(page,1);await page.evaluate(()=>window.__deer.leave());await step(page,0.5)
  await page.evaluate(()=>window.__deer.click('body'));await step(page,0.6);await key('KeyR');await step(page,0.8)
  check('sled: R puts it away',!(await R()).sled.shown)
  await page.close()
 },
 /** the red nose */
 async nose(){
  const page=await open('lab&wear&bg=dark',{width:640,height:480}),key=c=>page.evaluate(c=>window.__deer.key(c),c)
  await page.waitForFunction(()=>window.__deer.shown('user-me').meshes>0,null,{timeout:30000});await setTime(page,5000);await step(page,0.3)
  await page.evaluate(()=>window.__deer.click('body'));await page.evaluate(()=>window.__deer.avatar('user-me',{at:[0,0,0],yaw:Math.PI}));await step(page,1.5)
  const close=async n=>{const h=await page.evaluate(()=>window.__deer.part('head'));await view(page,[h[0]+1.0,h[1]+0.15,h[2]+1.5],[h[0],h[1]-0.05,h[2]+0.15]);await shot(page,'nose-'+n+'-close');await view(page,[3.2,1.5,3.2],[0,1.1,0.3]);await shot(page,'nose-'+n)}
  check('nose: its own nose to begin with',await page.evaluate(()=>window.__deer.nose())===0);await close('off')
  check('nose: N is taken',await key('KeyN'));await step(page,1.2);check('nose: N, it glows red',await page.evaluate(()=>window.__deer.nose())>0.95);await close('on')
  await key('KeyB');await step(page,0.5);check('nose: it stays lit when I leave',await page.evaluate(()=>window.__deer.nose())>0.95)
  await page.close()
 },
 /** what can be pressed, through everything that happens to it: seen by the platform's own ray, from the side, behind and in front */
 async hits(){
  const page=await rideLab(),R=()=>page.evaluate(()=>window.__deer.ride())
  const map=async()=>{const r=await R(),n={body:0,back:0,sled:0,dead:0},s=Math.sin(r.yaw),c=Math.cos(r.yaw),z=r.sled.shown?-1.2:0
   for(const [x,y,d] of [[3.4,1.6,z],[-3.4,1.6,z],[1.2,1.6,z-3.6],[1.2,1.6,z+4]]){await view(page,[r.at[0]+x*c+d*s,y,r.at[2]-x*s+d*c],[r.at[0]+z*s,0.8,r.at[2]+z*c]);await frames(page,3)
    for(const h of await page.evaluate(()=>window.__deer.hitMap(64,46)))if(h==='#')n.dead++;else if(h)n[h.split(':').pop()]=(n[h.split(':').pop()]??0)+1}
   return n}
  const key=c=>page.evaluate(c=>window.__deer.key(c),c),click=w=>page.evaluate(w=>window.__deer.click(w),w),leave=u=>page.evaluate(u=>window.__deer.leave(u),u)
  let m=await map();check('hits: put down: it can be become and ridden, no sled',m.body>200&&m.back>60&&!m.sled&&!m.dead,m)
  await click('back');await step(page,0.4);m=await map();check('hits: while I ride, nothing of it is in the way',!m.body&&!m.back&&!m.dead,m)
  await key('KeyR');await page.waitForTimeout(500);await step(page,1);m=await map();check('hits: the sled comes out while I ride: another can sit in it',m.sled>300&&!m.dead,m)
  await leave();await step(page,0.6);m=await map();check('hits: I get off: all three again',m.sled>300&&m.back>60&&m.body>120&&!m.dead,m)
  check('hits: into the sled',await click('sled'));await step(page,0.5);m=await map();check('hits: in the sled: it is taken, the back is free',!m.sled&&m.back>60&&!m.dead,m)
  await leave();await step(page,0.5);check('hits: and again',await click('sled'));await step(page,0.3);await leave();await step(page,0.3)
  check('hits: and the back again',await click('back'));await step(page,0.3);await key('KeyR');await step(page,1);await leave();await step(page,0.4);m=await map()
  check('hits: put away: the sled is not in the way',!m.sled&&m.back>60&&m.body>120&&!m.dead,m)
  check('hits: become it, B, become it again',await click('body')&&(await step(page,0.5),await key('KeyB'))&&(await step(page,0.6),await click('body')));await step(page,0.5);await key('KeyB');await step(page,0.8)
  // a wall's end in the way of one shoulder only
  const on=await click('back');await step(page,0.3);const riding=await page.evaluate(()=>window.__deer.hintText());await page.evaluate(()=>window.__deer.teleport([8.5,0,4.15],Math.PI/2));await step(page,0.6)
  await page.evaluate(()=>window.__deer.input(1));let x=-9;for(let i=0;i<34;i++){await step(page,0.05);const r=await R();if(r.hops)break;x=Math.max(x,r.at[0])}
  const r=await R();check('hits: riding, a shoulder does not go into the end of a wall',x>10.2&&x<11.4,{on,riding,x:+x.toFixed(2),z:+r.at[2].toFixed(2),yaw:+r.yaw.toFixed(2)})
  await page.close()
 },
 /** the coarse triangles: near, at the distance they take over, and the shadow */
 async far(){
  const page=await open('lab',{width:1280,height:900});await setTime(page,1000);await test(page,{motion:'idle'})
  for(const [n,p,t] of [['near',[3,1.5,3],[0,0.95,0]],['8m',[5.6,1.6,5.6],[0,1.1,0]],['10m',[7.1,1.6,7.1],[0,1.1,0]]]){await view(page,p,t);await shot(page,'far-'+n)}
  const c=await page.evaluate(()=>window.__deer.drawCost(5));check('far: from 10 m under 6 thousand triangles, shadow included',c.tris<6500,c);await page.close()
 },
 /** where people sit is the reindeer's business: the platform's own idea of their height, or a late pose, does not show */
 async sit(){
  const page=await rideLab(),off=x=>x?Math.hypot(...x):9
  const at=(id,which)=>page.evaluate(([i,w])=>window.__deer.sitting(i,w),[id,which])
  const put=(id,o)=>page.evaluate(([i,o])=>window.__deer.avatar(i,o),[id,o])
  const see=async(name,which)=>{const p=await page.evaluate(w=>window.__deer.seatAt(w).p,which);await view(page,[p[0]+3.0,p[1]+0.5,p[2]+1.2],[p[0],p[1]+0.1,p[2]]);await shot(page,'sit-'+name)}
  // another person: taller, far too high and late; then small
  await put('user-a',{astray:[0.15,0.35,0.7]});await page.evaluate(()=>window.__deer.sit('back','user-a'));await step(page,2.5)
  let r=await at('user-a','back')
  check('sit: another rider is drawn on the saddle although the platform has them elsewhere',off(r?.drawn)<0.01&&off(r?.raw)>0.6,r);await see('other','back')
  check('sit: only my own seat is fitted',off(r?.fit)===0,r?.fit)
  await put('user-a',{astray:[0,-0.3,0],size:0.6});await step(page,0.5);r=await at('user-a','back')
  check('sit: a small one sits on it too',off(r?.drawn)<0.01,r);await see('small','back')
  await put('user-a',{size:1.35});await step(page,0.5);r=await at('user-a','back')
  check('sit: and a big one',off(r?.drawn)<0.01,r);await see('big','back')
  await page.evaluate(()=>window.__deer.leave('user-a'));await put('user-a',{size:1,astray:[0,0,0],at:[-4,0,6]});await step(page,0.5)
  // me: the seat closes in, so that the body the platform places (and the camera with it) is right by itself
  await put('user-me',{astray:[0.05,0.3,0.12]});await page.evaluate(()=>window.__deer.sit('back'));await step(page,2.5);r=await at('user-me','back')
  check('sit: my own seat moves until the platform puts me on the saddle',off(r?.raw)<0.03&&off(r?.drawn)<0.01&&off(r?.fit)>0.2,r);await see('me','back')
  const fit=r.fit;await put('user-me',{astray:[0.05,0.3,-0.2]});await step(page,1);r=await at('user-me','back')
  check('sit: afterwards a lean does not drag the seat',JSON.stringify(fit)===JSON.stringify(r.fit),{fit,now:r.fit})
  await put('user-me',{astray:[0,0.2,0]});await page.evaluate(()=>window.__deer.key('KeyR'));await step(page,2)
  await put('user-a',{astray:[0,-0.25,0.3]});await page.evaluate(()=>window.__deer.sit('sled','user-a'));await step(page,1);r=await at('user-a','sled')
  check('sit: the sled holds its rider the same way',off(r?.drawn)<0.01&&off(r?.raw)>0.3,r);await see('sled','sled')
  await page.evaluate(()=>window.__deer.input(1,0,true));await step(page,1.5);r=await at('user-me','back');const r2=await at('user-a','sled')
  check('sit: at a gallop both stay in their seats',off(r?.drawn)<0.01&&off(r2?.drawn)<0.01,{back:r?.drawn,raw:r?.raw,sled:r2?.drawn});await see('gallop','back')
  await page.close()
 },
 /** before it is put down (the placement preview), and one each */
 async placing(){
  let page=await open('lab&preview')
  await frames(page,5)
  check('placing: the preview shows it, and it cannot be pressed yet',(await report(page))!==null&&(await page.evaluate(()=>['body','back','sled'].map(w=>window.__deer.text(w)))).every(x=>x===null))
  await page.close()
  page=await open('lab&copies')
  await page.waitForTimeout(1500)
  const ids=await page.evaluate(()=>window.__deer.deer())
  check("placing: one each (my first, and the other person's)",JSON.stringify(ids)===JSON.stringify(['deer-lab','deer-other']),ids)
  await page.close()
 },

 /** flying (the platform's fly mode): it runs across the sky, leaving glints where its hooves push off */
 async sky(){
  const page=await open('lab&wear',{width:640,height:460})
  await page.waitForFunction(()=>window.__deer.shown('user-me').meshes>0,null,{timeout:30000})
  await setTime(page,5000)
  await page.evaluate(()=>window.__deer.eyes([0,1.6,40]))
  await step(page,0.3)
  await page.evaluate(()=>window.__deer.click('body'));await step(page,0.6)
  const B=()=>page.evaluate(()=>window.__deer.bridge().debug())
  const avatar=o=>page.evaluate(o=>window.__deer.avatar('user-me',o),o)
  const feet=()=>page.evaluate(()=>{let p=null;window.__deer.scene.traverse(o=>{if(o.name==='dev-vrm-user-me')p=o.getWorldPosition(o.position.clone()).toArray()});return p})
  const r2=x=>Math.round(x*100)/100
  // up into the air and hover
  await avatar({at:[-6,0,3.2],fly:2.6});await step(page,1.4)
  let d=await B()
  check('sky: flying up, it runs on the air, nose up',d.motion==='skyrun'&&d.air,{motion:d.motion,air:d.air,vy:r2(d.vy)})
  await step(page,1.2);d=await B()
  let g=await feet()
  check('sky: hovering, it treads the air',d.motion==='skyrun'&&Math.abs(g[1]-2.6)<0.05,{motion:d.motion,height:r2(g[1])})
  for(let k=0;k<6;k++){await view(page,[g[0]+0.3,g[1]+1.0,g[2]+4.4],[g[0],g[1]+0.9,g[2]]);await step(page,1/12);await shot(page,'sky-hover-'+k)}
  // across the sky, fast
  await avatar({walk:[7,0]});await step(page,1.5)
  d=await B()
  check('sky: flying fast, it gallops across the sky the way I go',d.motion==='skyrun'&&Math.abs(d.speed-7)<0.4&&Math.abs(d.heading-Math.PI/2)<0.2,{motion:d.motion,speed:r2(d.speed),heading:r2(d.heading)})
  const glints=await page.evaluate(()=>window.__deer.glints())
  check('sky: its hooves leave glints on the air',glints>=8,{glints})
  for(let k=0;k<8;k++){g=await feet();await view(page,[g[0]-1.2,g[1]+1.3,g[2]+5.2],[g[0]+0.4,g[1]+0.9,g[2]]);await step(page,1/16);await shot(page,'sky-run-'+k)}
  g=await feet();await view(page,[g[0]-6,g[1]+2.4,g[2]+6.5],[g[0]-2,g[1]+0.8,g[2]]);await shot(page,'sky-wide')
  // down again and land
  await avatar({walk:[0,0],fly:-1});await step(page,1.4);d=await B()
  check('sky: down on the ground, it stands',d.motion==='idle'&&!d.air,{motion:d.motion,air:d.air})
  await page.waitForTimeout(100)
  await page.close()
 },
}

const names=process.argv.slice(2).length?process.argv.slice(2):Object.keys(scenarios)
for(const n of names){
 if(!scenarios[n]){console.log('unknown scenario',n);continue}
 try{await scenarios[n]()}catch(e){check(n+': ran',false,String(e))}
}
await browser.close()
if(errors.length)console.log('PAGE ERRORS',[...new Set(errors)].slice(0,12))
const failed=Object.entries(results).filter(([,r])=>!r.ok).map(([k])=>k)
console.log(failed.length?'FAILED '+failed.join(', '):'ALL PASS',Object.keys(results).length,'checks')
process.exit(failed.length||errors.length?1:0)
