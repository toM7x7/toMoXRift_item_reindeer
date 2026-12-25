/**
 * The reindeer's skeleton: a pose (a flat list of numbers) -> one skinning matrix per bone.
 *
 * Every bone rests where the model file says (making/scripts/deergen.py), unrotated, so a bone's skinning matrix K
 * maps a point of the resting body to where it is now. The trunk, neck, head, ears and tail are turned joint by
 * joint (forward kinematics). The legs are placed by where each toe should be and how far the hoof is tipped:
 * the shoulder blade and upper arm (or the thigh bone) swing part of the way towards the foot, then the lower two
 * bones are solved to reach it (two-bone IK); the knee of a foreleg (the carpus) folds forward, the hock folds back.
 *
 * Body space: the reindeer stands at the origin facing +Z, +X is its left, the ground is y = 0, metres.
 * Angles: pitch + = the front goes down (nose down; for a tail, down), yaw + = turns to its left, roll + = left side up.
 */
import * as THREE from 'three'

export interface RigBone{name:string;parent:string|null;pivot:number[]}
export interface Landmarks{toe:number[];heel:number[];fetlock:number[]}
export interface RigData{bones:RigBone[];fore:Landmarks;hind:Landmarks;nose:number[];eye:number[];withers:number[];tailTip:number[];bells:number[][];hangers?:number[][];scale:number
 /** the middle of the saddle's seat; where the back's photo lies in the texture */
 saddle:number[];back:{v0:number;u1:number;x:number;du:number}}
/** one bell on the collar: where it hangs from (pivot), which way it hangs at rest, how it hangs now (null: as at rest) */
export interface Bell{bone:Bone;rest:THREE.Vector3;dir:THREE.Vector3|null}

export const CH=[
 // the trunk: the middle of it moved from rest and turned; the pelvis and chest turned on it
 'bx','by','bz','tPitch','tYaw','tRoll','pPitch','pYaw','pRoll','cPitch','cYaw','cRoll',
 // neck (two joints), head, jaw (open, sideways), ears (back + / forward -, out-and-down), tail (down +, sideways)
 'n1Pitch','n1Yaw','n2Pitch','n2Yaw','hPitch','hYaw','hRoll','jaw','jawSide','earLb','earLd','earRb','earRd','tailPitch','tailYaw',
 // toes (body space) and how far each hoof is tipped (+ = heel up, toe down): fore left/right, hind left/right
 'flx','fly','flz','fla','frx','fry','frz','fra','hlx','hly','hlz','hla','hrx','hry','hrz','hra',
 // how much the shoulder blade / thigh bone follow the foot (1 = as usual)
 'swingF','swingH',
 // how far each foreleg is folded (0..1 = onto its knee, 1..2 = and the shoulder down with it), and the hind legs (0..1)
 'foldFl','foldFr','foldH',
] as const
export type Ch=typeof CH[number]
export type Pose=Record<Ch,number>
export const newPose=():Pose=>{const p={} as Pose;for(const k of CH)p[k]=0;return p}
export function copyPose(out:Pose,a:Pose){for(const k of CH)out[k]=a[k];return out}
export function mixPose(out:Pose,a:Pose,b:Pose,w:number){for(const k of CH)out[k]=a[k]+(b[k]-a[k])*w;return out}

const X=new THREE.Vector3(1,0,0),Yv=new THREE.Vector3(0,1,0),Zv=new THREE.Vector3(0,0,1)
const v0=new THREE.Vector3(),v1=new THREE.Vector3(),v2=new THREE.Vector3(),v3=new THREE.Vector3(),v4=new THREE.Vector3(),v5=new THREE.Vector3()
const q0=new THREE.Quaternion(),q1=new THREE.Quaternion(),eu=new THREE.Euler()
const m0=new THREE.Matrix4(),m1=new THREE.Matrix4(),m2=new THREE.Matrix4()
const LAT=new THREE.Vector3(),POLE=new THREE.Vector3(),FWD=new THREE.Vector3()

export interface Bone{name:string;index:number;pivot:THREE.Vector3;parent:number;K:THREE.Matrix4}
type Side='L'|'R'

export class Rig{
 readonly bones:Bone[]=[]
 readonly byName=new Map<string,Bone>()
 readonly data:RigData
 /** rest toes (body space) of the left fore and hind legs; mirror x for the right */
 readonly toeF:THREE.Vector3;readonly toeH:THREE.Vector3
 private readonly fetF:THREE.Vector3;private readonly fetH:THREE.Vector3
 /** bone lengths: radius, cannon (fore); tibia, metatarsus (hind) */
 readonly lenF:[number,number];readonly lenH:[number,number]
 /** the bells, each on a bone of its own hanging from the collar (older model files have none) */
 readonly bells:Bell[]=[]

 constructor(data:RigData){
  this.data=data
  data.bones.forEach((b,i)=>{
   const bone:Bone={name:b.name,index:i,pivot:new THREE.Vector3().fromArray(b.pivot),parent:-1,K:new THREE.Matrix4()}
   this.bones.push(bone);this.byName.set(b.name,bone)
  })
  data.bones.forEach((b,i)=>{if(b.parent)this.bones[i].parent=this.b(b.parent).index})
  this.toeF=new THREE.Vector3().fromArray(data.fore.toe);this.toeH=new THREE.Vector3().fromArray(data.hind.toe)
  this.fetF=new THREE.Vector3().fromArray(data.fore.fetlock);this.fetH=new THREE.Vector3().fromArray(data.hind.fetlock)
  const P=(n:string)=>this.b(n).pivot
  this.lenF=[P('radL').distanceTo(P('canL')),P('canL').distanceTo(P('fhoofL'))]
  this.lenH=[P('tibL').distanceTo(P('metL')),P('metL').distanceTo(P('hhoofL'))]
  for(let i=0;this.byName.has('bell'+i);i++){
   const bone=this.b('bell'+i)
   this.bells.push({bone,rest:new THREE.Vector3().fromArray(data.bells[i]).sub(bone.pivot).normalize(),dir:null})
  }
 }
 b(name:string):Bone{const b=this.byName.get(name);if(!b)throw new Error('reindeer: the model has no bone '+name);return b}
 K(name:string){return this.b(name).K}

 /** K = parent K * (turn about this bone's pivot) */
 private turn(name:string,parentK:THREE.Matrix4,pitch:number,yaw:number,roll:number){
  const b=this.b(name)
  q0.setFromEuler(eu.set(pitch,yaw,roll,'YXZ'))
  m0.makeTranslation(b.pivot.x,b.pivot.y,b.pivot.z)
  m1.makeRotationFromQuaternion(q0)
  m2.makeTranslation(-b.pivot.x,-b.pivot.y,-b.pivot.z)
  b.K.copy(parentK).multiply(m0).multiply(m1).multiply(m2)
  return b.K
 }

 solve(p:Pose){
  const loin=this.b('loin')
  // the middle of the trunk: moved and turned about its own pivot
  q0.setFromEuler(eu.set(p.tPitch,p.tYaw,p.tRoll,'YXZ'))
  m0.makeTranslation(loin.pivot.x+p.bx,loin.pivot.y+p.by,loin.pivot.z+p.bz).multiply(m1.makeRotationFromQuaternion(q0)).multiply(m2.makeTranslation(-loin.pivot.x,-loin.pivot.y,-loin.pivot.z))
  loin.K.copy(m0)
  const pelvis=this.turn('pelvis',loin.K,p.pPitch,p.pYaw,p.pRoll)
  const chest=this.turn('chest',loin.K,p.cPitch,p.cYaw,p.cRoll)
  const neck=this.turn('neck',chest,p.n1Pitch,p.n1Yaw,0)
  const neck2=this.turn('neck2',neck,p.n2Pitch,p.n2Yaw,0)
  const head=this.turn('head',neck2,p.hPitch,p.hYaw,p.hRoll)
  this.turn('jaw',head,p.jaw,p.jawSide,0)
  // ears: back about the side axis, out-and-down about the axis along the head
  this.turn('earL',head,-p.earLb,0,-p.earLd)
  this.turn('earR',head,-p.earRb,0,p.earRd)
  this.turn('tail',pelvis,p.tailPitch,p.tailYaw,0)
  this.placeBells()
  this.fore('L',chest,p.flx,p.fly,p.flz,p.fla,p.swingF,p.foldFl)
  this.fore('R',chest,p.frx,p.fry,p.frz,p.fra,p.swingF,p.foldFr)
  this.hind('L',pelvis,p.hlx,p.hly,p.hlz,p.hla,p.swingH,p.foldH)
  this.hind('R',pelvis,p.hrx,p.hry,p.hrz,p.hra,p.swingH,p.foldH)
 }

 /**
  * The bells: each hangs where the collar is now (the collar goes 3/4 with the neck, 1/4 with the chest) and turns
  * with the neck, then from there to the way it swings (bell.dir, body space). Call again after changing a dir.
  */
 placeBells(){
  if(!this.bells.length)return
  const neck=this.K('neck')
  q1.setFromRotationMatrix(m2.extractRotation(neck))
  for(const bell of this.bells){
   const p=bell.bone.pivot
   this.hangNow(bell,v0)
   v1.copy(bell.rest).applyQuaternion(q1)
   q0.identity()
   if(bell.dir)q0.setFromUnitVectors(v1,bell.dir)
   q0.multiply(q1)
   bell.bone.K.makeTranslation(v0.x,v0.y,v0.z).multiply(m1.makeRotationFromQuaternion(q0)).multiply(m0.makeTranslation(-p.x,-p.y,-p.z))
  }
 }
 /** where a bell hangs from now (body space) */
 hangNow(bell:Bell,out:THREE.Vector3){
  const p=bell.bone.pivot
  return out.copy(p).applyMatrix4(this.K('neck')).multiplyScalar(0.75).add(v5.copy(p).applyMatrix4(this.K('chest')).multiplyScalar(0.25))
 }
 /** which way a bell would hang if it did not swing (body space) */
 rigidDir(bell:Bell,out:THREE.Vector3){
  q0.setFromRotationMatrix(m2.extractRotation(this.K('neck')))
  return out.copy(bell.rest).applyQuaternion(q0)
 }

 /** a point of the resting body where it is now (with the given bone's matrix) */
 point(name:string,rest:THREE.Vector3,out:THREE.Vector3){return out.copy(rest).applyMatrix4(this.K(name))}

 /**
  * Where the fetlock goes for a toe at (x, y, z) and a hoof tipped by `a` (rotating the hoof about its toe).
  * rest toe / rest fetlock of this leg (left; x mirrored for the right).
  */
 private fetlockFor(toeRest:THREE.Vector3,fetRest:THREE.Vector3,s:number,x:number,y:number,z:number,a:number,out:THREE.Vector3){
  v0.set(fetRest.x*s-toeRest.x*s,fetRest.y-toeRest.y,fetRest.z-toeRest.z).applyAxisAngle(X,a)
  return out.set(x,y,z).add(v0)
 }

 /** a bone between two points: K maps its resting segment (pivot -> restEnd) onto (from -> to), keeping `lateral` to its side */
 private place(name:string,restEnd:THREE.Vector3,from:THREE.Vector3,to:THREE.Vector3,lateralRest:THREE.Vector3,lateralNow:THREE.Vector3){
  const b=this.b(name)
  basis(m0,v4.subVectors(restEnd,b.pivot),lateralRest)
  basis(m1,v5.subVectors(to,from),lateralNow)
  m1.multiply(m0.transpose())
  m1.setPosition(0,0,0)
  b.K.makeTranslation(from.x,from.y,from.z).multiply(m1).multiply(m2.makeTranslation(-b.pivot.x,-b.pivot.y,-b.pivot.z))
 }

 private fore(sd:Side,chest:THREE.Matrix4,x:number,y:number,z:number,a:number,follow:number,fold:number){
  const s=sd==='L'?1:-1,P=(n:string)=>this.b(n+sd).pivot
  const top=v1.copy(P('scap')).applyMatrix4(chest)
  q1.setFromRotationMatrix(m2.extractRotation(chest))
  LAT.copy(X).applyQuaternion(q1);FWD.copy(Zv).applyQuaternion(q1)
  const fet=this.fetlockFor(this.toeF,this.fetF,s,x,y,z,a,v2)
  // how far the leg has swung: the angle (about the side axis) between top->fetlock at rest and now
  v3.copy(P('fhoof')).sub(P('scap')).applyQuaternion(q1)
  v4.subVectors(fet,top)
  const sw=signedAngle(v3,v4,LAT)*(follow||1)
  // the shoulder blade turns with ~40% of it, the upper arm with another ~35%
  const sh=v5.copy(P('hum')).sub(P('scap')).applyQuaternion(q1).applyAxisAngle(LAT,sw*0.4).add(top)
  const shoulder=new THREE.Vector3().copy(sh)
  let elbow=new THREE.Vector3().copy(P('rad')).sub(P('hum')).applyQuaternion(q1).applyAxisAngle(LAT,sw*0.75).add(shoulder)
  const [l1,l2]=this.lenF
  // out of reach: bring the elbow round towards the foot (a few steps)
  for(let i=0;i<6&&elbow.distanceTo(fet)>(l1+l2)*0.998;i++){
   const more=signedAngle(v3.subVectors(elbow,shoulder),v4.subVectors(fet,shoulder),LAT)*0.35
   elbow.sub(shoulder).applyAxisAngle(LAT,more).add(shoulder)
  }
  POLE.copy(FWD)
  const carpus=twoBone(elbow,fet,l1,l2,POLE,new THREE.Vector3())
  if(fold>0){
   const low=Math.min(1,fold),up=Math.max(0,fold-1),was=[top.clone(),shoulder.clone(),elbow.clone(),carpus.clone(),fet.clone()]
   bend(was,1,shoulder,top,v0.set(0.10*s,-0.86,0.50),up)
   bend(was,2,elbow,shoulder,v0.set(0.14*s,-0.42,-0.90),up)
   bend(was,3,carpus,elbow,toGround(elbow.y,KNEE_Y,l1,0.12*s,1),low)
   a+=(2.0-a)*low
   bend(was,4,fet,carpus,toGround(carpus.y,FET_Y,l2,0.03*s,-1),low)
   keepUp(fet,carpus,l2,clearance(this.toeF,this.fetF,a),FET_Y)
  }
  v0.copy(X).multiplyScalar(s)
  this.place('scap'+sd,P('hum'),top,shoulder,v0,LAT.clone().multiplyScalar(s))
  this.place('hum'+sd,P('rad'),shoulder,elbow,v0,LAT.clone().multiplyScalar(s))
  this.place('rad'+sd,P('can'),elbow,carpus,v0,LAT.clone().multiplyScalar(s))
  this.place('can'+sd,P('fhoof'),carpus,fet,v0,LAT.clone().multiplyScalar(s))
  this.hoof('fhoof'+sd,fet,a)
 }

 private hind(sd:Side,pelvis:THREE.Matrix4,x:number,y:number,z:number,a:number,follow:number,fold:number){
  const s=sd==='L'?1:-1,P=(n:string)=>this.b(n+sd).pivot
  const hip=v1.copy(P('fem')).applyMatrix4(pelvis)
  q1.setFromRotationMatrix(m2.extractRotation(pelvis))
  LAT.copy(X).applyQuaternion(q1);FWD.copy(Zv).applyQuaternion(q1)
  const fet=this.fetlockFor(this.toeH,this.fetH,s,x,y,z,a,v2)
  v3.copy(P('hhoof')).sub(P('fem')).applyQuaternion(q1)
  v4.subVectors(fet,hip)
  const sw=signedAngle(v3,v4,LAT)*(follow||1)
  const [l1,l2]=this.lenH
  const restT=new THREE.Vector3().copy(P('tib')).sub(P('fem')).applyQuaternion(q1)
  let fem=sw*0.55,stifle=new THREE.Vector3(),hock=new THREE.Vector3()
  const restHock=angleAt(P('tib'),P('met'),P('hhoof'))
  // the stifle and the hock bend together (the reciprocal apparatus): a folded hock pulls the stifle forward
  for(let i=0;i<3;i++){
   stifle.copy(restT).applyAxisAngle(LAT,fem).add(hip)
   for(let j=0;j<6&&stifle.distanceTo(fet)>(l1+l2)*0.998;j++){
    const more=signedAngle(v3.subVectors(stifle,hip),v4.subVectors(fet,hip),LAT)*0.35
    fem+=more;stifle.copy(restT).applyAxisAngle(LAT,fem).add(hip)
   }
   POLE.copy(FWD).negate()
   twoBone(stifle,fet,l1,l2,POLE,hock)
   const flex=restHock-angleAt(stifle,hock,fet)
   if(i<2)fem=sw*0.55-flex*0.45
  }
  if(fold>0){
   const was=[hip.clone(),stifle.clone(),hock.clone(),fet.clone()]
   bend(was,1,stifle,hip,v0.set(0.27*s,-0.62,0.62),fold)
   bend(was,2,hock,stifle,toGround(stifle.y,HOCK_Y,l1,0.04*s,-1),fold)
   keepUp(hock,stifle,l1,HOCK_Y,HOCK_Y)
   a+=(-0.15-a)*fold
   bend(was,3,fet,hock,toGround(hock.y,FET_HY,l2,0.02*s,1),fold)
   keepUp(fet,hock,l2,clearance(this.toeH,this.fetH,a),FET_HY)
  }
  v0.copy(X).multiplyScalar(s)
  const lat=LAT.clone().multiplyScalar(s)
  this.place('fem'+sd,P('tib'),hip,stifle,v0,lat)
  this.place('tib'+sd,P('met'),stifle,hock,v0,lat)
  this.place('met'+sd,P('hhoof'),hock,fet,v0,lat)
  this.hoof('hhoof'+sd,fet,a)
 }

 /** the hoof: at the fetlock, tipped by a about the side axis (flat on the ground at 0) */
 private hoof(name:string,fet:THREE.Vector3,a:number){
  const b=this.b(name)
  m1.makeRotationAxis(X,a)
  b.K.makeTranslation(fet.x,fet.y,fet.z).multiply(m1).multiply(m2.makeTranslation(-b.pivot.x,-b.pivot.y,-b.pivot.z))
 }
}

/** rotation matrix whose columns are (lateral', along, lateral' x along), lateral' = lateral made square to along */
function basis(out:THREE.Matrix4,along:THREE.Vector3,lateral:THREE.Vector3){
 const y=along.clone().normalize()
 const x=lateral.clone().addScaledVector(y,-lateral.dot(y))
 if(x.lengthSq()<1e-10)x.set(1,0,0)
 x.normalize()
 const z=new THREE.Vector3().crossVectors(x,y)
 return out.makeBasis(x,y,z)
}
/** the angle from a to b about axis (both projected onto the plane square to it) */
function signedAngle(a:THREE.Vector3,b:THREE.Vector3,axis:THREE.Vector3){
 const pa=a.clone().addScaledVector(axis,-a.dot(axis)),pb=b.clone().addScaledVector(axis,-b.dot(axis))
 return Math.atan2(new THREE.Vector3().crossVectors(pa,pb).dot(axis),pa.dot(pb))
}
function angleAt(a:THREE.Vector3,b:THREE.Vector3,c:THREE.Vector3){
 const u=a.clone().sub(b).normalize(),w=c.clone().sub(b).normalize()
 return Math.acos(Math.max(-1,Math.min(1,u.dot(w))))
}
/** two bones from s to w; the middle joint sticks out towards pole. Returns it in out (w is pulled in if out of reach) */
function twoBone(s:THREE.Vector3,w:THREE.Vector3,l1:number,l2:number,pole:THREE.Vector3,out:THREE.Vector3){
 const dir=w.clone().sub(s)
 let d=dir.length()
 const max=l1+l2-1e-4,min=Math.abs(l1-l2)+1e-4
 if(d<1e-6){dir.set(0,-1,0);d=min}else dir.divideScalar(d)
 d=Math.min(max,Math.max(min,d))
 const p=pole.clone().addScaledVector(dir,-pole.dot(dir))
 if(p.lengthSq()<1e-10)p.set(0,0,1).addScaledVector(dir,-dir.z)
 p.normalize()
 const a=(l1*l1-l2*l2+d*d)/(2*d),h=Math.sqrt(Math.max(0,l1*l1-a*a))
 return out.copy(s).addScaledVector(dir,a).addScaledVector(p,h)
}

/**
 * Legs folded under it. The upper bones are turned a set way (the thigh forwards beside the belly); below them, each
 * bone is laid to where the ground is: the front knees and the hocks rest on it, whatever height the body is at just
 * then. Fore: the forearm forwards, the cannon back under it, sole up. Hind: the shank back, the cannon forwards.
 */
const KNEE_Y=0.052,HOCK_Y=0.058,FET_Y=0.078,FET_HY=0.1
/** the way of a bone of length len from height y down to height to: sideways x, the rest forwards (+1) or back (-1) */
function toGround(y:number,to:number,len:number,x:number,ahead:number){
 const down=Math.max(-1,Math.min(0.985,(y-to)/len))
 return v0.set(x,-down,ahead*Math.sqrt(Math.max(0.02,1-down*down-x*x)))
}
/** joint i (out, which hangs from `from`) turned towards the way `to`, keeping its bone's length (was: the joints before) */
function bend(was:THREE.Vector3[],i:number,out:THREE.Vector3,from:THREE.Vector3,to:THREE.Vector3,k:number){
 const d=was[i].clone().sub(was[i-1]),len=d.length()
 q0.setFromUnitVectors(d.divideScalar(len||1),v3.copy(to).normalize())
 q1.identity().slerp(q0,k)
 out.copy(d).applyQuaternion(q1).multiplyScalar(len).add(from)
}
/** how high the fetlock must be for the toe of a hoof tipped by a to be clear of the ground */
const clearance=(toe:THREE.Vector3,fet:THREE.Vector3,a:number)=>(fet.y-toe.y)*Math.cos(a)+(toe.z-fet.z)*Math.sin(a)
/** the far end of a bone (from -> joint, length len) not lower than need (at least `least`): it swings up, the same way out */
function keepUp(joint:THREE.Vector3,from:THREE.Vector3,len:number,need:number,least:number){
 const y=Math.max(need,least)
 if(joint.y>=y)return
 const up=Math.max(-0.999,Math.min(0.999,(y-from.y)/len)),x=joint.x-from.x,z=joint.z-from.z,flat=Math.hypot(x,z)||1e-6,k=Math.sqrt(1-up*up)*len/flat
 joint.set(from.x+x*k,from.y+up*len,from.z+z*k)
}
