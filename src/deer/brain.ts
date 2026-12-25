/**
 * What the reindeer feels like doing, as a pure function of the shared clock (useServerClock) and the placement's
 * seed: every client works out the same thing, so the wandering and the habits need no network traffic.
 * Time is cut into scenes: a place to be, and at most one thing to do there (paw and graze, lie down, shake).
 */
import {hash} from './motions'
import type {MotionName} from './motions'

export const SCENE=12
/** how far from where it was put down it wanders (m) */
export const TERRITORY=1.9

export interface Intent{
 scene:number
 x:number;z:number;face:number
 action:MotionName|null;start:number;end:number
 side:number
 /** a long way to go: trot there */
 hurry:boolean
}

export function seedOf(id:string){
 let s=7
 for(let i=0;i<id.length;i++)s=(Math.imul(s,31)+id.charCodeAt(i))|0
 return s&0xfffff
}

type Choice='idle'|'graze'|'lie'|'shake'
const TABLE:Record<'calm'|'keen',[Choice,number][]>={
 calm:[['idle',26],['graze',36],['lie',16],['shake',10]],
 keen:[['idle',46],['graze',22],['lie',4],['shake',10]],
}
const ACTION:Record<Choice,MotionName|null>={idle:null,graze:'graze',lie:'lie',shake:'shake'}

export const sceneAt=(t:number,seed:number)=>Math.floor(t/SCENE+hash(seed,1))
const sceneStart=(k:number,seed:number)=>(k-hash(seed,1))*SCENE
const moves=(k:number,seed:number)=>hash(seed,k,11)<0.45

export function intentAt(t:number,seed:number,keen:boolean,k=sceneAt(t,seed)):Intent{
 const t0=sceneStart(k,seed)
 let j=k,x=0,z=0
 for(let n=0;n<12&&!moves(j,seed);n++)j--
 if(moves(j,seed)){
  const r=TERRITORY*(0.2+0.8*Math.sqrt(hash(seed,j,12))),a=hash(seed,j,13)*Math.PI*2
  x=r*Math.sin(a);z=r*Math.cos(a)
 }
 const face=hash(seed,Math.floor(k/2),14)*Math.PI*2-Math.PI
 const list=TABLE[keen?'keen':'calm']
 let total=0
 for(const [,w] of list)total+=w
 let r=hash(seed,k,3)*total,choice:Choice='idle'
 for(const [name,w] of list){if(r<w){choice=name;break}r-=w}
 const moved=moves(k,seed)
 return {scene:k,x,z,face,action:ACTION[choice],start:t0+(moved?4.6:0.8+hash(seed,k,4)*1.6),end:t0+SCENE,
  side:hash(seed,k,6)<0.5?1:-1,hurry:hash(seed,k,15)<0.3}
}

/** where the eyes wander when nobody is near (yaw, pitch against the body) */
export function glanceAt(t:number,seed:number):[number,number]{
 const g=Math.floor(t/2.6+hash(seed,2))
 if(hash(seed,g,21)<0.4)return [0,0]
 return [(hash(seed,g,22)-0.5)*1.6,(hash(seed,g,23)-0.5)*0.3]
}
