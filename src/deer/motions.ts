/**
 * Every motion is a function of time that writes a pose (rig.ts). No animation clips.
 *
 * Gaits (one function, blended by speed):
 *  - walk: lateral sequence (left hind, left fore, right hind, right fore), three feet down most of the time;
 *    the head nods down as each forefoot lands
 *  - trot: diagonal pairs (left hind with right fore), a moment in the air, the head held steady; the reindeer's
 *    travelling gait
 *  - gallop: transverse (the hinds land one after the other, then the fores); the back rounds as the hinds swing
 *    under and stretches as they push, the body is highest in the gathered moment of flight, the neck pumps
 * The foreleg is lifted by folding the knee (carpus) so the hoof tucks back; the hind by folding the hock.
 * The hoof rolls over its toe as it leaves the ground.
 *
 * Body space: the reindeer stands at the origin facing +Z, +X is its left, y = 0 is the ground. Metres, radians.
 */
import type {Pose,Rig} from './rig'
import {copyPose,mixPose,newPose} from './rig'

export type MotionName='idle'|'walk'|'graze'|'lie'|'lieDown'|'lying'|'getUp'|'shake'|'skyrun'|'greet'
export type SoundName='clop'|'click'|'bellStep'|'bellSky'|'bellShake'|'scrape'|'grunt'|'snort'|'thud'

export interface Ctx{
 rig:Rig
 /** shared clock (seconds), for what just keeps going (breathing, ears) */
 t:number
 /** seconds into this motion */
 ta:number
 /** +1 / -1: which foreleg paws, which way it looks back */
 side:number
 /** where to look, against the way the body faces (yaw + = its left, pitch + = down) */
 gazeYaw:number;gazePitch:number
 /** moving: where in the stride (0..1), the stride (1 = the walk's own), how much the legs lift (0..1), how far into a trot and a gallop (0..1 each), turning (rad/s) */
 phase:number;stride:number;step:number;trot:number;gallop:number;turn:number
 /** a number per placement, for the small habits (which ear, which leg) */
 seed:number
 /** worn by somebody (their avatar carries it) */
 worn:boolean
 /** in the air: climbing (+) or sinking (-), m/s */
 climb:number
}

const c01=(x:number)=>x<0?0:x>1?1:x
const ease=(x:number)=>{x=c01(x);return x*x*(3-2*x)}
const stage=(u:number,a:number,b:number)=>ease((u-a)/(b-a))
const hump=(t:number,a:number,b:number)=>{const x=(t-a)/(b-a);return x>0&&x<1?Math.sin(Math.PI*x):0}
const knock=(t:number,t0:number,decay:number,hz:number)=>t>t0?Math.exp(-(t-t0)/decay)*Math.cos((t-t0)*hz*2*Math.PI):0
const frac=(x:number)=>x-Math.floor(x)
const mix=(a:number,b:number,k:number)=>a+(b-a)*k
const TAU=Math.PI*2
/** 0..1, the same everywhere for the same integers */
export function hash(a:number,b:number,c=0){
 let x=Math.imul(a|0,374761393)^Math.imul(b|0,668265263)^Math.imul(c|0,1274126177)
 x=Math.imul(x^(x>>>15),2246822519);x=Math.imul(x^(x>>>13),3266489917)
 return ((x^(x>>>16))>>>0)/4294967296
}
/** smooth random wander, -1..1 */
function wander(t:number,seed:number,rate:number,k:number){
 const u=t*rate+hash(seed,k)*10,i=Math.floor(u),f=u-i,s=f*f*(3-2*f)
 return mix(hash(seed,i,k)*2-1,hash(seed,i+1,k)*2-1,s)
}

export type Leg='fl'|'fr'|'hl'|'hr'
const LEGS:Leg[]=['fl','fr','hl','hr']
function toe(p:Pose,leg:Leg,x:number,y:number,z:number,a:number){
 if(leg==='fl'){p.flx=x;p.fly=y;p.flz=z;p.fla=a}else if(leg==='fr'){p.frx=x;p.fry=y;p.frz=z;p.fra=a}
 else if(leg==='hl'){p.hlx=x;p.hly=y;p.hlz=z;p.hla=a}else{p.hrx=x;p.hry=y;p.hrz=z;p.hra=a}
}
function getToe(p:Pose,leg:Leg):[number,number,number,number]{
 return leg==='fl'?[p.flx,p.fly,p.flz,p.fla]:leg==='fr'?[p.frx,p.fry,p.frz,p.fra]:leg==='hl'?[p.hlx,p.hly,p.hlz,p.hla]:[p.hrx,p.hry,p.hrz,p.hra]
}
function rest(c:Ctx,leg:Leg):[number,number,number]{
 const r=leg[0]==='f'?c.rig.toeF:c.rig.toeH,s=leg[1]==='l'?1:-1
 return [r.x*s,r.y,r.z]
}

/** standing square, as photographed: everything at rest */
export function stand(p:Pose,c:Ctx){
 for(const k of Object.keys(p) as (keyof Pose)[])p[k]=0
 p.swingF=1;p.swingH=1
 for(const leg of LEGS){const [x,y,z]=rest(c,leg);toe(p,leg,x,y,z,0)}
 // a relaxed carriage: ears a little back, tail down
 p.earLb=p.earRb=0.15;p.earLd=p.earRd=0.1
}

/** breathing, ears that listen about, the tail, the eyes going where it looks */
function alive(p:Pose,c:Ctx,amount=1){
 const t=c.t,s=c.seed
 p.by+=0.004*Math.sin(t*TAU*0.24)*amount
 p.cPitch+=0.004*Math.sin(t*TAU*0.24)*amount
 // the ears turn on their own: each now and then flicks round to a new place and stays there
 for(const [k,ear] of [[1,'L'],[2,'R']] as const){
  const slot=Math.floor(t/1.7+hash(s,k*7)),u=t/1.7+hash(s,k*7)-slot
  const to=hash(s,slot,k)*0.9-0.35,from=hash(s,slot-1,k)*0.9-0.35
  let b=mix(from,to,stage(u,0,0.12))
  // a quick twitch now and then (flies)
  const tw=hash(s,slot,k+10)<0.18?hump(u,0.4,0.52)*0.5:0
  b+=tw
  if(ear==='L'){p.earLb=b;p.earLd=0.1+0.08*wander(t,s,0.2,k)}else{p.earRb=b;p.earRd=0.1+0.08*wander(t,s,0.2,k+1)}
 }
 // the tail: still, with a flick every few seconds
 const ts=Math.floor(t/3.1+hash(s,31)),tu=t/3.1+hash(s,31)-ts
 p.tailYaw+=hash(s,ts,33)<0.45?0.5*knock(tu*3.1,0.2,0.18,4.5):0
 p.tailPitch+=-0.08*hump(tu,0.15,0.4)*(hash(s,ts,34)<0.3?1:0)
 // the head and neck share the look: the neck takes the bigger turns
 p.n1Yaw+=c.gazeYaw*0.35;p.n2Yaw+=c.gazeYaw*0.25;p.hYaw+=c.gazeYaw*0.4
 p.n1Pitch+=c.gazePitch*0.3;p.hPitch+=c.gazePitch*0.7
 p.hRoll+=-c.gazeYaw*0.08
}

/** chewing the cud: the jaw grinds round sideways, in bouts */
function chew(p:Pose,t:number,amount:number){
 if(amount<=0)return
 const w=TAU*1.35*t
 p.jaw+=(0.045+0.04*Math.max(0,Math.sin(w)))*amount
 p.jawSide+=0.07*Math.cos(w)*amount
}

export function idle(p:Pose,c:Ctx){
 stand(p,c)
 alive(p,c)
 const t=c.t,s=c.seed
 // chewing the cud for a while, then not
 const bout=Math.floor(t/14+hash(s,41)),bu=t/14+hash(s,41)-bout
 if(hash(s,bout,42)<0.6)chew(p,t,stage(bu,0.05,0.12)*(1-stage(bu,0.6,0.67)))
 // resting a hind leg now and then: the hoof tipped onto its toe, that hip let down
 const rs=Math.floor(t/23+hash(s,51)),ru=t/23+hash(s,51)-rs
 if(hash(s,rs,52)<0.5){
  const k=stage(ru,0.1,0.18)*(1-stage(ru,0.62,0.7)),leg:Leg=hash(s,rs,53)<0.5?'hl':'hr'
  const [x,y,z]=rest(c,leg)
  toe(p,leg,x,y+0.02*k,z+0.06*k,0.55*k)
  p.pRoll+=(leg==='hl'?-1:1)*0.035*k;p.by-=0.012*k
 }
 // shifting the weight a little, slowly
 p.bx+=0.012*wander(t,s,0.07,61);p.tRoll+=0.01*wander(t,s,0.07,61)
}

/**
 * The gaits. c.phase runs 0..1 per stride; c.stride is the stride against the walk's (it lengthens with speed);
 * c.trot and c.gallop say how far into those gaits it is.
 */
export function walk(p:Pose,c:Ctx){
 stand(p,c)
 const ph=c.phase,sw=c.step,tr=c.trot*(1-c.gallop),ga=c.gallop,wk=1-tr-ga
 const L=STRIDE*c.stride
 // when each foot comes down in the stride, per gait
 const off:Record<Leg,number>={
  hl:0,
  fl:wk*0.25+tr*0.53+ga*0.5,
  hr:wk*0.5+tr*0.5+ga*0.12,
  fr:wk*0.75+tr*1.03+ga*0.62,
 }
 for(const leg of LEGS){
  const fore=leg[0]==='f'
  const duty=fore?wk*0.64+tr*0.42+ga*0.28:wk*0.68+tr*0.42+ga*0.30
  const lift=fore?wk*0.11+tr*0.2+ga*0.26:wk*0.08+tr*0.15+ga*0.22
  const fold=fore?wk*1.35+tr*1.75+ga*1.95:wk*0.95+tr*1.25+ga*1.5
  const A=Math.min(L*duty,fore?0.95:0.92)
  let [x,y,z]=rest(c,leg)
  // galloping, the hinds reach far under the body and the fores out in front
  z+=fore?0.05*ga:0.12*ga
  const u0=frac(ph-off[leg])
  if(u0<duty){
   const u=u0/duty
   // rolling over the toe at the end of the stance
   const heel=fold*0.22*stage(u,0.72,1)
   toe(p,leg,x,y,z+A*(0.5-u),heel*sw)
  }else{
   const u=(u0-duty)/(1-duty)
   const up=Math.sin(Math.PI*Math.pow(u,0.8))
   const a=Math.max(fold*0.22*(1-u*5),fold*Math.sin(Math.PI*Math.pow(u,0.62))*(1-0.15*u))
   toe(p,leg,x,y+lift*up*sw,z+A*(-0.5+ease(u)),a*sw)
  }
 }
 // the trunk
 const f2=Math.cos(2*TAU*(ph-0.06)),f1=Math.sin(TAU*(ph-0.1))
 // walk: a small rise and fall twice a stride, rolling from side to side, the head nodding down as each fore lands
 p.by+=(-0.011*f2)*wk*sw
 p.tRoll+=0.022*f1*wk*sw
 p.tYaw+=0.018*Math.sin(TAU*ph)*wk*sw
 p.n1Pitch+=0.07*Math.cos(2*TAU*(ph-0.32))*wk*sw
 p.hPitch+=-0.035*Math.cos(2*TAU*(ph-0.32))*wk*sw
 // trot: lowest in the middle of each diagonal's stance, the head and neck carried a little lower and steady
 p.by+=(-0.022*Math.cos(2*TAU*(ph-0.21))-0.012)*tr*sw
 p.n1Pitch+=0.12*tr;p.hPitch+=-0.06*tr
 p.tRoll+=0.008*f1*tr*sw
 // gallop: highest in the gathered flight, down onto the fores, the back flexing, the neck pumping
 const fl=Math.cos(TAU*(ph-0.93)),flex=Math.cos(TAU*(ph-0.88))
 p.by+=(0.05*fl-0.03)*ga*sw
 p.tPitch+=0.07*Math.cos(TAU*(ph-0.62))*ga*sw
 p.pPitch+=-0.13*flex*ga*sw;p.cPitch+=0.07*flex*ga*sw
 p.n1Pitch+=(0.28+0.12*Math.cos(TAU*(ph-0.6)))*ga
 p.hPitch+=(-0.18-0.05*Math.cos(TAU*(ph-0.6)))*ga
 // into a turn: lean in, look round it
 p.tRoll+=-c.turn*0.04*(0.5+tr+ga);p.n1Yaw+=c.turn*0.12;p.hYaw+=c.turn*0.08
 // ears back a little at speed, the tail up when galloping
 p.earLb+=0.25*(tr+ga);p.earRb+=0.25*(tr+ga)
 p.tailPitch+=-0.35*ga-0.1*tr
 p.n1Yaw+=c.gazeYaw*0.25;p.hYaw+=c.gazeYaw*0.3;p.hPitch+=c.gazePitch*0.5
}
/** when each foot comes down in the stride (0..1), for a blend of gaits; and whether it is a fore */
export function footfalls(trot:number,gallop:number):[number,boolean][]{
 const tr=trot*(1-gallop),ga=gallop,wk=1-tr-ga
 return [[0,false],[wk*0.25+tr*0.53+ga*0.5,true],[wk*0.5+tr*0.5+ga*0.12,false],[frac(wk*0.75+tr*1.03+ga*0.62),true]]
}
/** the walk's stride (one full cycle of the legs, m) at its natural pace */
export const STRIDE=1.2

/**
 * How it moves at a ground speed v (m/s, its own size): the stride against the walk's, cycles per second, and how far
 * into a trot and a gallop. Walking up to 1.4 m/s, trotting from about 1.8, galloping from about 5.
 */
export function gaitAt(v:number){
 v=Math.max(0,v)
 const trot=ease((v-1.35)/0.55),gallop=ease((v-4.4)/1.0)
 // the stride: the walk's at its own pace (1.1 m/s), longer as it speeds up (a trot of 3 m/s is about 2.0 m)
 // slower than its own pace the steps shorten (the legs keep their cadence), so standing still they stop
 const len=v<1.1?STRIDE*v/1.1:Math.min(3.9,STRIDE+(v-1.1)*0.42+gallop*0.35)
 return {stride:len/STRIDE,rate:v<1.1?1.1/STRIDE:v/len,trot,gallop}
}

/** head down to the snow: paws a crater with one forefoot, then nibbles, then lifts its head and chews */
export const GRAZE={dur:10.5,paw:[1.5,1.95,2.4,2.85,3.3],eat:[3.9,7.2]}
export function graze(p:Pose,c:Ctx){
 stand(p,c)
 alive(p,c,0.6)
 const t=c.ta,s=c.side
 const down=stage(t,0.2,1.3)*(1-stage(t,7.4,8.4))
 // the neck right down, the forelegs a little apart, the chest lowered
 p.n1Pitch+=1.05*down;p.n2Pitch+=0.25*down;p.hPitch+=0.35*down
 p.cPitch+=0.07*down;p.by-=0.04*down;p.bz-=0.03*down
 p.n1Yaw=p.n1Yaw*(1-down);p.hYaw=p.hYaw*(1-down);p.hPitch-=c.gazePitch*0.7*down
 for(const leg of ['fl','fr'] as Leg[]){const [x,y,z]=rest(c,leg);toe(p,leg,x*1.25,y,z+0.04,0)}
 // pawing: the knee comes up and forward, the hoof strikes down and scrapes back through the snow
 const leg:Leg=s>0?'fl':'fr'
 const [x,y,z]=rest(c,leg)
 let pawing=0
 for(const t0 of GRAZE.paw){
  const u=(t-t0)/0.45
  if(u>=0&&u<1){
   pawing=1
   const lift=Math.sin(Math.PI*Math.min(1,u*1.6))*(u<0.62?1:0)
   const reach=u<0.45?ease(u/0.45):1-ease((u-0.45)/0.55)
   toe(p,leg,x*1.15,y+0.16*lift,z+0.1+0.22*reach,1.2*lift+0.2)
  }
 }
 if(pawing){p.tRoll+=0.03*s;p.cRoll+=0.03*s}
 // nibbling with the head down, then chewing with it up
 const [e0,e1]=GRAZE.eat
 const nib=stage(t,e0,e0+0.3)*(1-stage(t,e1,e1+0.3))
 p.jaw+=0.09*nib*Math.max(0,Math.sin(t*TAU*2.6));p.hYaw+=0.08*nib*Math.sin(t*TAU*0.7)
 chew(p,t,stage(t,8.2,8.6)*(1-stage(t,10.1,10.5)))
}

/** a whole-body shake, head first, travelling back to the tail */
export const SHAKE={dur:1.9}
export function shake(p:Pose,c:Ctx){
 stand(p,c)
 alive(p,c,0.4)
 const t=c.ta,k=hump(t,0.05,1.65)
 const w=TAU*5.4
 p.hRoll+=0.45*k*Math.sin(w*t);p.hYaw+=0.25*k*Math.sin(w*t+0.4)
 p.n2Yaw+=0.12*k*Math.sin(w*(t-0.05));p.n1Yaw+=0.08*k*Math.sin(w*(t-0.08))
 p.cRoll+=0.07*k*Math.sin(w*(t-0.12));p.tRoll+=0.06*k*Math.sin(w*(t-0.16));p.pRoll+=0.07*k*Math.sin(w*(t-0.2))
 p.earLd+=0.6*k*Math.max(0,Math.sin(w*t));p.earRd+=0.6*k*Math.max(0,-Math.sin(w*t))
 p.tailYaw+=0.6*k*Math.sin(w*(t-0.25))
 p.n1Pitch+=0.15*k;p.by-=0.02*k
}

/** lying down: onto both front knees, then the hindquarters fold; it lies on its chest, legs tucked */
export const LIE={down:2.6,up:2.2}
function lyingPose(p:Pose,c:Ctx){
 stand(p,c)
 // the chest and belly on the ground, the legs folded under (rig.ts FOLD_F, FOLD_H)
 p.by=-0.595;p.bz=-0.03;p.pPitch=-0.3;p.cPitch=0.03
 p.foldFl=p.foldFr=2;p.foldH=1
 p.n1Pitch=-0.2;p.hPitch=0.2
 p.tailPitch=0.05
 for(const leg of ['fl','fr'] as Leg[]){const [x,,z]=rest(c,leg);toe(p,leg,x*1.1,0.05,z-0.3,1.6)}
 for(const leg of ['hl','hr'] as Leg[]){const [x,,z]=rest(c,leg);toe(p,leg,x*1.4,0.01,z+0.2,0)}
}
/** halfway: kneeling on the front knees, the hindquarters still up */
function kneelPose(p:Pose,c:Ctx){
 stand(p,c)
 p.by=-0.13;p.tPitch=0.36;p.bz=0.03
 for(const leg of ['fl','fr'] as Leg[]){const [x,,z]=rest(c,leg);toe(p,leg,x*1.1,0.05,z-0.3,1.6)}
 for(const leg of ['hl','hr'] as Leg[]){const [x,y,z]=rest(c,leg);toe(p,leg,x,y,z+0.04,0)}
 p.foldFl=p.foldFr=1
 p.n1Pitch=-0.3;p.n2Pitch=-0.08;p.hPitch=0.12
}
const A=newPose(),Bp=newPose(),Cp=newPose()
export function lieDown(p:Pose,c:Ctx){
 const t=c.ta
 stand(A,c);kneelPose(Bp,c);lyingPose(Cp,c)
 mixPose(p,A,Bp,stage(t,0.15,1.3))
 mixPose(p,p,Cp,stage(t,1.25,2.45))
 // one knee goes down, then the other; the shoulders follow as the chest comes down, the hind legs fold as the rump sinks
 p.foldFl=stage(t,0.35,1.05)+stage(t,1.3,2.2);p.foldFr=stage(t,0.6,1.3)+stage(t,1.3,2.2)
 p.foldH=stage(t,1.3,2.35)
 // the drop onto the knees and onto the ground: small jolts
 p.by-=0.015*knock(t,1.3,0.08,4)+0.02*knock(t,2.45,0.1,3)
 alive(p,c,0.5)
}
export function lying(p:Pose,c:Ctx){
 lyingPose(p,c)
 alive(p,c,0.8)
 // chewing most of the time; now and then turns its head back to rest it along its flank
 chew(p,c.t,0.9)
 const s=c.seed,slot=Math.floor(c.t/16+hash(s,71)),u=c.t/16+hash(s,71)-slot
 if(hash(s,slot,72)<0.35){
  const k=stage(u,0.1,0.22)*(1-stage(u,0.62,0.74)),side=hash(s,slot,73)<0.5?1:-1
  p.n1Yaw+=1.0*k*side;p.n2Yaw+=0.6*k*side;p.hYaw+=0.5*k*side;p.n1Pitch+=0.25*k;p.hPitch+=0.2*k;p.hRoll+=0.25*k*side
  p.jaw*=1-k
 }
}
export function getUp(p:Pose,c:Ctx){
 const t=c.ta
 lyingPose(A,c);kneelPose(Bp,c);stand(Cp,c)
 // the hindquarters rise first (it is still on its front knees), then the fores
 mixPose(p,A,Bp,stage(t,0.1,1.0))
 mixPose(p,p,Cp,stage(t,1.05,2.0))
 p.n1Pitch+=-0.2*hump(t,0.9,1.9)
 p.foldH=1-stage(t,0.15,0.95)
 p.foldFl=2-stage(t,0.2,0.95)-stage(t,1.05,1.7);p.foldFr=2-stage(t,0.2,0.95)-stage(t,1.35,2.0)
 alive(p,c,0.5)
}
/** the whole of it, for when it lies down on its own: down, a while lying, up */
export const LIE_ALL={dur:LIE.down+12+LIE.up}
export function lie(p:Pose,c:Ctx){
 const t=c.ta
 if(t<LIE.down)return lieDown(p,c)
 if(t<LIE_ALL.dur-LIE.up){c.ta=t-LIE.down;lying(p,c);c.ta=t;return}
 c.ta=t-(LIE_ALL.dur-LIE.up);getUp(p,c);c.ta=t
}

/**
 * Running on the air (a jump, or flying): the legs keep a gallop going with nothing under them, like the reindeer that
 * pull the sleigh. Each leg reaches forward, pushes back through the air with the leg straight, then folds up under the
 * body and swings forward again; the fores and the hinds are half a stride apart, so the body rocks gently, nose and
 * tail alternately up. Fast, the stride opens into the long flying pose (fores stretched forward, hinds back). Hovering,
 * it treads the air slowly. Climbing tips the nose up, sinking tips it down. c.stride is 0..1 (how fast it goes).
 */
export function skyrun(p:Pose,c:Ctx){
 stand(p,c)
 alive(p,c,0.4)
 const ph=c.phase,v=c01(c.stride),sw=c.step
 // the transverse gallop's order: left hind, right hind, left fore, right fore
 const off:Record<Leg,number>={hl:0,hr:0.08,fl:0.5,fr:0.58}
 for(const leg of LEGS){
  const fore=leg[0]==='f'
  const [x,,z]=rest(c,leg)
  const u=frac(ph-off[leg])
  // how far the toe swings (m) and where its swing is centred: fast, the fores forward and the hinds back
  const R=mix(0.16,0.42,v)
  const zc=z+(fore?mix(0.06,0.24,v):mix(-0.04,-0.3,v))
  const base=mix(0.34,0.2,v)                  // lifted off where the ground would be: it is not standing on anything
  let tz:number,ty:number,ta:number
  if(u<0.45){
   // the push: straight leg, from in front to behind, low
   const k=ease(u/0.45)
   tz=zc+R*(1-2*k);ty=base-0.06*Math.sin(Math.PI*k);ta=mix(0.15,0.55,k)
  }else{
   // folding up under the body and swinging forward again
   const k=(u-0.45)/0.55
   tz=zc+R*(-1+2*ease(k));ty=base+(fore?0.2:0.14)*Math.sin(Math.PI*Math.pow(k,0.75));ta=(fore?1.9:1.3)*Math.sin(Math.PI*Math.pow(k,0.6))+0.15*k
  }
  toe(p,leg,x*(fore?0.95:1.0),ty*sw,tz,ta*sw)
 }
 // the body rocks with the stride, rises a little at the gather, lies level going fast
 const rock=Math.sin(TAU*(ph-0.25))
 p.tPitch+=0.07*rock*sw*mix(1,0.6,v)
 p.by+=0.03*Math.cos(TAU*(ph-0.1))*sw
 p.pPitch+=-0.06*Math.cos(TAU*(ph-0.85))*v;p.cPitch+=0.03*Math.cos(TAU*(ph-0.85))*v
 // climbing / sinking: the nose goes the way it goes
 const cl=Math.max(-1,Math.min(1,c.climb/3))
 p.tPitch+=-0.28*cl
 // the neck reaches forward, the head up, the ears back, the tail up; leaning into turns
 p.n1Pitch+=mix(0.1,0.32,v);p.hPitch+=-mix(0.1,0.22,v)+0.12*cl
 p.earLb+=mix(0.2,0.6,v);p.earRb+=mix(0.2,0.6,v)
 p.tailPitch+=-mix(0.3,0.6,v)
 p.tRoll+=-c.turn*0.08;p.n1Yaw+=c.turn*0.1
 p.n1Yaw+=c.gazeYaw*0.25;p.hYaw+=c.gazeYaw*0.3;p.hPitch+=c.gazePitch*0.5
}
/** where in the sky stride each leg pushes off the air (for the sparkles and the bells): [phase, leg] */
export const SKY_PUSH:[number,Leg][]=[[0.12,'hl'],[0.2,'hr'],[0.62,'fl'],[0.7,'fr']]
/** sky strides per second at a speed v (m/s) */
export const skyRate=(v:number)=>Math.min(2.1,0.85+Math.max(0,v)*0.22)

/** someone called it: ears forward, a toss of the head, a grunt, then it looks at them */
export const GREET={dur:2.4}
export function greet(p:Pose,c:Ctx){
 stand(p,c)
 alive(p,c)
 const t=c.ta
 const k=stage(t,0,0.3)*(1-stage(t,1.9,2.4))
 p.earLb=mix(p.earLb,-0.4,k);p.earRb=mix(p.earRb,-0.4,k)
 const toss=hump(t,0.35,0.95)
 p.n1Pitch+=-0.25*toss;p.hPitch+=0.2*toss-0.15*hump(t,0.9,1.3)
 p.hRoll+=0.15*Math.sin(t*TAU*1.6)*hump(t,0.3,1.4)
 p.jaw+=0.12*hump(t,0.5,0.9)
}

export const MOTIONS:Record<MotionName,(p:Pose,c:Ctx)=>void>={idle,walk,graze,lie,lieDown,lying,getUp,shake,skyrun,greet}
export const DURATION:Partial<Record<MotionName,number>>={graze:GRAZE.dur,shake:SHAKE.dur,lie:LIE_ALL.dur,lieDown:LIE.down,getUp:LIE.up,greet:GREET.dur}
/** sounds of the timed motions: [seconds in, what, how loud] */
export const SOUNDS:Partial<Record<MotionName,[number,SoundName,number][]>>={
 graze:[...GRAZE.paw.map(t=>[t+0.26,'scrape',0.9] as [number,SoundName,number]),[1.0,'snort',0.5]],
 shake:[],
 lieDown:[[1.3,'thud',0.6],[2.45,'thud',0.8]],
 lie:[[1.3,'thud',0.6],[2.45,'thud',0.8]],
 getUp:[],
 greet:[[0.55,'grunt',0.9]],
}

export {copyPose,mixPose,newPose}
