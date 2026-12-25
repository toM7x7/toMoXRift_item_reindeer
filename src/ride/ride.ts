/**
 * Where the reindeer is when it is ridden or left to itself, and what hangs on that: the saddle seat, the sled and
 * its seat. Everything here is in the item's space, worked out on every screen.
 *
 * The platform's Vehicle keeps one pose for everybody (base). While somebody drives, the reindeer stands exactly on it
 * (its nose is the Vehicle's -Z). Left to itself, it lives around it: the brain's patch is centred on the base.
 */
import * as THREE from 'three'
import type {DeerActor} from '../deer/actor'
import {beginDrive,castDown,createDriveState,endDrive,stepDrive} from './drive'
import type {RapierApi} from './optional'
import type {SeatControlInput} from '@xrift/world-components'
import {Sled,type Ground} from './sled'

const PI=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),Math.PI),ONE=new THREE.Vector3(1,1,1),Y=new THREE.Vector3(0,1,0)
const e=new THREE.Euler(),q=new THREE.Quaternion(),v=new THREE.Vector3(),w=new THREE.Vector3(),m=new THREE.Matrix4(),inv=new THREE.Matrix4(),body=new THREE.Matrix4()
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
const yawOf=(x:THREE.Quaternion)=>e.setFromQuaternion(x,'YXZ').y
const clamp=(x:number,a:number,b:number)=>x<a?a:x>b?b:x
const STANDING={down:false,at:-99}

export class Ride{
 readonly drive=createDriveState()
 readonly sled:Sled
 /** where it is drawn (its nose +Z) */
 readonly at=new THREE.Vector3()
 readonly q=new THREE.Quaternion()
 yaw=0
 speed=0;turn=0;vy=0;air=false
 private readonly placed=new THREE.Matrix4()
 private mode:'alone'|'ridden'|'worn'='alone'
 private blend=1
 private airFor=0;private groundFor=0
 private baseY=NaN;private wantY=0;private lookedAt=-Infinity
 private bob=new THREE.Vector3()
 private droveAt=-Infinity
 constructor(private actor:DeerActor,sledUrl:string,private group:THREE.Object3D,private physics:()=>RapierApi|null,onPop:(out:boolean,at:THREE.Vector3)=>void,prepare:(o:THREE.Object3D)=>Promise<unknown>=async()=>{}){
  this.sled=new Sled(sledUrl,actor.rig,onPop,prepare)
 }

 /** the driver's screen only (the Vehicle's onDrive) */
 onDrive(input:SeatControlInput,dt:number,base:THREE.Group,look:number,t:number){
  if(t-this.droveAt>0.5||t<this.droveAt||!this.drive.active){
   // somebody has just taken the reins: the Vehicle's pose starts from where the reindeer stands
   base.position.copy(this.at)
   base.quaternion.setFromAxisAngle(Y,this.yaw-Math.PI)
   beginDrive(this.drive,base)
  }
  this.droveAt=t
  stepDrive(this.drive,input,dt,base,this.physics(),look)
 }
 stopDriving(){endDrive(this.drive)}

 /** worn: the wearer stands at feet (item space), the body faces yaw (item space) */
 worn(feet:THREE.Vector3,yaw:number,air:boolean){
  this.mode='worn'
  this.at.copy(feet);this.yaw=yaw;this.q.setFromAxisAngle(Y,yaw);this.air=air
  this.placed.compose(this.at,this.q,ONE).multiply(this.actor.bodyMatrix(body))
 }

 /** somebody drives it */
 ridden(base:THREE.Object3D,t:number,dt:number){
  const a=this.actor
  if(this.mode!=='ridden'){this.mode='ridden';this.blend=0;this.speed=this.turn=this.vy=0;this.air=false;this.airFor=this.groundFor=0}
  // (the pose from the driver's screen arrives a little late: it goes over to it instead of jumping)
  this.blend=Math.min(1,this.blend+dt/0.5)
  const k=this.blend>=1?1:this.blend*this.blend
  v.copy(this.at);const yaw0=this.yaw
  this.at.lerp(base.position,k);this.q.slerp(q.copy(base.quaternion).multiply(PI),k)
  this.yaw=yawOf(this.q)
  if(dt>0){
   w.subVectors(this.at,v)
   const s=(w.x*Math.sin(this.yaw)+w.z*Math.cos(this.yaw))/dt,far=w.length()>2
   if(!far){this.speed+=(s-this.speed)*Math.min(1,dt*8);this.vy+=(w.y/dt-this.vy)*Math.min(1,dt*6)}
   this.turn+=(wrap(this.yaw-yaw0)/dt-this.turn)*Math.min(1,dt*6)
   const p=this.physics(),under=p?this.below(p,this.at,0.5,0.42):0
   if(under===null){this.airFor+=dt;this.groundFor=0}else{this.groundFor+=dt;this.airFor=0}
   if(this.airFor>0.08)this.air=true
   if(this.groundFor>0.06)this.air=false
  }
  a.drive({t,speed:this.speed,turn:this.turn,gazeYaw:clamp(this.turn*0.35,-0.5,0.5),gazePitch:0,lie:STANDING,air:this.air,vy:this.vy})
  const o=a.object
  o.visible=true;o.matrixAutoUpdate=false
  o.matrix.compose(this.at,this.q,ONE);o.matrixWorldNeedsUpdate=true
  a.afterPlace(o.matrix)
  this.placed.multiplyMatrices(o.matrix,a.bodyMatrix(body))
 }

 /** left to itself; people: eyes around it (item space; changed to its own) */
 alone(base:THREE.Object3D,t:number,dt:number,people:THREE.Vector3[],stay:boolean){
  const a=this.actor,by=yawOf(base.quaternion),was=this.mode
  if(!Number.isFinite(this.baseY))this.baseY=this.wantY=base.position.y
  if(was!=='alone'){
   this.mode='alone'
   if(was==='ridden')this.baseY=this.at.y
   v.copy(this.at).sub(base.position).applyAxisAngle(Y,-by)
   a.placeAt(v.x,v.z,wrap(this.yaw-by),t)
   if(was==='ridden')a.play('greet',t)
   this.lookedAt=-Infinity
  }
  // left on a slope, on a roof or in the air: down to whatever is under it
  const moved=base.position.lengthSq()>1e-6
  if(!moved)this.wantY=base.position.y
  else if(t-this.lookedAt>0.5||t<this.lookedAt){
   this.lookedAt=t
   const p=this.physics(),d=p?this.below(p,v.set(base.position.x,this.baseY,base.position.z),0.6,80):null
   this.wantY=d===null?this.baseY:this.baseY-d
  }
  const dy=this.wantY-this.baseY
  this.baseY+=clamp(dy,-3*dt,3*dt)
  const o=a.object
  o.position.set(base.position.x,this.baseY,base.position.z);o.rotation.set(0,by,0)
  for(const p of people)p.sub(o.position).applyAxisAngle(Y,-by)
  a.update({t,people,stay})
  this.placed.multiplyMatrices(o.matrix,a.bodyMatrix(body))
  this.at.setFromMatrixPosition(this.placed);this.at.y=this.baseY
  this.yaw=wrap(a.yaw+by);this.q.setFromAxisAngle(Y,this.yaw)
  this.speed=0;this.air=Math.abs(dy)>0.4
 }

 /** after the above, every frame: the sled follows, and the two seats go where they belong (children of base) */
 follow(base:THREE.Object3D,back:THREE.Object3D|null,sledSeat:THREE.Object3D|null,dt:number,sledOut:boolean,reins:boolean,fitBack:THREE.Vector3,fitSled:THREE.Vector3){
  const p=this.physics()
  e.setFromQuaternion(this.q,'YXZ')
  const ground:Ground=(x,y,z)=>{if(!p)return this.at.y;const d=this.below(p,v.set(x,y,z),0.7,2.5);return d===null?null:y-d}
  this.sled.update(dt,sledOut,{x:this.at.x,y:this.at.y,z:this.at.z,yaw:this.yaw,pitch:e.x},this.placed,this.air,ground,reins)
  base.updateMatrix();inv.copy(base.matrix).invert()
  if(back){
   // the saddle now; the bounce of its back reaches the rider only partly (easier on the stomach, in VR above all)
   const s=this.actor.rig.data.saddle
   w.fromArray(s);this.actor.rig.point('loin',v.fromArray(s),v).sub(w)
   if(dt>0)this.bob.lerp(v,Math.min(1,dt*3.5))
   v.lerp(this.bob,0.6).add(w).applyMatrix4(this.placed)
   seat(back,v.add(w.copy(fitBack).applyAxisAngle(Y,this.yaw)),this.yaw)
  }
  if(sledSeat){
   if(this.sled.data)v.fromArray(this.sled.data.seat).applyMatrix4(m.makeRotationFromEuler(e.set(this.sled.pitch,this.sled.yaw,0,'YXZ'))).add(w.set(this.sled.x,this.sled.y,this.sled.z))
   else v.copy(this.at)
   seat(sledSeat,v.add(w.copy(fitSled).applyAxisAngle(Y,this.sled.yaw)),this.sled.yaw)
  }
 }
 /** how far the ground is under a point (item space): up = how far above it to start looking; null = nothing within down */
 private below(p:RapierApi,at:THREE.Vector3,up:number,down:number){
  const s=this.group.matrixWorld.getMaxScaleOnAxis()||1
  w2.copy(at).applyMatrix4(this.group.matrixWorld)
  const d=castDown(p,w2.x,w2.y+up*s,w2.z,(up+down)*s)
  return d===null||d<0.002?null:d/s-up
 }
 dispose(){this.sled.dispose()}
}
const w2=new THREE.Vector3()
/** put a seat's frame (its -Z is forwards) at a point of the item's space, level */
function seat(o:THREE.Object3D,p:THREE.Vector3,yaw:number){
 m.compose(p,q.setFromAxisAngle(Y,yaw+Math.PI),ONE).premultiply(inv)
 m.decompose(o.position,o.quaternion,o.scale);o.scale.setScalar(1)
 o.updateMatrix()
}
