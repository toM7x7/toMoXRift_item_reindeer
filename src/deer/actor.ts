/**
 * One reindeer: turns what the brain wants (brain.ts) into a pose every frame (motions.ts -> rig.ts) and draws it.
 * On its own it walks (or trots) to where the scene says, turns to face people, grazes, lies down, shakes itself;
 * Worn (wear.ts) or ridden (ride/), how fast it is taken picks the gait.
 * Changes of motion are cross-faded so nothing snaps.
 */
import * as THREE from 'three'
import {glanceAt,intentAt,sceneAt,seedOf,TERRITORY,type Intent} from './brain'
import {makeLook,type DeerLook,type DeerSource} from './model'
import {DURATION,LIE,MOTIONS,SKY_PUSH,SOUNDS,copyPose,footfalls,gaitAt,mixPose,newPose,skyRate,type Ctx,type Leg,type MotionName,type SoundName} from './motions'
import {SkyTrail} from './trail'
import {lighten} from './detail'
import {buildHitBoxes} from './hit'
import {BellSwing} from './bells'
import {Rig,type Pose} from './rig'

export interface ActorInput{
 t:number
 /** eyes of the people around, in object's own space */
 people:THREE.Vector3[]
 /** the sled is out: it waits where it is instead of wandering */
 stay?:boolean
}
/** worn or ridden: somebody drives it */
export interface DriveInput{
 t:number
 /** speed over the ground (m/s, this body's size), turning (rad/s), the wearer's look against the body */
 speed:number;turn:number;gazeYaw:number;gazePitch:number
 /** lying down (true) or standing (false), since when */
 lie:{down:boolean;at:number}
 /** the wearer is in the air (jumping, falling or flying), and climbing (+) or sinking (-) at vy m/s */
 air:boolean;vy:number
}
export interface ActorTest{motion:MotionName;ta?:number;phase?:number;stride?:number;step?:number;trot?:number;gallop?:number;climb?:number;side?:number;gazeYaw?:number;gazePitch?:number;set?:Partial<Pose>}
export interface ActorHooks{onSound?:(name:SoundName,gain:number)=>void}

const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
const clamp=(x:number,a:number,b:number)=>x<a?a:x>b?b:x
const ease=(x:number)=>{x=clamp(x,0,1);return x*x*(3-2*x)}
const frac=(x:number)=>x-Math.floor(x)
/** worn: how much faster it lies down and gets up */
export const LIE_FAST=1.7
/** every pose of it is inside this (antlers up, rearing, stretched out) */
const ROOM=new THREE.Sphere(new THREE.Vector3(0,1.05,0.25),2)

export class DeerActor{
 /** add this to the scene (item space) */
 readonly object=new THREE.Group()
 readonly rig:Rig
 readonly pose=newPose()
 x=0;z=0;yaw=0
 motion:MotionName='idle'
 intent:Intent|null=null
 test:ActorTest|null=null
 readonly look:DeerLook
 private readonly body=new THREE.Group()
 private readonly bones:THREE.Bone[]=[]
 private readonly meshes:THREE.SkinnedMesh[]=[]
 private readonly seed:number
 private readonly from=newPose()
 private readonly target=newPose()
 readonly ctx:Ctx
 private started=false
 private last=0
 private fade=1;private fadeDur=0.4
 private prevTa=0
 private walking=false;private turning=false
 private phase=0;private stride=0;private trot=0;private gallop=0
 private speedNow=0
 private shot:{name:MotionName;t0:number}|null=null
 private doneScene=NaN
 private gazeYaw=0;private gazePitch=0
 /** worn: lifted off the ground (m) */
 lift=0
 /** the glints it leaves on the air: add trail.object to the item's group, beside object */
 readonly trail:SkyTrail
 /** what rays find (clicks): unseen boxes on the bones */
 readonly hitBoxes:THREE.Mesh[]
 /** can it be pressed now (to become it)? if not, rays go through it */
 pressable=true
 /** hooves that pushed off the air this frame (body space), to be turned into glints once the body is placed */
 private pushes:THREE.Vector3[]=[]
 private skyBlend=0
 /** the collar bells swinging, and what the next swing step needs */
 readonly bells:BellSwing
 private stepDt=0;private bellReset=true

 constructor(src:DeerSource,id:string,private readonly hooks:ActorHooks={}){
  this.rig=new Rig(src.rig)
  this.seed=seedOf(id)
  this.look=makeLook(src)
  const inverses:THREE.Matrix4[]=[]
  for(const b of this.rig.bones){
   const bone=new THREE.Bone()
   bone.name=b.name
   bone.matrixAutoUpdate=false
   this.body.add(bone)
   this.bones.push(bone)
   inverses.push(new THREE.Matrix4().makeTranslation(-b.pivot.x,-b.pivot.y,-b.pivot.z))
  }
  const skeleton=new THREE.Skeleton(this.bones,inverses)
  this.trail=new SkyTrail()
  for(const [geo,mat,name] of [[src.coat,this.look.coat,'coat'],[src.hard,this.look.hard,'hard']] as const){
   const mesh=new THREE.SkinnedMesh(geo,mat)
   mesh.name='reindeer-'+name
   mesh.castShadow=true;mesh.receiveShadow=true
   mesh.userData.full=src.full[name]
   // rays never test the drawn body (bending 47k triangles on the CPU per ray): the boxes below stand in
   mesh.raycast=()=>{}
   this.body.add(mesh)
   mesh.bind(skeleton,new THREE.Matrix4())
   lighten(mesh,ROOM)
   this.meshes.push(mesh)
  }
  this.hitBoxes=buildHitBoxes(src.rig,src.coat,this.bones,()=>this.pressable)
  // the soft red light round a red nose
  this.glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowMap(),color:'#ff2a18',transparent:true,opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}))
  this.glow.scale.setScalar(0.34);this.glow.visible=false;this.glow.raycast=()=>{}
  const hb=this.rig.b('head'),nose=src.rig.nose
  this.glow.position.set(-hb.pivot.x,nose[1]-hb.pivot.y,nose[2]+0.02-hb.pivot.z)
  this.bones[hb.index].add(this.glow)
  this.bells=new BellSwing(this.rig,(name,gain)=>this.hooks.onSound?.(name,gain))
  this.object.add(this.body)
  this.ctx={rig:this.rig,t:0,ta:0,side:1,gazeYaw:0,gazePitch:0,phase:0,stride:0,step:0,trot:0,gallop:0,turn:0,seed:this.seed,worn:false,climb:0}
 }
 dispose(){this.glow.material.dispose();this.look.dispose();this.trail.dispose();for(const h of this.hitBoxes)h.geometry.dispose();(this.hitBoxes[0]?.material as THREE.Material|undefined)?.dispose()}
 get meshList(){return this.meshes}

 // ---------------------------------------------------------------- on its own
 update(inp:ActorInput){
  const t=inp.t,c=this.ctx
  let dt=t-this.last
  const jumped=!this.started||dt<0||dt>1.5
  dt=jumped?0:Math.min(dt,0.1)
  this.last=t
  this.trail.update(dt)
  let near:THREE.Vector3|null=null,nearD=Infinity
  for(const p of inp.people){const d=Math.hypot(p.x-this.x,p.z-this.z);if(d<nearD){nearD=d;near=p}}
  const keen=nearD<3.6
  const k=sceneAt(t,this.seed)
  if(!this.intent||this.intent.scene!==k||jumped)this.intent=intentAt(t,this.seed,keen,k)
  const it=inp.stay&&!jumped?{...this.intent,x:this.x,z:this.z,face:this.yaw,action:this.intent.action==='lie'?null:this.intent.action}:this.intent
  if(jumped){
   this.x=it.x;this.z=it.z;this.yaw=it.face
   this.walking=this.turning=false;this.stride=0;this.shot=null;this.doneScene=NaN
   // something long that started before we arrived (lying down) is still going on
   for(const s of [intentAt(t,this.seed,keen,k-1),it]){
    const d=s.action?DURATION[s.action]??0:0
    if(s.action&&t>=s.start&&t<s.start+d){this.shot={name:s.action,t0:s.start};this.doneScene=s.scene;this.x=s.x;this.z=s.z}
   }
  }
  c.worn=false
  c.t=t;c.side=it.side;c.stride=0;c.step=0;c.trot=0;c.gallop=0;c.turn=0;c.phase=this.phase
  let name:MotionName='idle',ta=0
  if(this.test){
   const ts=this.test
   name=ts.motion;ta=ts.ta??0
   this.x=this.z=this.yaw=0
   c.phase=ts.phase??0;c.stride=ts.stride??1;c.step=ts.step??1;c.trot=ts.trot??0;c.gallop=ts.gallop??0;c.side=ts.side??1;c.climb=ts.climb??0
  }else{
   if(this.shot&&t-this.shot.t0>=(DURATION[this.shot.name]??0))this.shot=null
   const tx=it.x,tz=it.z
   const dx=tx-this.x,dz=tz-this.z,d=Math.hypot(dx,dz)
   if(!this.shot){
    if(!this.walking&&d>0.25)this.walking=true
    if(this.walking&&d<0.06)this.walking=false
   }
   const faceTo=inp.stay?this.yaw:keen&&near?Math.atan2(near.x-this.x,near.z-this.z):it.face
   const err=wrap(faceTo-this.yaw)
   if(this.walking||this.shot)this.turning=false
   else if(Math.abs(err)>0.5)this.turning=true
   else if(Math.abs(err)<0.08)this.turning=false
   if(this.shot){name=this.shot.name;ta=t-this.shot.t0}
   else if(this.walking||this.turning){
    name='walk'
    const e=this.walking?wrap(Math.atan2(dx,dz)-this.yaw):err
    const want=this.walking?(it.hurry||d>4?2.3:1.05)*clamp(1-Math.abs(e)/1.2,0.15,1)*Math.min(1,d/0.7+0.2):0.35
    this.speedNow+=(want-this.speedNow)*Math.min(1,dt*3)
    const turnRate=clamp(e*3,-1.4,1.4)
    this.yaw=wrap(this.yaw+turnRate*dt)
    const move=Math.min(this.walking?this.speedNow*dt:0,d)
    this.x+=Math.sin(this.yaw)*move;this.z+=Math.cos(this.yaw)*move
    this.stepGait(this.walking?this.speedNow:0.5,dt,turnRate)
   }else if(it.action&&t>=it.start&&t<it.end-1&&this.doneScene!==it.scene){
    this.shot={name:it.action,t0:t};this.doneScene=it.scene;name=it.action;ta=0
   }else name='idle'
   if(name!=='walk'){this.stride=0;this.speedNow=0}
  }
  // eyes
  let gy=0,gp=0
  if(this.test){gy=this.test.gazeYaw??0;gp=this.test.gazePitch??0}
  else if(near&&nearD<5){
   const who=near
   const hx=this.x+Math.sin(this.yaw)*0.9,hz=this.z+Math.cos(this.yaw)*0.9
   gy=clamp(wrap(Math.atan2(who.x-hx,who.z-hz)-this.yaw),-1.4,1.4)
   gp=clamp(Math.atan2(1.25-who.y,Math.max(0.4,Math.hypot(who.x-hx,who.z-hz))),-0.5,0.5)
  }else [gy,gp]=glanceAt(t,this.seed)
  const r=jumped?1:Math.min(1,dt*3.5)
  this.gazeYaw+=(gy-this.gazeYaw)*r;this.gazePitch+=(gp-this.gazePitch)*r
  c.gazeYaw=this.gazeYaw;c.gazePitch=this.gazePitch
  this.finish(name,ta,dt,jumped)
 }

 /** move the stride on and sound the feet that land */
 private stepGait(speed:number,dt:number,turn:number){
  const back=speed<0;speed=Math.abs(speed)
  const g=gaitAt(speed),k=Math.min(1,dt*4)
  this.stride+=(g.stride-this.stride)*k;this.trot+=(g.trot-this.trot)*k;this.gallop+=(g.gallop-this.gallop)*k
  const rate=this.stride>0.15?speed/(this.stride*1.2):g.rate
  const before=this.phase
  this.phase=frac(this.phase+dt*clamp(rate,0.55,2.4)*(back?-1:1))
  const loud=0.5+0.5*Math.min(1,speed/2)
  for(const [at,fore] of footfalls(this.trot,this.gallop)){
   if(!(back?crossed(this.phase,before,at):crossed(before,this.phase,at)))continue
   this.hooks.onSound?.('clop',loud*(fore?1:0.8))
   this.hooks.onSound?.('click',0.8)
  }
  const c=this.ctx
  c.phase=this.phase;c.stride=Math.max(this.stride,0.25);c.step=1;c.trot=this.trot;c.gallop=this.gallop;c.turn=turn
 }

 private finish(name:MotionName,ta:number,dt:number,jumped:boolean){
  const c=this.ctx
  if(name!==this.motion){
   copyPose(this.from,this.pose)
   this.fadeDur=name==='skyrun'||this.motion==='skyrun'?0.22:name==='walk'||this.motion==='walk'?0.35:name==='lying'||name==='getUp'||name==='lieDown'?0.25:0.45
   this.fade=0
   this.motion=name
   this.prevTa=ta-1e-3
  }
  c.ta=ta
  MOTIONS[name](this.target,c)
  if(this.test?.set)Object.assign(this.target,this.test.set)
  this.fade+=dt
  if(jumped||this.test){this.fade=this.fadeDur;copyPose(this.pose,this.target)}
  else mixPose(this.pose,this.from,this.target,ease(this.fade/this.fadeDur))
  const sounds=SOUNDS[name]
  if(sounds&&!this.test&&!jumped)for(const [at,sound,gain] of sounds)if(this.prevTa<at&&ta>=at&&ta-at<0.25)this.hooks.onSound?.(sound,gain)
  this.prevTa=ta
  this.started=true
  this.stepDt=dt;this.bellReset=jumped||!!this.test
  this.draw()
 }

 // ---------------------------------------------------------------- worn
 drive(d:DriveInput):MotionName{
  const t=d.t,c=this.ctx
  let dt=t-this.last
  const jumped=!this.started||dt<0||dt>1.5
  dt=jumped?0:Math.min(dt,0.1)
  this.last=t
  this.x=this.z=this.yaw=0
  c.worn=true
  c.t=t;c.side=1;c.stride=0;c.step=0;c.trot=0;c.gallop=0;c.turn=0;c.climb=0;c.phase=this.phase
  c.gazeYaw=d.gazeYaw;c.gazePitch=d.gazePitch
  this.trail.update(dt)
  let name:MotionName='idle',ta=0
  // (somebody inside does not want to wait: lying down and getting up go faster than when it does so by itself)
  const sinceLie=(t-d.lie.at)*LIE_FAST
  if(d.lie.down)[name,ta]=sinceLie<LIE.down?['lieDown',sinceLie]:['lying',sinceLie-LIE.down]
  else if(sinceLie>=0&&sinceLie<LIE.up)[name,ta]=['getUp',sinceLie]
  else if(d.air){
   // on the air: a gallop with nothing under it
   name='skyrun'
   const before=this.phase
   this.phase=frac(this.phase+dt*skyRate(d.speed))
   for(const [at,leg] of SKY_PUSH){
    if(!crossed(before,this.phase,at))continue
    this.pushes.push(this.hoofPoint(leg,new THREE.Vector3()))
   }
   c.phase=this.phase;c.stride=Math.min(1,d.speed/6);c.step=1;c.turn=d.turn;c.climb=d.vy
  }
  else if(Math.abs(d.speed)>0.12||Math.abs(d.turn)>0.5||this.stride>0.2){
   name='walk'
   this.stepGait(d.speed<-0.12?d.speed:Math.max(d.speed,Math.abs(d.turn)>0.5?0.5:0),dt,d.turn)
  }
  if(name!=='walk'){this.stride=0;this.trot=0;this.gallop=0}
  this.finish(name,ta,dt,jumped)
  return name
 }
 /**
  * worn: after the body has been placed, the hooves that pushed off the air leave their glints, where everyone sees
  * them (placed: the body's matrix in the item's space as everyone sees it, not the wearer's own first-person one)
  */
 afterPlace(placed:THREE.Matrix4){
  // (object.matrix is the one the wearer's body placed; body.matrix is its own pose's lift)
  this.body.updateMatrix()
  for(const p of this.pushes)this.trail.burst(p.applyMatrix4(this.body.matrix).applyMatrix4(placed))
  this.pushes.length=0
  this.swing(placed)
 }
 /**
  * The bells, after the body is placed in the item's space (space: object's matrix there): swing them on and turn
  * their bones. (The item's space, not the world: the wearer's own first-person matrix is not where everyone sees it.)
  */
 private swing(space:THREE.Matrix4){
  if(this.bellReset){this.bells.reset();this.bellReset=false}
  this.bells.update(this.stepDt,bodyM.multiplyMatrices(space,this.body.matrix))
  this.stepDt=0
  for(const bell of this.rig.bells){
   const b=bell.bone,bone=this.bones[b.index]
   bone.matrix.copy(b.K).multiply(m.makeTranslation(b.pivot.x,b.pivot.y,b.pivot.z))
   bone.matrixWorldNeedsUpdate=true
  }
 }
 /** its body's own matrix inside object (as last drawn) */
 bodyMatrix(out:THREE.Matrix4){this.body.updateMatrix();return out.copy(this.body.matrix)}
 /** the top of the saddle as it is drawn just now (world) */
 saddlePoint(out:THREE.Vector3){const b=this.rig.b('loin');return out.fromArray(this.rig.data.saddle).sub(b.pivot).applyMatrix4(this.bones[b.index].matrixWorld)}
 /** start a timed motion of its own now (shared time t) */
 play(name:MotionName,t:number){this.shot={name,t0:t}}
 /** a hoof's tip now (body space) */
 private hoofPoint(leg:Leg,out:THREE.Vector3){
  const fore=leg[0]==='f',side=leg[1]==='l'?'L':'R'
  const toe=fore?this.rig.toeF:this.rig.toeH
  return this.rig.point((fore?'fhoof':'hhoof')+side,out.set(toe.x*(side==='L'?1:-1),toe.y,toe.z),out)
 }

 /** the red nose: how brightly it glows (0 = its own nose) */
 setNose(k:number){this.look.uniforms.nose.value=k;this.glow.material.opacity=k*0.55;this.glow.visible=k>0.01&&!this.headHidden}
 headHidden=false
 private readonly glow:THREE.Sprite

 /** worn and seen by the wearer in first person: leave the head (and antlers, ears) out */
 setHeadHidden(hidden:boolean){this.look.uniforms.hideHead.value=hidden?1:0;this.headHidden=hidden;this.glow.visible=!hidden&&this.look.uniforms.nose.value>0.01}
 /** back to itself, standing where the wearer stood (item space), as of shared time t */
 placeAt(x:number,z:number,yaw:number,t:number){
  this.x=x;this.z=z;this.yaw=yaw;this.last=t;this.lift=0
  this.walking=this.turning=false;this.stride=0;this.shot=null;this.intent=null
  this.object.matrixAutoUpdate=true;this.object.matrix.identity();this.object.position.set(0,0,0);this.object.rotation.set(0,0,0);this.object.scale.setScalar(1)
  this.object.visible=true
  this.setHeadHidden(false)
 }

 private draw(){
  this.rig.solve(this.pose)
  for(let i=0;i<this.bones.length;i++){
   const b=this.rig.bones[i],bone=this.bones[i]
   bone.matrix.copy(b.K).multiply(m.makeTranslation(b.pivot.x,b.pivot.y,b.pivot.z))
   bone.matrixWorldNeedsUpdate=true
  }
  this.body.position.set(this.x,this.lift,this.z)
  this.body.rotation.y=this.yaw
  if(!this.ctx.worn){this.body.updateMatrix();this.object.updateMatrix();this.swing(this.object.matrix)}
 }

 /** the middle of the body, in the item's space */
 centre(out:THREE.Vector3){
  const c=Math.cos(this.yaw),s=Math.sin(this.yaw)
  return out.set(this.x+this.pose.bx*c+this.pose.bz*s,1.0+this.pose.by,this.z-this.pose.bx*s+this.pose.bz*c)
 }
 /** where the head is now (body space, after the last draw) */
 headPoint(out:THREE.Vector3){return this.rig.point('head',out.fromArray(this.rig.data.eye).setX(0),out)}
}
const m=new THREE.Matrix4(),bodyM=new THREE.Matrix4()
function crossed(a:number,b:number,at:number){return a<=b?a<at&&b>=at:a<at||b>=at}

let glowTexture:THREE.DataTexture|null=null
/** a round falloff, drawn once (64 px) */
function glowMap(){
 if(glowTexture)return glowTexture
 const n=64,data=new Uint8Array(n*n*4)
 for(let y=0;y<n;y++)for(let x=0;x<n;x++){
  const r=Math.min(1,Math.hypot(x-n/2+0.5,y-n/2+0.5)/(n/2)),k=Math.pow(1-r,2.4),i=(y*n+x)*4
  data[i]=data[i+1]=data[i+2]=255*k;data[i+3]=255
 }
 glowTexture=new THREE.DataTexture(data,n,n);glowTexture.magFilter=THREE.LinearFilter;glowTexture.minFilter=THREE.LinearFilter;glowTexture.needsUpdate=true
 return glowTexture
}
