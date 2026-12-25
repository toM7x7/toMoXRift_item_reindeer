/**
 * Whoever sits on it is put where the reindeer is, not where their own body or the network says. The platform seats
 * everybody by their avatar's measured height, and other people's riders arrive late: on a trotting reindeer they
 * would float, sink or trail behind the saddle. So for the length of each render the rider's hip joints are held at
 * the seat as it is drawn, and on its back the legs are opened astride (the platform's pose is that of a chair: the
 * shins would be inside its shoulders). Then everything goes back as it was; nothing the platform keeps is changed.
 *
 * The rider's own camera is the platform's: `fit` is how far the seat itself has to move so that camera and body
 * agree. It is learnt in the first moments after sitting down and then kept (in VR a lean must not drag the seat).
 */
import {Matrix4,Quaternion,Vector3,type Bone,type Camera,type Scene} from 'three'
import {managerFor,type RenderHook} from '../henshin/reader'
import {selectActorRig} from '../pose-lib/adapters/xrift.mjs'
import {ownBody} from '../henshin/reader'

export interface Rider{userId:string;isLocal:boolean;feet:Vector3;/** which way the reindeer faces (rad about +Y, 0 = +Z), its size in the world */yaw:number;scale:number;/** where the seat is drawn just now (world) */seat:(out:Vector3)=>void}
type Leg={upper:Bone;lower:Bone;foot:Bone}
const a=new Vector3(),b=new Vector3(),c=new Vector3(),d=new Vector3(),side=new Vector3(),fwd=new Vector3()
const q=new Quaternion(),qp=new Quaternion(),qFoot=new Quaternion(),m=new Matrix4()
/** half the width of the cloth where the knees come down, plus the thickness of a leg (m, the reindeer's own size) */
const KNEE_OUT=0.315

/** the hip joints are this far above the seat (a share of the thigh's length: a small avatar sits closer) */
const SIT=0.2
/** further off than this it is not sitting there (yet) */
const FAR=4
const FIT_S=1.5,FIT_MAX=1

export class RiderLegs{
 /** how far the seat has to move for this rider (item's own size; x to its left, z ahead) */
 readonly fit=new Vector3()
 private readonly off=new Vector3()
 private measured=false
 private fitting=0
 private hips:Bone|null=null
 private hipsAt:Vector3|null=null
 private legs:Leg[]=[]
 private rider:Rider|null=null
 private looked=-Infinity;private tries=0
 private saved:{bone:Bone;q:Quaternion}[]=[]
 private readonly mgr
 private readonly hook:RenderHook
 /** dev: the rider's skeleton was found */
 get found(){return this.legs.length===2}
 constructor(private scene:Scene,private astride=true){
  this.mgr=managerFor(scene)
  this.hook={before:(depth,camera)=>{if(depth===1){this.restore();this.apply(camera)}},after:depth=>{if(depth===1)this.restore()}}
  this.mgr.hooks.add(this.hook)
 }
 /** every frame: who is on its back (null: nobody) */
 set(r:Rider|null){
  if(!r){this.rider=null;this.legs=[];this.hips=null;this.looked=-Infinity;this.tries=0;return}
  if(this.rider?.userId!==r.userId){this.legs=[];this.hips=null;this.looked=-Infinity;this.tries=0;this.fit.set(0,0,0);this.fitting=0;this.measured=false}
  this.rider=r
  const t=performance.now()/1000
  if(this.legs.length&&!this.legs[0].upper.parent){this.legs=[];this.hips=null}
  // (a search goes through everybody's bones: further and further apart, for an avatar that cannot be read)
  if(!this.legs.length&&t-this.looked>Math.min(8,0.4*2**Math.max(0,this.tries-3))){
   this.looked=t;this.tries++
   const s=selectActorRig({scene:this.scene,userId:r.userId,isLocal:r.isLocal,feet:r.feet,exclude:ownBody})
   const bones=s.status==='ready'?s.rig?.bones:null
   if(bones)this.hips=bones.hips??null
   if(bones)this.legs=(['left','right'] as const).map(n=>({upper:bones[n+'UpperLeg'],lower:bones[n+'LowerLeg'],foot:bones[n+'Foot']})).filter(l=>l.upper&&l.lower&&l.foot)
  }
 }
 /** every frame, after set: my own seat closes in on where I should be sitting */
 learn(dt:number){
  const r=this.rider
  if(!r?.isLocal||!this.measured||this.fitting>=FIT_S||dt<=0)return
  this.fitting+=dt
  const s=Math.sin(r.yaw),k=Math.cos(r.yaw),o=this.off
  a.set(o.x*k-o.z*s,o.y,o.x*s+o.z*k).multiplyScalar((1-Math.exp(-dt*5))/r.scale)
  this.fit.add(a).clampLength(0,FIT_MAX)
  this.measured=false
 }
 private apply(camera:Camera|null){
  const r=this.rider
  if(!r||this.legs.length!==2)return
  side.set(Math.cos(r.yaw),0,-Math.sin(r.yaw));fwd.set(Math.sin(r.yaw),0,Math.cos(r.yaw))
  if(this.astride)for(const l of this.legs)for(const bone of [l.upper,l.lower,l.foot])this.saved.push({bone,q:bone.quaternion.clone()})
  const mid=c.set(0,0,0)
  let long=0
  for(const l of this.legs){mid.addScaledVector(a.setFromMatrixPosition(l.upper.matrixWorld),0.5);long+=b.setFromMatrixPosition(l.lower.matrixWorld).distanceTo(a)/2}
  r.seat(d);d.y+=long*SIT
  this.off.subVectors(d,mid)
  const near=this.off.length()<FAR*r.scale
  this.measured=near
  // (in my own headset the body stays with my head and hands: there only the seat is fitted)
  if(near&&this.hips?.parent&&!(r.isLocal&&(camera as {isArrayCamera?:boolean}|null)?.isArrayCamera)){
   this.hipsAt=this.hips.position.clone()
   a.setFromMatrixPosition(this.hips.matrixWorld).add(this.off)
   this.hips.position.copy(a.applyMatrix4(m.copy(this.hips.parent.matrixWorld).invert()))
   this.hips.updateMatrixWorld(true)
   mid.add(this.off)
  }
  if(!this.astride)return
  const midSide=mid.dot(side)
  for(const l of this.legs){
   a.setFromMatrixPosition(l.upper.matrixWorld);b.setFromMatrixPosition(l.lower.matrixWorld)
   qFoot.setFromRotationMatrix(m.extractRotation(l.foot.matrixWorld))
   const off=a.dot(side)-midSide,s=off<0?-1:1,thigh=b.distanceTo(a)
   if(thigh<1e-4)continue
   // out far enough for the knee to clear the body, the rest of the way forward and down
   const out=Math.min(0.88,Math.max(0.35,(KNEE_OUT*r.scale-Math.abs(off))/thigh)),rest=Math.sqrt(1-out*out)
   const want=new Vector3().addScaledVector(side,s*out).addScaledVector(fwd,rest*0.80);want.y-=rest*0.60
   aim(l.upper,b.sub(a),want)
   b.setFromMatrixPosition(l.lower.matrixWorld);d.setFromMatrixPosition(l.foot.matrixWorld)
   want.set(0,-1,0).addScaledVector(side,s*0.04).addScaledVector(fwd,-0.12)
   aim(l.lower,d.sub(b),want)
   // the foot keeps the way it was, turned out a little with the knee
   q.setFromAxisAngle(a.set(0,1,0),s*0.25).multiply(qFoot)
   qp.setFromRotationMatrix(m.extractRotation(l.foot.parent!.matrixWorld))
   l.foot.quaternion.copy(qp.invert().multiply(q))
   l.foot.updateMatrixWorld(true)
  }
 }
 private restore(){
  if(this.hipsAt&&this.hips){
   this.hips.position.copy(this.hipsAt);this.hipsAt=null
   if(!this.saved.length)this.hips.updateMatrixWorld(true)
  }
  if(!this.saved.length)return
  for(const s of this.saved)s.bone.quaternion.copy(s.q)
  if(this.hips)this.hips.updateMatrixWorld(true);else for(const l of this.legs)l.upper.updateMatrixWorld(true)
  this.saved.length=0
 }
 dispose(){this.restore();this.mgr.hooks.delete(this.hook);if(!this.mgr.hooks.size)this.mgr.dispose()}
}

/** turn a bone so that the way it points now (from) becomes `to` (world) */
export function aim(bone:Bone,from:Vector3,to:Vector3){
 q.setFromUnitVectors(from.normalize(),to.normalize())
 qp.setFromRotationMatrix(m.extractRotation(bone.matrixWorld));q.multiply(qp)
 qp.setFromRotationMatrix(m.extractRotation(bone.parent!.matrixWorld))
 bone.quaternion.copy(qp.invert().multiply(q))
 bone.updateMatrixWorld(true)
}
