import {useLayoutEffect,useRef} from 'react'
import * as THREE from 'three'
import * as XRiftWorldComponents from '@xrift/world-components'

/** the platform's aiming ray sees only this layer */
const INTERACTABLE=(XRiftWorldComponents as {LAYERS?:{INTERACTABLE?:number}}).LAYERS?.INTERACTABLE??11
const cast=THREE.Mesh.prototype.raycast

/**
 * A box to press, never drawn. The platform puts what is inside an Interactable (or a Seat) on its layer ONCE, when that
 * is mounted: something added later is never found. So these are there from the start and stay; `on` says whether
 * the ray finds it now. Off, it is not in the way of what is behind it either.
 */
export function PressBox({size,at,name,on}:{size:[number,number,number];at:[number,number,number];name:string;on:()=>boolean}){
 const mesh=useRef<THREE.Mesh>(null),live=useRef(on)
 live.current=on
 useLayoutEffect(()=>{
  const m=mesh.current
  if(!m)return
  m.layers.enable(INTERACTABLE)
  m.raycast=(ray,hits)=>{if(live.current())cast.call(m,ray,hits)}
 },[])
 // (a material that is not visible: no draw call, and rays still find the mesh)
 return <mesh ref={mesh} position={at} name={name}><boxGeometry args={size}/><meshBasicMaterial visible={false}/></mesh>
}
