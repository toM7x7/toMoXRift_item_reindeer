/**
 * The collar bells swing: each is a short pendulum hanging from the collar, pushed about by how the collar moves
 * (its acceleration, in the world, so walking, shaking, lying down, running on the air and the wearer's own moves
 * all count) and held loosely to the way it hangs at rest (a springy link, so it never swings into the neck).
 * Bigger and slower than a real 2 cm bell on purpose: a swing you can see.
 * A jingle sounds when the bells swing back hard (a clapper hitting the shell), louder and longer the harder.
 */
import * as THREE from 'three'
import type {Rig} from './rig'
import type {SoundName} from './motions'

/**
 * spring: how hard each bell is held to its resting way (1/s²); length: how long the pendulum seems (m); damp (1/s);
 * push, gravity: how much of the collar's acceleration and of gravity act on the bells; max: the furthest a bell
 * swings from its resting way (rad); jingle: a swing back faster than this (rad/s) jingles, not more often than every gap s;
 * faster than mid it is the middle-length jingle, faster than long the long one (tuned with scripts/bell-check.mjs)
 */
export const BELL_TUNE={spring:60,length:0.11,damp:4.5,push:0.8,gravity:0.2,max:1.05,jingle:1.6,gap:0.13,mid:4,long:8.5}

const T=BELL_TUNE
/** d: which way it hangs (item space), w: how that turns; e, ev: how far it is off its resting way, and how fast that changes */
interface State{d:THREE.Vector3;w:THREE.Vector3;last:THREE.Vector3;vel:THREE.Vector3;peak:number;e:THREE.Vector3;ev:THREE.Vector3}
const g=new THREE.Vector3(),r=new THREE.Vector3(),h=new THREE.Vector3(),v=new THREE.Vector3(),acc=new THREE.Vector3(),tan=new THREE.Vector3()
const inv=new THREE.Matrix4(),ax=new THREE.Vector3(),e=new THREE.Vector3(),ev=new THREE.Vector3()

export class BellSwing{
 private readonly s:State[]
 private fresh=true
 private quiet=0
 /** how fast the last jingling swing was (rad/s): for the lab */
 lastJingle=0
 constructor(private readonly rig:Rig,private readonly sound:(name:SoundName,gain:number)=>void){
  this.s=rig.bells.map(()=>({d:new THREE.Vector3(),w:new THREE.Vector3(),last:new THREE.Vector3(),vel:new THREE.Vector3(),peak:0,e:new THREE.Vector3(),ev:new THREE.Vector3()}))
 }
 /** start again from rest (a jump in time, a test pose) */
 reset(){this.fresh=true;for(const b of this.rig.bells)b.dir=null}
 /** how far the bells swing now (rad, the most of them): for the lab */
 get swing(){let m=0;this.rig.bells.forEach(b=>{if(b.dir){this.rig.rigidDir(b,r);m=Math.max(m,Math.acos(Math.min(1,Math.max(-1,r.dot(b.dir)))))}});return m}

 /**
  * After the rig is solved: move the bells on by dt and turn them. world: the body's matrix in the world
  * (the bones' space -> world).
  */
 update(dt:number,world:THREE.Matrix4){
  const bells=this.rig.bells
  if(!bells.length)return
  const scale=Math.max(1e-3,ax.setFromMatrixColumn(world,0).length())
  inv.copy(world).invert()
  if(this.fresh||dt<=0){
   if(this.fresh||dt<0){
    bells.forEach((b,i)=>{const s=this.s[i];this.rig.rigidDir(b,s.d).transformDirection(world);s.w.set(0,0,0);s.vel.set(0,0,0);this.rig.hangNow(b,s.last).applyMatrix4(world);s.peak=0;s.e.set(0,0,0);s.ev.set(0,0,0);b.dir=null})
    this.fresh=false
    this.rig.placeBells()
   }
   return
  }
  this.quiet=Math.max(0,this.quiet-dt)
  const n=Math.max(1,Math.ceil(dt*240)),sdt=dt/n,L=T.length*scale
  let jingle=0
  bells.forEach((b,i)=>{
   const s=this.s[i]
   this.rig.rigidDir(b,r).transformDirection(world)
   this.rig.hangNow(b,h).applyMatrix4(world)
   v.subVectors(h,s.last).divideScalar(dt)
   acc.subVectors(v,s.vel).divideScalar(dt)
   if(acc.length()>80)acc.setLength(80)        // a jump in place (teleport): not a shove
   s.last.copy(h);s.vel.copy(v)
   // what pulls the bell: gravity (a little) and the collar's acceleration (the other way)
   g.set(0,-9.8*T.gravity,0).addScaledVector(acc,-T.push)
   for(let k=0;k<n;k++){
    tan.copy(g).addScaledVector(s.d,-g.dot(s.d)).divideScalar(L)
    tan.addScaledVector(r,T.spring).addScaledVector(s.d,-T.spring*r.dot(s.d))
    s.w.addScaledVector(tan,sdt).multiplyScalar(Math.exp(-T.damp*sdt))
    s.d.addScaledVector(s.w,sdt).normalize()
    s.w.addScaledVector(s.d,-s.w.dot(s.d))
    // held off the neck
    const a=Math.acos(Math.min(1,Math.max(-1,s.d.dot(r))))
    if(a>T.max){
     tan.copy(s.d).addScaledVector(r,-s.d.dot(r)).normalize()
     s.d.copy(r).multiplyScalar(Math.cos(T.max)).addScaledVector(tan,Math.sin(T.max))
     const out=s.w.dot(tan);if(out>0)s.w.addScaledVector(tan,-out*1.4)
    }
   }
   // a swing turning back (against the collar, not with the neck turning): how fast it was going
   e.subVectors(s.d,r);ev.subVectors(e,s.e).divideScalar(dt)
   if(ev.dot(s.ev)<0){if(s.peak>T.jingle)jingle=Math.max(jingle,s.peak);s.peak=0}
   else s.peak=Math.max(s.peak,ev.length())
   s.e.copy(e);s.ev.copy(ev)
   b.dir=(b.dir??new THREE.Vector3()).copy(s.d).transformDirection(inv)
  })
  this.rig.placeBells()
  if(jingle>0&&this.quiet<=0){
   this.quiet=T.gap
   this.lastJingle=jingle
   const name:SoundName=jingle<T.mid?'bellStep':jingle<T.long?'bellSky':'bellShake'
   this.sound(name,Math.min(1,0.3+jingle/12))
  }
 }
}
