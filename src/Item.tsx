import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {createPortal,useFrame,useThree} from '@react-three/fiber'
import {Html} from '@react-three/drei'
import {Interactable,useInstanceState,useItem,usePlacementState,useServerClock,useUsers,useViewpoint,useXRift,type SeatControlInput,type SeatOccupant} from '@xrift/world-components'
import * as THREE from 'three'
import {DeerActor} from './deer/actor'
import {playSound,setSoundBase} from './deer/audio'
import {loadDeer} from './deer/model'
import {isLive,registerPlacement,subscribePlacements} from './placements.mjs'
import {ABILITY,CANNOT_WEAR,DRIVING,HINT_TITLE,RIDE,SLED_RIDE,WEAR} from './words'
import {createAbilityInput,type Ability,type AbilityInput} from './henshin/abilities'
import {WearBridge,type DeerDrive} from './wear'
import {RiderLegs} from './ride/legs'
import {HostSeat,HostVehicle,useOptionalRapier} from './ride/optional'
import {Ride} from './ride/ride'
import {PressBox} from './press'

const NONE=new THREE.Vector3()
export interface ItemProps{position?:[number,number,number];scale?:number}

/** Development only: the lab page can stand in for the platform (dev.tsx). */
type DevHook={eyes?:THREE.Vector3|null;look?:number|null;nose?:boolean|null;actors?:Map<string,DeerActor>;wear?:Map<string,WearBridge>;ride?:Map<string,Ride>;legs?:Map<string,RiderLegs>;setWear?:Map<string,(who:string|null)=>void>}
const dev=()=>(globalThis as {__reindeerDev?:DevHook}).__reindeerDev

const world=new THREE.Vector3(),tmp=new THREE.Vector3(),feetV=new THREE.Vector3()

/** who has become it: a user id, or null. rev only makes every write a change */
interface WearState{who:string|null;rev:number}
const NOBODY:WearState={who:null,rev:0}
/** something switched on or off for everybody (the sled, the red nose) */
interface Switch{on:boolean;rev:number}
const OFF:Switch={on:false,rev:0}
const flip=(s:Switch):Switch=>({on:!s.on,rev:s.rev+1})
const GONE_S=5,SETTLED_S=10
/** the avatar could not be read for this long: out again */
const UNREADABLE_S=4
/**
 * The keys. B leaves it from anywhere, R brings the sled out and puts it away, N lights the nose. In VR: right B, left
 * X and Y (A is the platform's jump, the trigger and grip are grab and use; riding, right B gallops). Crouching (the
 * platform's own C, or really in VR) lies it down: wear.ts reads that from the avatar.
 */
const BACK:Ability={id:'back',label:ABILITY.back,keys:['KeyB'],xr:{hand:'right',button:5,name:'B'}}
const SLED:Ability={id:'sled',label:ABILITY.sled,keys:['KeyR'],xr:{hand:'left',button:4,name:'X'}}
const NOSE:Ability={id:'nose',label:ABILITY.nose,keys:['KeyN'],xr:{hand:'left',button:5,name:'Y'}}
const WORN_KEYS=[BACK,SLED,NOSE],RIDE_KEYS=[SLED,NOSE]
const freshDrive=():DeerDrive=>({lie:{down:false,at:-99},grounded:true,vy:0})

/**
 * 1人1頭まで。同じ人が2頭目以降を置いても、そのコピーは何も出さない（placements.mjs）。
 */
export function Item(props:ItemProps){
 const {id,placedBy}=useItem()
 const preview=usePlacementState().mode==='preview'
 const placer=placedBy?.id??null
 useLayoutEffect(()=>registerPlacement(id,preview,placer),[id,preview,placer])
 const live=useSyncExternalStore(subscribePlacements,()=>isLive(id),()=>true)
 return live?<Reindeer {...props}/>:null
}

function Reindeer({position,scale=1}:ItemProps){
 const {id}=useItem()
 const {baseUrl}=useXRift()
 const preview=usePlacementState().mode==='preview'
 const users=useUsers()
 const clock=useServerClock()
 const now=useRef(clock.now)
 now.current=clock.now
 const usersRef=useRef(users)
 usersRef.current=users
 const [actor,setActor]=useState<DeerActor|null>(null)
 const actorRef=useRef<DeerActor|null>(null)
 const group=useRef<THREE.Group>(null)
 const ear=useRef(99)
 const people=useMemo<THREE.Vector3[]>(()=>[],[])
 const pool=useRef<THREE.Vector3[]>([])
 const myEyes=useMemo(()=>new THREE.Vector3(),[])
 const scene=useThree(s=>s.scene)
 const get=useThree(s=>s.get)
 const physics=useOptionalRapier()
 const physicsRef=useRef(physics)
 physicsRef.current=physics
 const {getViewpoint}=useViewpoint()
 const localId=users.localUser?.id??null
 const [wear,setWear]=useInstanceState<WearState>(`reindeer:${id}:wear:v1`,NOBODY)
 const wearRef=useRef(wear)
 wearRef.current=wear
 const bridge=useRef<WearBridge|null>(null)
 const seen=useRef({since:-1,goneAt:-1,unreadAt:-1})
 const [wearStatus,setWearStatus]=useState('off')
 const [cannot,setCannot]=useState(false)
 const drive=useRef<DeerDrive>(freshDrive())
 const [fired,setFired]=useState<{id:string;seq:number}|null>(null)
 const last=useRef(NaN)

 // ---- the sled and the red nose ----
 const [sled,setSled]=useInstanceState<Switch>(`reindeer:${id}:sled:v1`,OFF)
 const [nose,setNose]=useInstanceState<Switch>(`reindeer:${id}:nose:v1`,OFF)
 const sledRef=useRef(sled),noseRef=useRef(nose),noseNow=useRef(-1)
 sledRef.current=sled;noseRef.current=nose

 // ---- who sits where ----
 const [seats,setSeats]=useState<{back:SeatOccupant|null;sled:SeatOccupant|null}>({back:null,sled:null})
 const seatsRef=useRef(seats)
 const ride=useRef<Ride|null>(null)
 const legs=useRef<RiderLegs|null>(null),sledLegs=useRef<RiderLegs|null>(null)
 const backFrame=useRef<THREE.Group>(null),sledFrame=useRef<THREE.Group>(null),sledTilt=useRef<THREE.Group>(null)
 const seatOnBack=useRef((out:THREE.Vector3)=>{actorRef.current?.saddlePoint(out)}),seatInSled=useRef((out:THREE.Vector3)=>{ride.current?.sled.seatPoint(out)})
 const still=useMemo(()=>new THREE.Group(),[])
 const sit=useCallback((where:'back'|'sled',who:SeatOccupant|null)=>{
  seatsRef.current={...seatsRef.current,[where]:who};setSeats(seatsRef.current)
  if(!who)ride.current?.stopDriving()
 },[])
 const enterBack=useCallback((o:SeatOccupant)=>sit('back',o),[sit]),leaveBack=useCallback(()=>sit('back',null),[sit])
 const enterSled=useCallback((o:SeatOccupant)=>sit('sled',o),[sit]),leaveSled=useCallback(()=>sit('sled',null),[sit])
 const onDrive=useCallback((input:SeatControlInput,dt:number,base:THREE.Group)=>{
  const r=ride.current
  if(!r)return
  // where I look, up or down (the camera's matrix as drawn: in VR it carries the player's own platform)
  const {gl,camera}=get(),c=gl.xr.isPresenting?gl.xr.getCamera():camera,el=c.matrixWorld.elements
  const look=dev()?.look??Math.asin(Math.max(-1,Math.min(1,-el[9]/(Math.hypot(el[8],el[9],el[10])||1))))
  r.onDrive(input,dt,base,look,now.current()/1000)
  base.updateWorldMatrix(true,true)
 },[get])

 /** make an object's shaders ready without stopping the picture (not waited for longer than 3 s) */
 const prepare=useCallback((o:THREE.Object3D)=>{
  const {gl,camera,scene}=get()
  return Promise.race([gl.compileAsync?.(o,camera,scene)?.catch(()=>{}),new Promise(r=>setTimeout(r,3000))])
 },[get])
 useEffect(()=>{
  let live=true,made:DeerActor|null=null
  setSoundBase(baseUrl)
  loadDeer(`${baseUrl}reindeer.glb`).then(async src=>{
   if(!live)return
   made=new DeerActor(src,id,{onSound:(name,gain)=>playSound(name,gain,ear.current)})
   await prepare(made.object)
   if(!live)return
   actorRef.current=made
   dev()?.actors?.set(id,made)
   setActor(made)
  }).catch(e=>console.warn('[reindeer] the model could not be loaded',e))
  return()=>{live=false;actorRef.current=null;dev()?.actors?.delete(id);made?.dispose()}
 },[baseUrl,id,prepare])

 useEffect(()=>{
  const g=group.current
  if(!actor||!g)return
  const r=new Ride(actor,`${baseUrl}sled.glb`,g,()=>physicsRef.current,out=>playSound(out?'bellShake':'bellStep',out?0.9:0.5,ear.current),prepare)
  g.add(r.sled.object)
  ride.current=r
  dev()?.ride?.set(id,r)
  let b:WearBridge|null=null,l:RiderLegs|null=null,sl:RiderLegs|null=null
  if(!preview){
   b=new WearBridge(scene,actor,g);bridge.current=b;dev()?.wear?.set(id,b)
   l=new RiderLegs(scene);legs.current=l;dev()?.legs?.set(id,l)
   sl=new RiderLegs(scene,false);sledLegs.current=sl;dev()?.legs?.set(id+':sled',sl)
  }
  return()=>{
   g.remove(r.sled.object);r.dispose();ride.current=null;dev()?.ride?.delete(id)
   b?.dispose();bridge.current=null;dev()?.wear?.delete(id)
   l?.dispose();legs.current=null;dev()?.legs?.delete(id)
   sl?.dispose();sledLegs.current=null;dev()?.legs?.delete(id+':sled')
  }
 },[actor,scene,preview,id,baseUrl,prepare])
 useEffect(()=>{
  const m=dev()?.setWear
  if(!m)return
  m.set(id,who=>setWear(w=>({who,rev:w.rev+1})))
  return()=>{m.delete(id)}
 },[id,setWear])
 // ---- becoming it: a click on it; out again: a key ----
 const onBecome=useCallback(()=>{
  const w=wearRef.current
  if(localId&&!w.who&&!seatsRef.current.back)setWear({who:localId,rev:w.rev+1})
 },[localId,setWear])
 useEffect(()=>{
  if(!cannot)return
  const h=setTimeout(()=>setCannot(false),6000)
  return()=>clearTimeout(h)
 },[cannot])

 const iWear=!!localId&&wear.who===localId&&!preview
 const iRide=!iWear&&!preview&&!!(seats.back?.isLocalUser||seats.sled?.isLocalUser)
 const keys=iWear?WORN_KEYS:iRide?RIDE_KEYS:null
 const fire=useCallback((ability:string)=>{
  const w=wearRef.current
  if(ability==='back'){if(w.who===localId)setWear({who:null,rev:w.rev+1});return}
  if(ability==='sled'){
   // not from under somebody
   if(sledRef.current.on&&seatsRef.current.sled)return
   setSled(flip)
  }else if(ability==='nose')setNose(flip)
  setFired(x=>({id:ability,seq:(x?.seq??0)+1}))
 },[localId,setWear,setSled,setNose])
 const abilityInput=useRef<AbilityInput|null>(null)
 useEffect(()=>{
  if(!keys)return
  const inp=createAbilityInput(keys,fire,true)
  abilityInput.current=inp
  return()=>{inp.dispose();abilityInput.current=null}
 },[keys,fire])

 // (after the platform has put a Vehicle driven elsewhere in its place, before it puts people on their seats)
 useFrame(state=>{
  const a=actorRef.current,g=group.current,r=ride.current
  if(!a||!g||!r)return
  const u=usersRef.current
  g.updateWorldMatrix(true,false)
  const t=now.current()/1000
  let dt=t-last.current
  dt=dt>0&&dt<1.5?Math.min(dt,0.1):0
  last.current=t
  const base=backFrame.current?.parent??still
  const {back,sled:onSled}=seatsRef.current
  // ---- worn? ----
  const wst=wearRef.current,sn=seen.current,b=bridge.current
  if(sn.since<0)sn.since=t
  let worn=false
  if(wst.who&&b){
   const isLocal=wst.who===localId
   const mv=isLocal?u.getLocalMovement?.():u.getMovement(wst.who)
   if(mv){
    worn=true
    const h=isLocal?u.getLocalAvatarHeight?.():u.getAvatarHeight?.(wst.who),d=drive.current
    sn.goneAt=-1
    feetV.set(mv.position.x,mv.position.y,mv.position.z)
    d.grounded=mv.isGrounded!==false;d.vy=Number.isFinite(mv.verticalSpeed)?mv.verticalSpeed:0
    b.set({userId:wst.who,isLocal,feet:feetV,eyeHeight:h?.eyeHeight??null,firstPerson:isLocal&&getViewpoint()==='first-person',t},d)
    ear.current=feetV.distanceTo(state.camera.getWorldPosition(world))
    if(b.status!=='worn')a.object.visible=false
    if(b.status!==wearStatus)setWearStatus(b.status)
    // an avatar whose bones cannot be read: say so and let them out
    if(isLocal&&b.status==='unreadable'){
     if(sn.unreadAt<0)sn.unreadAt=t
     else if(t-sn.unreadAt>UNREADABLE_S){sn.unreadAt=-1;setCannot(true);setWear(w=>w.who===wst.who?{who:null,rev:w.rev+1}:w)}
    }else sn.unreadAt=-1
    g.worldToLocal(feetV)
    r.worn(feetV,b.measured.heading-Math.atan2(g.matrixWorld.elements[8],g.matrixWorld.elements[10]),b.measured.air)
   }else if(t-sn.since>SETTLED_S){
    if(sn.goneAt<0)sn.goneAt=t
    else if(t-sn.goneAt>GONE_S){sn.goneAt=-1;setWear(w=>w.who===wst.who?{who:null,rev:w.rev+1}:w)}
   }
  }
  if(!worn){
   b?.set(null)
   if(wearStatus!=='off')setWearStatus('off')
   if(drive.current.lie.at>0)drive.current=freshDrive()
   if(a.headHidden)a.setHeadHidden(false)
   if(back||onSled)r.ridden(base,t,dt)
   else{
    const eyes=dev()?.eyes
    if(eyes)myEyes.copy(eyes);else{state.camera.getWorldPosition(myEyes);g.worldToLocal(myEyes)}
    people.length=0
    people.push(myEyes)
    let n=0
    for(const user of u.remoteUsers){
     const mv=u.getMovement(user.id)
     if(!mv)continue
     const p=pool.current[n]??(pool.current[n]=new THREE.Vector3())
     n++
     p.set(mv.position.x,mv.position.y+(u.getAvatarHeight?.(user.id)?.eyeHeight??1.35),mv.position.z)
     people.push(g.worldToLocal(p))
    }
    r.alone(base,t,dt,people,sledRef.current.on)
   }
   ear.current=tmp.copy(r.at).setY(r.at.y+1).applyMatrix4(g.matrixWorld).distanceTo(state.camera.getWorldPosition(world))
  }
  r.follow(base,backFrame.current,sledFrame.current,dt,sledRef.current.on||!!onSled,!back,back&&legs.current?legs.current.fit:NONE,onSled&&sledLegs.current?sledLegs.current.fit:NONE)
  if(sledTilt.current)sledTilt.current.rotation.x=-r.sled.pitch
  // ---- the nose ----
  const want=(dev()?.nose??noseRef.current.on)?1:0
  noseNow.current=noseNow.current<0?want:noseNow.current+(want-noseNow.current)*Math.min(1,dt*6)
  a.setNose(noseNow.current)
  // ---- whoever sits on it is held to the seat as drawn; on its back, astride ----
  const turned=Math.atan2(g.matrixWorld.elements[8],g.matrixWorld.elements[10]),scale=g.matrixWorld.getMaxScaleOnAxis()
  for(const [hold,who,yaw,seat] of [[legs.current,back,r.yaw,seatOnBack.current],[sledLegs.current,onSled,r.sled.yaw,seatInSled.current]] as const){
   if(!hold)continue
   const mv=who?(who.isLocalUser?u.getLocalMovement?.():u.getMovement(who.id)):null
   hold.set(who&&mv?{userId:who.id,isLocal:who.isLocalUser,feet:new THREE.Vector3(mv.position.x,mv.position.y,mv.position.z),yaw:yaw+turned,scale,seat}:null)
   hold.learn(dt)
  }
  if(keys)abilityInput.current?.pollXR(state.gl.xr.isPresenting?state.gl.xr.getSession():null)
 },-0.5)

 const worn=!!wear.who,free=!!localId&&!worn&&!seats.back
 const canRide=!!localId&&!iWear&&!seats.back
 const canSled=!!localId&&!iWear&&!seats.sled&&sled.on
 // (what can be pressed is there from the start and stays; whether it answers changes)
 if(actor)actor.pressable=free&&!preview
 const driving=iRide&&!worn&&(!!seats.back?.isLocalUser||!seats.back)
 return(
  <group ref={group} position={position} scale={scale}>
   {actor&&(preview?<primitive object={actor.object}/>:(
    <Interactable id={`${id}:body`} onInteract={onBecome} enabled={free} interactionText={cannot?CANNOT_WEAR:WEAR}>
     <primitive object={actor.object}/>
    </Interactable>
   ))}
   {actor&&<primitive object={actor.trail.object}/>}
   {actor&&!preview&&HostVehicle&&HostSeat&&(
    <HostVehicle id={`${id}:deer`} onDrive={onDrive}>
     {/* (a seat stays mounted even while it cannot be used: taking it away would throw off whoever sits there) */}
     <group ref={backFrame}>
      <HostSeat id={`${id}:back`} driver={!worn} enabled={canRide} interactionText={RIDE} exitOffset={BACK_EXIT} onEnter={enterBack} onLeave={leaveBack}>
       <PressBox size={[0.74,0.44,0.66]} at={[0,-0.13,0]} name="reindeer-saddle" on={()=>canRide}/>
      </HostSeat>
     </group>
     <group ref={sledFrame}>
      <HostSeat id={`${id}:sled`} driver={!worn&&!seats.back} enabled={canSled} interactionText={SLED_RIDE} exitOffset={SLED_EXIT} onEnter={enterSled} onLeave={leaveSled}>
       <group ref={sledTilt}>
        {/* all of it: the body with its bench and sack, and the runners below (from the bench, its front to -Z) */}
        <PressBox size={[1.12,0.62,2.08]} at={[0,-0.12,0]} name="reindeer-sled-hit" on={()=>canSled&&!!ride.current?.sled.ready}/>
        <PressBox size={[1.12,0.56,0.92]} at={[0,0.32,0.46]} name="reindeer-sled-back" on={()=>canSled&&!!ride.current?.sled.ready}/>
        <PressBox size={[1.0,0.4,2.2]} at={[0,-0.6,-0.2]} name="reindeer-sled-runners" on={()=>canSled&&!!ride.current?.sled.ready}/>
       </group>
      </HostSeat>
     </group>
    </HostVehicle>
   )}
   {keys&&<AbilityHint title={HINT_TITLE} abilities={keys} fired={fired} driving={driving}/>}
  </group>
 )
}
const BACK_EXIT={right:0.95,up:-0.95},SLED_EXIT={right:0.95,up:-0.4}

// The wearer's key strip, bottom right of their screen (not in VR).
const hintCss=`.xrift-reindeer-hint,.xrift-reindeer-hint *{pointer-events:none!important}
.xrift-reindeer-hint .rh-bar{position:absolute;right:18px;bottom:18px;display:flex;align-items:center;gap:8px;padding:6px 10px;background:rgba(28,32,44,.62);border-radius:8px;font:600 11px/1.2 "Yu Gothic",system-ui,sans-serif;color:#f3f6f4;user-select:none;white-space:nowrap}
.xrift-reindeer-hint .rh-title{color:#ff9d7a}
.xrift-reindeer-hint kbd{font:700 10px system-ui,sans-serif;border:1px solid #c9d1e080;border-radius:3px;padding:1px 5px;color:#fff;margin-right:3px}
.xrift-reindeer-hint .rh-key.fired{animation:rh-pop .45s cubic-bezier(.2,1.8,.4,1)}
@keyframes rh-pop{0%{transform:scale(.6)}60%{transform:scale(1.25)}100%{transform:scale(1)}}
@media(max-width:720px){.xrift-reindeer-hint .rh-bar{right:10px;bottom:10px}}`
function AbilityHint({title,abilities,fired,driving}:{title:string;abilities:Ability[];fired:{id:string;seq:number}|null;driving:boolean}){
 const camera=useThree(state=>state.camera)
 const xr=useThree(state=>state.gl.xr)
 if(xr.isPresenting)return null
 return createPortal(<Html position={[0,0,-1]} fullscreen calculatePosition={(_el,_camera,size)=>[size.width/2,size.height/2]} wrapperClass="xrift-reindeer-hint">
  <style>{hintCss}</style>
  <div className="rh-bar" data-testid="reindeer-hint" role="note" aria-label="トナカイでできること">
   <span className="rh-title">{title}</span>
   {abilities.map(ab=>{const hit=fired?.id===ab.id;return <span key={hit?ab.id+fired!.seq:ab.id} className={hit?'rh-key fired':'rh-key'}><kbd>{ab.keys[0].replace(/^Key/,'')}</kbd>{ab.label}</span>})}
   {driving&&[DRIVING.fast,DRIVING.sky].map(([k,label])=><span key={k} className="rh-key"><kbd>{k}</kbd>{label}</span>)}
  </div>
 </Html>,camera)
}
