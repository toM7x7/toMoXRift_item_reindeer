import {Canvas,useFrame,useThree} from '@react-three/fiber'
import {CuboidCollider,Physics,RigidBody} from '@react-three/rapier'
import {DevEnvironment} from '@xrift/world-components/dev'
import {ItemProvider,LAYERS,XRiftProvider,type ItemPlacer,type PlayerMovement,type SeatContextValue,type SeatControlInput,type SeatEntry,type VehiclePose,type UsersContextValue} from '@xrift/world-components'
import {useMemo} from 'react'
import {createRoot} from 'react-dom/client'
import * as THREE from 'three'
import {clone as cloneSkinned} from 'three/addons/utils/SkeletonUtils.js'
import {selectActorRig} from './pose-lib/adapters/xrift.mjs'
import {ownBody} from './henshin/reader'
import {Item} from './Item'
import type {ActorTest,DeerActor} from './deer/actor'
import {gaitAt} from './deer/motions'
import {BELL_TUNE} from './deer/bells'
import type {WearBridge} from './wear'
import type {Ride} from './ride/ride'
import {aim,type RiderLegs} from './ride/legs'
import {DevVrmAvatar,type DevPerson} from './dev/vrm-avatar'
import {inspectHumanoidRigs,prepareRig,type PreparedRig} from './pose-lib/vendor/render-pose.mjs'
import {authoringRig} from './pose-lib/authoring/rig.mjs'
import {applyAuthoredPose} from './pose-lib/authoring/solve.mjs'
import {sampleKeyPose,sampleRoutine,KEY_NAMES} from './dev-motion/taiso'
import mannequinUrl from '../dev-assets/mannequin.glb?url'

// (no query)  walk around it in the official DevEnvironment (click it to become it, its saddle to ride it)
// ?lab        a fixed camera, driven from window.__deer (scripts/capture.mjs): the clock can be stopped and stepped,
//             a motion can be held at one moment, and the click can be sent without aiming
// ?lab&preview  the item as the placement preview shows it
// ?lab&copies   I have put down two more and somebody else one: only my first and theirs are drawn (one each)
// ?lab&pair    two of them (mine and somebody else's), for the thumbnail
// ?lab&wear   two rigged wooden mannequins stand in for avatars (me and Aさん; dev-assets/mannequin.glb, not
//             shipped) so becoming it can be tried: they can walk, jump and take poses (window.__deer.avatar)
// ?lab&wear&ride  the same with solid ground, a 20 degree ramp and a wall, and a stand-in for the platform's seats
//             (window.__deer.sit / leave / input / remoteBase)
// ?bg=dark    a dark room instead of the bright one
const params=new URLSearchParams(location.search)
const lab=params.has('lab')
const ME:ItemPlacer={id:'user-me',displayName:'me',avatarUrl:null,isLocalUser:true}
const OTHER:ItemPlacer={id:'user-other',displayName:'other',avatarUrl:null,isLocalUser:false}

type DevHook={eyes:THREE.Vector3|null;look:number|null;nose?:boolean|null;actors:Map<string,DeerActor>;wear:Map<string,WearBridge>;ride:Map<string,Ride>;legs:Map<string,RiderLegs>;setWear:Map<string,(who:string|null)=>void>}
const hook:DevHook={eyes:null,look:null,actors:new Map(),wear:new Map(),ride:new Map(),legs:new Map(),setWear:new Map()}
;(globalThis as {__reindeerDev?:DevHook}).__reindeerDev=hook

function Scenery({solid=false}:{solid?:boolean}){
 const dark=params.get('bg')==='dark'
 if(params.get('bg')==='snow')return <Snow solid={solid}/>
 const ground=(
  <mesh position={[0,-0.1,0]} receiveShadow>
   <boxGeometry args={[40,0.2,40]}/>
   <meshStandardMaterial color={dark?'#3b3f47':'#8d9a84'} roughness={0.95}/>
  </mesh>
 )
 return(
  <>
   <color attach="background" args={[dark?'#20242c':'#b9cbd9']}/>
   <hemisphereLight args={['#f2f6ff','#77705f',dark?0.5:0.95]}/>
   <directionalLight position={[3,6,4]} intensity={dark?1.6:2.2} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-camera-left={-4} shadow-camera-right={4} shadow-camera-top={4} shadow-camera-bottom={-4} shadow-camera-near={0.5} shadow-camera-far={20} shadow-bias={-0.0004} shadow-normalBias={0.02}/>
   {solid?<RigidBody type="fixed" colliders="cuboid">{ground}</RigidBody>:ground}
  </>
 )
}

/** a winter evening: snow on the ground, a deep blue sky, warm light from one side (for the thumbnail) */
function Snow({solid}:{solid:boolean}){
 const ground=(
  <mesh position={[0,-0.1,0]} receiveShadow>
   <boxGeometry args={[40,0.2,40]}/>
   <meshStandardMaterial color="#e9eef5" roughness={0.9}/>
  </mesh>
 )
 return(
  <>
   <color attach="background" args={['#2b3b63']}/>
   <fog attach="fog" args={['#2b3b63',7,22]}/>
   <hemisphereLight args={['#c9d8ff','#8e98b0',0.9]}/>
   <directionalLight position={[4,5,3]} color="#ffd9a8" intensity={2.4} castShadow shadow-mapSize-width={2048} shadow-mapSize-height={2048} shadow-camera-left={-4} shadow-camera-right={4} shadow-camera-top={4} shadow-camera-bottom={-4} shadow-camera-near={0.5} shadow-camera-far={20} shadow-bias={-0.0004} shadow-normalBias={0.02}/>
   <directionalLight position={[-4,3,-3]} color="#9fb6ff" intensity={0.8}/>
   {solid?<RigidBody type="fixed" colliders="cuboid">{ground}</RigidBody>:ground}
  </>
 )
}

// ---------------- lab ----------------

const clock={frozen:false,ms:Date.now(),offset:0}
const nowMs=()=>clock.frozen?clock.ms:Date.now()+clock.offset
const view={p:new THREE.Vector3(3.2,1.5,3.6),t:new THREE.Vector3(0,0.9,0)}
const me:PlayerMovement={position:{x:0,y:0,z:6},direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:0,pitch:0},isGrounded:true,isJumping:false}
const other:PlayerMovement={position:{x:-2,y:0,z:2},direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:0,pitch:0},isGrounded:true,isJumping:false}
const lg={people:[] as string[],view:'third-person' as 'first-person'|'third-person',headless:false}
const wearLab=lab&&params.has('wear')
/** the mannequins of ?lab&wear: where they stand, how fast they walk, how their bones move ('idle' = arms down,
 *  a key of the warm-up routine, or 'routine') */
const dolls:Record<string,DevPerson&{motion:string;vx:number;vz:number;jumpAt:number;flyY:number;hip?:number;crouch?:number;/** the platform seats this one so far from the seat (its own frame: x right, z back) */astray?:[number,number,number];size?:number}>={
 'user-me':{id:'user-me',position:{x:1.6,y:0,z:3.2},yaw:Math.PI,motion:'idle',vx:0,vz:0,jumpAt:-1,flyY:-1},
 'user-a':{id:'user-a',position:{x:-1.6,y:0,z:3.2},yaw:Math.PI,motion:'idle',vx:0,vz:0,jumpAt:-1,flyY:-1},
}
/**
 * ?lab: the platform's side of <Seat> and <Vehicle>: who sits where, the driver's input, and the pose that arrives from
 * a driver elsewhere.
 */
const sim={seats:new Map<string,SeatEntry>(),who:new Map<string,string>(),listeners:new Set<()=>void>(),remote:null as VehiclePose|null,
 input:{forward:0,right:0,buttons:{primary:false,secondary:false}} as SeatControlInput,last:NaN}
const seatSim={
 registerSeat:(id:string,e:SeatEntry)=>{sim.seats.set(id,e)},
 unregisterSeat:(id:string,e:SeatEntry)=>{if(sim.seats.get(id)===e){sim.seats.delete(id);if(sim.who.delete(id))sim.listeners.forEach(l=>l())}},
 sit:(id:string)=>seatAs(id,'user-me'),
 getOccupantId:(id:string)=>sim.who.get(id)??null,
 subscribeOccupancy:(l:()=>void)=>{sim.listeners.add(l);return()=>{sim.listeners.delete(l)}},
 getLocalUserId:()=>'user-me',
 registerVehicle:()=>{},unregisterVehicle:()=>{},
 getRemoteVehiclePose:()=>sim.remote,
 leaveSeat:()=>unseat('user-me'),
} as SeatContextValue
function seatAs(id:string,user:string){if(sim.who.has(id))return;for(const [k,u] of sim.who)if(u===user)sim.who.delete(k);sim.who.set(id,user);sim.listeners.forEach(l=>l())}
function unseat(user:string){
 for(const [k,u] of sim.who)if(u===user){
  const p=sim.seats.get(k)?.getExitPosition();sim.who.delete(k)
  if(p&&dolls[user]){dolls[user].position.x=p.x;dolls[user].position.y=Math.max(0,p.y);dolls[user].position.z=p.z}
 }
 sim.listeners.forEach(l=>l())
}
/** every frame: the driver's input, then everybody seated is put on their seat (the avatar's hips on it) */
function SeatSim(){
 useFrame(()=>{
  const t=nowMs()/1000,dt=Number.isFinite(sim.last)?Math.max(0,Math.min(0.1,t-sim.last)):0
  sim.last=t
  for(const [id,user] of sim.who){
   const e=sim.seats.get(id)
   if(!e)continue
   if(user==='user-me'&&dt>0)e.onControlInput?.(sim.input,dt)
   const s=e.getSeatSurface(),d=dolls[user]
   if(!d)continue
   d.position.x=s.position.x;d.position.z=s.position.z;d.position.y=s.position.y+0.1-(d.hip??0.9)
   d.yaw=yawQ(s.quaternion)
   if(d.astray){const [x,y,z]=d.astray,c=Math.cos(d.yaw),n=Math.sin(d.yaw);d.position.x+=x*c+z*n;d.position.y+=y;d.position.z+=z*c-x*n}
   if(d.size)d.position.y+=(d.hip??0.9)*(1-d.size)
  }
 })
 return null
}
const yawQ=(r:{x:number;y:number;z:number;w:number})=>new THREE.Euler().setFromQuaternion(new THREE.Quaternion(r.x,r.y,r.z,r.w),'YXZ').y
const seated=(user:string)=>[...sim.who.values()].includes(user)

/** as the platform reports a player: off the ground while jumping or flying */
const dollMove=(d:DevPerson&{jumpAt?:number;flyY?:number}):PlayerMovement=>({position:d.position,direction:{x:0,z:0},horizontalSpeed:0,verticalSpeed:0,rotation:{yaw:d.yaw,pitch:0},isGrounded:d.position.y<0.01&&!((d.flyY??-1)>0),isJumping:(d.jumpAt??-1)>=0})
/** Moves a mannequin's bones every frame the way the platform animates an avatar (kept until the next frame). */
function DollMotion({id}:{id:string}){
 const scene=useThree(s=>s.scene)
 const st=useMemo(()=>({rig:null as PreparedRig|null,state:{}}),[])
 useFrame(()=>{
  const d=dolls[id]
  if(d.size)scene.getObjectByName('dev-vrm-'+id)?.scale.setScalar(d.size)
  if(!st.rig){
   const root=scene.getObjectByName('dev-vrm-'+id)
   if(!root)return
   const rig=inspectHumanoidRigs(root).find(r=>r.supported)
   if(!rig)return
   st.rig=prepareRig(rig)
  }
  const bones=st.rig.bones
  d.hip??=st.rig.restWorld.get(bones.hips)!.elements[13]
  if(seated(id)||d.crouch){
   // the platform's own sitting pose: as on a chair (thighs forward, shins down); crouching: the hips come down
   const f=new THREE.Vector3(-Math.sin(d.yaw),0,-Math.cos(d.yaw)),a=new THREE.Vector3(),b=new THREE.Vector3()
   if(d.crouch&&!seated(id)){bones.hips.position.y-=d.crouch;bones.hips.updateMatrixWorld(true)}
   for(const n of ['left','right'] as const){
    const u=bones[(n+'UpperLeg') as 'leftUpperLeg'],l=bones[(n+'LowerLeg') as 'leftLowerLeg'],k=bones[(n+'Foot') as 'leftFoot']
    aim(u,l.getWorldPosition(b).sub(u.getWorldPosition(a)),f.clone())
    aim(l,k.getWorldPosition(b).sub(l.getWorldPosition(a)),new THREE.Vector3(0,-1,0))
   }
   st.rig.skeleton.update()
  }
  if(d.motion==='idle')return
  const info=authoringRig(st.rig)
  const frame=d.motion==='routine'?sampleRoutine(info,nowMs()/1000):sampleKeyPose(info,d.motion)
  frame.weight=1
  applyAuthoredPose(st.rig,frame,{heading:d.yaw+Math.PI,origin:new THREE.Vector3(d.position.x,d.position.y,d.position.z),groundY:d.position.y,state:st.state})
  st.rig.skeleton.update()
 })
 return null
}

/**
 * ?lab: stand in for a VR headset's camera. three renders a VR frame with its XR camera: no parent, its local matrix the
 * headset's pose in the player's space, its matrixWorld set directly to (where the player rig stands) x (that pose), and
 * the scene's onBeforeRender is given that camera. The picture here is drawn with the lab camera at the same place;
 * what the scene hooks are given is such an XR camera.
 */
const vrCam={on:false,p:new THREE.Vector3(),rig:new THREE.Vector3(),xr:new THREE.PerspectiveCamera()}
function LabDriver(){
 const scene=useThree(s=>s.scene)
 const camera=useThree(s=>s.camera),getState=useThree(s=>s.get)
 useFrame(s=>{
  if(vrCam.on){
   const xr=vrCam.xr,look=vrCam.p.clone().add(new THREE.Vector3(1,-0.25,0))
   xr.position.copy(vrCam.p);xr.lookAt(look);xr.updateMatrix()
   xr.matrixWorld.makeTranslation(vrCam.rig.x,vrCam.rig.y,vrCam.rig.z).multiply(xr.matrix)
   s.camera.position.copy(vrCam.p).add(vrCam.rig);s.camera.lookAt(look.add(vrCam.rig));s.camera.updateMatrixWorld()
   const before=scene.onBeforeRender
   scene.onBeforeRender=function(this:THREE.Scene,renderer,sc,_cam,...rest){return before.call(this,renderer,sc,xr,...rest)} as typeof before
   try{s.gl.render(s.scene,s.camera)}finally{scene.onBeforeRender=before}
   return
  }
;(window as unknown as {__gl:THREE.WebGLRenderer}).__gl=s.gl
  s.camera.position.copy(view.p)
  s.camera.lookAt(view.t)
  s.camera.updateMatrixWorld()
  s.gl.render(s.scene,s.camera)
 },1)
 useMemo(()=>{
  const actor=()=>[...hook.actors.values()][0]
  const api={
   actor,hook,
   ready:()=>!!actor(),
   /** the placement ids of the reindeer that are drawn */
   deer:()=>[...hook.actors.keys()].sort(),
   freeze(){clock.ms=nowMs();clock.frozen=true},
   resume(){clock.offset=clock.ms-Date.now();clock.frozen=false},
   /** stop the clock at this time (seconds) */
   setTime(t:number){clock.ms=t*1000;clock.frozen=true},
   advance(dt:number){
    clock.ms+=dt*1000
    for(const d of Object.values(dolls)){
     if(d.vx||d.vz){d.position.x+=d.vx*dt;d.position.z+=d.vz*dt;d.yaw=Math.atan2(-d.vx,-d.vz)}
     // a jump: up and down again (as the platform moves a jumping avatar)
     if(d.jumpAt>=0){const u=(clock.ms/1000-d.jumpAt);d.position.y=u>=0&&u<0.7?4.2*u-6*u*u:0;if(u>=0.7)d.jumpAt=-1}
     // fly mode: up (or down) to the height asked for, at most 2.5 m/s; -1 = not flying (it falls back to the ground)
     else if(d.flyY>0)d.position.y+=Math.max(-2.5*dt,Math.min(2.5*dt,d.flyY-d.position.y))
     else if(d.position.y>0)d.position.y=Math.max(0,d.position.y-4*dt)
    }
   },
   /** ?lab&wear: who goes into it (as if they had clicked the stand), or null */
   wear(who:string|null){[...hook.setWear.values()][0]?.(who)},
   bridge:()=>[...hook.wear.values()][0]??null,
   /** ?lab&wear: move a mannequin (feet; yaw: the platform's, 0 = looking along -Z), walk it (m/s), pick how it moves */
   avatar(id:string,o:{at?:number[];yaw?:number;motion?:string;walk?:number[];jump?:boolean;fly?:number;crouch?:number;astray?:[number,number,number];size?:number}){const d=dolls[id];if(!d)return;if(o.astray)d.astray=o.astray;if(o.size)d.size=o.size;if(o.at){d.position.x=o.at[0];d.position.y=o.at[1];d.position.z=o.at[2]}if(o.yaw!==undefined)d.yaw=o.yaw;if(o.motion)d.motion=o.motion;if(o.walk){d.vx=o.walk[0];d.vz=o.walk[1]}if(o.jump)d.jumpAt=clock.ms/1000;if(o.fly!==undefined)d.flyY=o.fly;if(o.crouch!==undefined)d.crouch=o.crouch},
   /** how many glints are showing */
   glints:()=>actor()?.trail.alive??0,
   keys:()=>KEY_NAMES,
   eye:(id:string)=>dolls[id]?.eye??null,
   shown(id:string){const root=scene.getObjectByName('dev-vrm-'+id);let n=0,v=0;root?.traverse(o=>{if((o as THREE.Mesh).isMesh){n++;if(o.visible)v++}});return {meshes:n,visible:v}},
   viewpoint(v:'first-person'|'third-person',headless=false){lg.view=v;lg.headless=headless},
   /** press a key as the page would get it: true if something took it */
   key(code:string){return !window.dispatchEvent(new KeyboardEvent('keydown',{code,bubbles:true,cancelable:true}))},
   hintText(){const el=document.querySelector('[data-testid="reindeer-hint"]');return el?el.textContent:null},
   /** what aiming at a part says, or null when it cannot be pressed: body | back | sled */
   text(which:string){let t:string|null=null;scene.traverse(o=>{const d=o.userData as {id?:string;interactionText?:string;enabled?:boolean};if(d.id?.endsWith(':'+which)&&d.enabled!==false)t=d.interactionText??null});return t},
   /**
    * The click, as the platform would deliver it: only if its aiming ray (its layer, the first thing hit) finds the
    * thing from somewhere around it. (v8 went out with a sled no ray could find, because this used to skip the ray.)
    */
   click(which='body'){
    scene.updateMatrixWorld(true)
    let target:THREE.Object3D|null=null
    scene.traverse(o=>{const d=o.userData as {id?:string;onInteract?:unknown;enabled?:boolean};if(!target&&d.id?.endsWith(':'+which)&&d.onInteract&&d.enabled!==false)target=o})
    const o=target as THREE.Object3D|null
    if(!o)return false
    const mid=new THREE.Vector3(),from=new THREE.Vector3(),ray=new THREE.Raycaster();let found=false
    ray.layers.set(LAYERS.INTERACTABLE);ray.far=3.5
    o.traverse(m=>{
     if(found||!(m as THREE.Mesh).isMesh)return
     m.getWorldPosition(mid)
     for(let k=0;k<12&&!found;k++){
      from.set(mid.x+Math.sin(k*Math.PI/6)*2.6,1.5+mid.y*0.3,mid.z+Math.cos(k*Math.PI/6)*2.6);ray.set(from,from.clone().sub(mid).negate().normalize())
      let h:THREE.Object3D|null=ray.intersectObjects(scene.children,true)[0]?.object??null
      while(h&&!(h.userData as {onInteract?:unknown}).onInteract)h=h.parent
      found=h===o
     }
    })
    if(!found)return false
    const d=o.userData as {id:string;onInteract:(id:string)=>void};d.onInteract(d.id);return true
   },
   /** ?lab&wear&ride: somebody sits down (back | sled) or gets off; what the driver holds; where a driver elsewhere has it */
   sit(which:string,user='user-me'){for(const id of sim.seats.keys())if(id.endsWith(':'+which)){seatAs(id,user);return true}return false},
   leave(user='user-me'){unseat(user)},
   /** while I ride: put it somewhere else (its nose towards yaw, 0 = +Z) */
   teleport(p:number[],yaw:number){const base=scene.getObjectByName('reindeer-saddle')?.parent?.parent?.parent?.parent,r=[...hook.ride.values()][0];if(base&&r){base.position.fromArray(p);base.quaternion.setFromAxisAngle(new THREE.Vector3(0,1,0),yaw-Math.PI);r.at.fromArray(p);r.yaw=yaw}},
   input(forward:number,right=0,fast=false,look=0){sim.input={forward,right,buttons:{primary:false,secondary:fast}};hook.look=look},
   remoteBase(p:number[]|null,yaw=0){const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,1,0),yaw);sim.remote=p?{position:{x:p[0],y:p[1],z:p[2]},quaternion:{x:q.x,y:q.y,z:q.z,w:q.w}}:null},
   ride(){const r=[...hook.ride.values()][0];if(!r)return null;return {at:r.at.toArray(),yaw:r.yaw,speed:r.speed,vy:r.vy,air:r.air,flying:r.drive.flying,takeoffs:r.drive.takeoffs,landings:r.drive.landings,hops:r.drive.hops,sled:{out:r.sled.out,shown:r.sled.object.visible,ready:r.sled.ready,x:r.sled.x,y:r.sled.y,z:r.sled.z,yaw:r.sled.yaw,pitch:r.sled.pitch}}},
   /** how far a rider's hip joints are from where the seat holds them, as drawn; and from where the platform put them */
   sitting(id:string,which:'back'|'sled'){
    const root=scene.getObjectByName('dev-vrm-'+id),rig=root&&inspectHumanoidRigs(root).find(r=>r.supported),a=actor()
    const rd=[...hook.ride.values()][0]
    if(!rig||!a||!rd)return null
    const p=new THREE.Vector3(),k=new THREE.Vector3(),mid=new THREE.Vector3(),at=new THREE.Vector3();let long=0
    const read=()=>{mid.set(0,0,0);long=0;for(const n of ['left','right'] as const){rig.bones[(n+'UpperLeg') as 'leftUpperLeg'].getWorldPosition(p);rig.bones[(n+'LowerLeg') as 'leftLowerLeg'].getWorldPosition(k);mid.addScaledVector(p,0.5);long+=p.distanceTo(k)/2}
     if(which==='back')a.saddlePoint(at);else rd.sled.seatPoint(at)
     at.y+=long*0.2;return mid.sub(at).toArray().map(x=>+x.toFixed(3))}
    const raw=read();let drawn:number[]|null=null
    const after=scene.onAfterRender,st=getState()
    scene.onAfterRender=function(this:THREE.Scene,...args){drawn??=read();after.apply(this,args)} as typeof after
    st.gl.render(scene,st.camera);scene.onAfterRender=after
    return {raw,drawn,hip:mid.y,fit:[...hook.legs.values()][which==='back'?0:1].fit.toArray().map(x=>+x.toFixed(3))}
   },
   legsFound:()=>[...hook.legs.values()][0]?.found??false,
   seatAt(which:string){for(const [id,e] of sim.seats)if(id.endsWith(':'+which)){const s=e.getSeatSurface();return {p:[s.position.x,s.position.y,s.position.z],yaw:yawQ(s.quaternion)}}return null},
   noseOn(on:boolean){hook.nose=on;clock.ms+=16;for(const a of hook.actors.values())a.setNose(on?1:0)},
   nose:()=>actor()?.look.uniforms.nose.value??0,
   doll:(id:string)=>{const d=dolls[id];return {p:[d.position.x,d.position.y,d.position.z],yaw:d.yaw}},
   /** draw calls and triangles of the last frame */
   drawn(){const i=(window as unknown as {__gl?:THREE.WebGLRenderer}).__gl?.info.render;return i?{calls:i.calls,triangles:i.triangles}:null},
   /** is a part drawn (its own visibility) */
   partVisible(name:string){const a=actor();const o=a?.object.getObjectByName(name);return o?o.visible:null},
   time:()=>nowMs()/1000,
   view(p:number[],t:number[]){view.p.fromArray(p);view.t.fromArray(t)},
   /** where 'my' eyes are, in the item's space (null: the camera) */
   eyes(p:number[]|null){hook.eyes=p?new THREE.Vector3().fromArray(p):null},
   people(ids:string[],at?:number[]){lg.people=ids;if(at){other.position.x=at[0];other.position.z=at[1]}},
   /** where I stand (the local player's feet, world) */
   me(p:number[]){me.position.x=p[0];me.position.y=p[1];me.position.z=p[2]},
   camera:()=>camera,
   /** VR stand-in: the camera at p inside a player rig at rig (world), or null to go back to the lab camera */
   vrCamera(p:number[]|null,rig?:number[]){if(!p){vrCam.on=false;return}vrCam.on=true;vrCam.p.fromArray(p);vrCam.rig.fromArray(rig??[0,0,0])},
   /** a red ball at a point (world), for looking at where something is */
   marker(p:number[]){let m=scene.getObjectByName('dev-marker') as THREE.Mesh|undefined;if(!m){m=new THREE.Mesh(new THREE.SphereGeometry(0.035),new THREE.MeshBasicMaterial({color:'#ff2020'}));m.name='dev-marker';scene.add(m)}m.position.fromArray(p)},
   /** how long one ray through the scene to the middle of its body takes (ms, average of n), and what it hits */
   rayCost(n=200){
    const a=actor()
    if(!a)return null
    scene.updateMatrixWorld(true)
    const to=a.centre(new THREE.Vector3());a.object.localToWorld(to)
    const from=to.clone().add(new THREE.Vector3(2.5,0.4,3))
    const ray=new THREE.Raycaster(from,to.sub(from).normalize())
    ray.layers.enableAll()
    let hit:THREE.Intersection[]=[]
    const t0=performance.now()
    for(let i=0;i<n;i++)hit=ray.intersectObjects(scene.children,true)
    return {ms:(performance.now()-t0)/n,hit:hit[0]?.object.name??null}
   },
   /** the bells' swing settings (change them live) */
   bellTune:BELL_TUNE,
   /** what a ground speed (m/s) makes of the gait */
   gait:(v:number)=>gaitAt(v),
   /** hold one motion at one moment, or null to let it live (id: which reindeer, default the first) */
   test(t:ActorTest|null,id?:string){const a=id?hook.actors.get(id):actor();if(a)a.test=t},
   /** the lowest point of each mesh under the reindeer (which part sinks) */
   lowParts(){
    const a=actor()
    if(!a)return null
    const out:[string,number,boolean][]=[]
    a.object.updateMatrixWorld(true)
    a.object.traverse(o=>{if((o as THREE.Mesh).isMesh){const b=new THREE.Box3().setFromObject(o,true);out.push([o.name,+b.min.y.toFixed(3),o.visible])}})
    return out.sort((x,y)=>x[1]-y[1]).slice(0,10)
   },
   report(){
    const a=actor()
    if(!a)return null
    // what is drawn (the unseen click boxes may dip under the ground: they only catch rays)
    a.object.updateMatrixWorld(true)
    const box=new THREE.Box3()
    for(const m of a.meshList)box.union(new THREE.Box3().setFromObject(m))
    return {motion:a.motion,x:a.x,z:a.z,yaw:a.yaw,pose:{...a.pose},intent:a.intent,min:box.min.toArray(),max:box.max.toArray(),bells:a.bells.swing}
   },
   /**
    * What the platform's aiming ray would find: a ray from the camera to the middle of the body, seeing only the
    * interactable layer. Returns the part it hits and whether that leads to the click handler.
    */
   aim(){
    const a=actor()
    if(!a)return null
    const cam=view.p.clone(),to=a.centre(new THREE.Vector3())
    a.object.localToWorld(to)
    const ray=new THREE.Raycaster(cam,to.sub(cam).normalize())
    ray.layers.set(LAYERS.INTERACTABLE)
    const hit=ray.intersectObjects(scene.children,true)[0]
    if(!hit)return {part:null,handler:false}
    let o:THREE.Object3D|null=hit.object,handler=false
    while(o){if((o.userData as {onInteract?:unknown}).onInteract)handler=true;o=o.parent}
    return {part:hit.object.name,handler,distance:hit.distance}
   },
   /** what the platform's aiming ray would press, from a point towards another (world): the id, or null */
   aimAt(from:number[],to:number[]){
    scene.updateMatrixWorld(true)
    const a=new THREE.Vector3().fromArray(from),ray=new THREE.Raycaster(a,new THREE.Vector3().fromArray(to).sub(a).normalize())
    ray.layers.set(LAYERS.INTERACTABLE)
    let o:THREE.Object3D|null=ray.intersectObjects(scene.children,true)[0]?.object??null
    while(o){const d=o.userData as {id?:string;onInteract?:unknown};if(d.onInteract)return d.id??null;o=o.parent}
    return null
   },
   /** a map of what the platform's ray would press, over a w x h grid of the picture seen from the lab camera: ids, '' = nothing, '#' = something that leads nowhere */
   hitMap(w:number,h:number){
    scene.updateMatrixWorld(true);camera.updateMatrixWorld(true)
    const ray=new THREE.Raycaster(),out:string[]=[]
    ray.layers.set(LAYERS.INTERACTABLE)
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
     ray.setFromCamera(new THREE.Vector2((x+0.5)/w*2-1,1-(y+0.5)/h*2),camera)
     let o:THREE.Object3D|null=ray.intersectObjects(scene.children,true)[0]?.object??null
     if(!o){out.push('');continue}
     let id='#'
     while(o){const d=o.userData as {id?:string;onInteract?:unknown;enabled?:boolean};if(d.onInteract){id=d.enabled===false?'#':d.id??'#';break}o=o.parent}
     out.push(id)
    }
    return out
   },
   /** what one picture costs: draw calls and triangles of each thing (shadows included), and the time to draw it */
   drawCost(n=30){
    const st=getState(),gl=st.gl,ctx=gl.getContext(),px=new Uint8Array(4)
    const run=()=>{const t0=performance.now();for(let i=0;i<n;i++)gl.render(scene,st.camera);ctx.readPixels(0,0,1,1,ctx.RGBA,ctx.UNSIGNED_BYTE,px);return (performance.now()-t0)/n}
    run();gl.info.autoReset=false;gl.info.reset();gl.render(scene,st.camera)
    const calls=gl.info.render.calls,tris=gl.info.render.triangles;gl.info.autoReset=true
    return {calls,tris,ms:run()}
   },
   /** n more people standing about (their skeletons are what a search has to go through) */
   crowd(n:number){
    scene.getObjectByName('dev-crowd')?.removeFromParent()
    if(!n)return
    const g=new THREE.Group();g.name='dev-crowd';scene.add(g)
    const src=scene.getObjectByName('dev-vrm-user-a')
    for(let i=0;src&&i<n;i++){const c=cloneSkinned(src);c.name='';c.position.set(20+i,0,20);const w=new THREE.Group();w.add(c);w.userData={id:'remote-player-x'+i,onInteract(){}};const o=new THREE.Group();o.add(w);g.add(o)}
   },
   /** one search for somebody's skeleton through everything in the scene (ms, average) */
   scanCost(n=20){
    const t0=performance.now();let status=''
    for(let i=0;i<n;i++)status=selectActorRig({scene,userId:'nobody',isLocal:true,feet:new THREE.Vector3(0,-50,0),exclude:ownBody}).status
    return {ms:+((performance.now()-t0)/n).toFixed(3),status}
   },
   hideItem(hidden:boolean){const a=actor()
    const list:THREE.Object3D[]=[a!.object,a!.trail.object,...[...hook.ride.values()].map(r=>r.sled.object)]
    for(const o of list){if(hidden){o.userData.was=o.visible;o.visible=false}else if(o.userData.was!==undefined)o.visible=o.userData.was as boolean}},
   /** how long one update of the reindeer takes, in milliseconds (average of n) */
   cost(n=2000){
    const a=actor()
    if(!a)return -1
    const people=[new THREE.Vector3(0,1.5,40)],t0=performance.now()
    for(let i=0;i<n;i++)a.update({t:20000+i/60,people})
    return (performance.now()-t0)/n
   },
   /** where a bone's pivot is now, in the item's space */
   part(name:string){const a=actor();if(!a)return null;const b=a.rig.b(name);const v=b.pivot.clone().applyMatrix4(b.K);a.object.updateMatrixWorld(true);return a.object.children[0].localToWorld(v).toArray()},
   scene,
  }
  ;(window as unknown as {__deer:typeof api}).__deer=api
 },[scene,camera])
 return null
}

/** ?lab&wear&ride: what a driver can bump into: the ground, a ramp up to a deck (z -8 .. -20), a wall at x = 12 */
function Solids(){
 const a=Math.PI/9,len=8,h=len*Math.sin(a),run=len*Math.cos(a)
 return(<>
  <RigidBody type="fixed" colliders={false}>
   <CuboidCollider args={[60,0.1,60]} position={[0,-0.1,0]}/>
   <CuboidCollider args={[2,0.1,len/2]} position={[0,h/2-0.1,-8-run/2]} rotation={[a,0,0]}/>
   <CuboidCollider args={[2,0.1,3]} position={[0,h-0.1,-8-run-3]}/>
   <CuboidCollider args={[0.1,2,4]} position={[12,2,0]}/>
  </RigidBody>
  <mesh position={[0,h/2-0.1,-8-run/2]} rotation={[a,0,0]} receiveShadow castShadow><boxGeometry args={[4,0.2,len]}/><meshStandardMaterial color="#a89f8d"/></mesh>
  <mesh position={[0,h-0.1,-8-run-3]} receiveShadow castShadow><boxGeometry args={[4,0.2,6]}/><meshStandardMaterial color="#a89f8d"/></mesh>
  <mesh position={[12,2,0]}><boxGeometry args={[0.2,4,8]}/><meshStandardMaterial color="#8f8a80"/></mesh>
 </>)
}

function Lab(){
 const users=useMemo<UsersContextValue>(()=>({
  localUser:{id:'user-me',displayName:'me',avatarUrl:null,isGuest:false},
  get remoteUsers(){return (wearLab?['user-a']:lg.people).map(id=>({id,displayName:id,avatarUrl:null,isGuest:false}))},
  getMovement:(id:string)=>wearLab?(dolls[id]&&id!=='user-me'?dollMove(dolls[id]):undefined):lg.people.includes(id)?other:undefined,
  getLocalMovement:()=>wearLab?dollMove(dolls['user-me']):me,
  getAvatarHeight:(id:string)=>dolls[id]?.eye?{height:dolls[id].eye!+0.12,eyeHeight:dolls[id].eye!}:undefined,
  getLocalAvatarHeight:()=>({height:(dolls['user-me'].eye??1.5)+0.12,eyeHeight:dolls['user-me'].eye??1.5}),
 }),[])
 const viewpoint=useMemo(()=>({get viewpoint(){return lg.view},getViewpoint:()=>lg.view}),[])
 const serverClock=useMemo(()=>({now:nowMs,uncertainty:10,synced:true,trustworthy:true,timeJumpCount:0,lastTimeJumpMs:0}),[])
 return(
  <XRiftProvider baseUrl="/" usersImplementation={users} serverClockImplementation={serverClock} viewpointImplementation={viewpoint} seatImplementation={seatSim} placementMode={params.has('preview')?'preview':'placed'}>
   <div style={{width:'100vw',height:'100vh'}}>
    <Canvas shadows camera={{fov:38,near:0.05,far:100}} gl={{preserveDrawingBuffer:true}}>
     <LabDriver/>
     <SeatSim/>
     <Scenery/>
     {wearLab&&<>
      <DevVrmAvatar person={dolls['user-me']} path={mannequinUrl} remote={false} headless={()=>lg.view==='first-person'&&lg.headless}/>
      <DevVrmAvatar person={dolls['user-a']} path={mannequinUrl} remote/>
      <DollMotion id="user-me"/>
      <DollMotion id="user-a"/>
     </>}
     {params.has('pair')?<>
      <group position={[-0.6,0,0.7]} rotation={[0,0.9,0]}><ItemProvider id="deer-lab" placedBy={ME}><Item/></ItemProvider></group>
      <group position={[0.9,0,-0.9]} rotation={[0,-0.5,0]}><ItemProvider id="deer-other" placedBy={OTHER}><Item/></ItemProvider></group>
     </>:params.has('ride')?<Physics><Solids/><ItemProvider id="deer-lab" placedBy={ME}><Item/></ItemProvider></Physics>
      :<ItemProvider id="deer-lab" placedBy={ME}><Item/></ItemProvider>}
     {params.has('copies')&&<>
      <ItemProvider id="deer-lab-b" placedBy={ME}><Item position={[6,0,0]}/></ItemProvider>
      <ItemProvider id="deer-lab-c" placedBy={ME}><Item position={[12,0,0]}/></ItemProvider>
      <ItemProvider id="deer-other" placedBy={OTHER}><Item position={[-6,0,0]}/></ItemProvider>
     </>}
    </Canvas>
   </div>
  </XRiftProvider>
 )
}

function Walk(){
 return(
  <XRiftProvider baseUrl="/">
   <div style={{width:'100vw',height:'100vh'}}>
    <DevEnvironment spawnPosition={[0,0.9,6]} camera={{position:[0,0.9,6],fov:70}}>
     <Scenery solid/>
     <ItemProvider id="deer-dev" placedBy={ME}><Item/></ItemProvider>
    </DevEnvironment>
   </div>
  </XRiftProvider>
 )
}

const host=window as unknown as {__deerRoot?:ReturnType<typeof createRoot>}
host.__deerRoot??=createRoot(document.getElementById('root')!)
host.__deerRoot.render(lab?<Lab/>:<Walk/>)
