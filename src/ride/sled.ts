/**
 * Santa's sled: brought out and put away on demand, pulled behind the reindeer (item space, metres, +Z = forwards).
 * Every screen works out where it is from where the reindeer is (a trailer: its middle is drawn towards the point it
 * is tied to), so nothing about it goes over the network but whether it is out.
 */
import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import {lighten} from '../deer/detail'
import type {Rig} from '../deer/rig'

export interface SledData{seat:number[];bar:number[];rein:number[];front:number;width:number}
/** where the reindeer is: item space; pitch + = nose down */
export interface Place{x:number;y:number;z:number;yaw:number;pitch:number}
/** the height of the ground under a point (item space), looking down from a little above y; null: nothing there */
export type Ground=(x:number,y:number,z:number)=>number|null

/** the point behind the reindeer that the sled follows, and how far behind it the sled's middle is */
const HITCH=-0.75,LENGTH=1.75
const MAX_BEND=0.95
const wrap=(a:number)=>Math.atan2(Math.sin(a),Math.cos(a))
const clamp=(x:number,a:number,b:number)=>x<a?a:x>b?b:x

const ROOM=new THREE.Sphere(new THREE.Vector3(0,0.7,0.1),1.6)
let loading:Promise<{geometry:THREE.BufferGeometry;data:SledData;full:number}>|null=null
let loadedFrom=''
export function loadSled(url:string){
 if(!loading||loadedFrom!==url){
  loadedFrom=url
  loading=new GLTFLoader().loadAsync(url).then(gltf=>{
   let geometry:THREE.BufferGeometry|null=null,data:SledData|null=null,full=Infinity
   gltf.scene.traverse(o=>{if((o.userData as {sled?:SledData}).sled)data=(o.userData as {sled:SledData}).sled;if((o as THREE.Mesh).isMesh){geometry=(o as THREE.Mesh).geometry;full=(o.userData as {full?:number}).full??((o as THREE.Mesh).geometry.userData as {full?:number}).full??Infinity}})
   if(!geometry||!data)throw new Error('reindeer: the sled file is incomplete')
   return {geometry,data,full}
  })
  loading.catch(()=>{loading=null})
 }
 return loading
}

export class Sled{
 /** add to the item's group */
 readonly object=new THREE.Group()
 /** the sled itself (its seat and its hit box ride on it) */
 readonly body=new THREE.Group()
 data:SledData|null=null
 x=0;y=0;z=0;yaw=0;pitch=0
 private placed=false
 private shown=0
 out=false
 private readonly material:THREE.MeshStandardMaterial
 private readonly ropes:Ropes
 private wanted=false;private gone=false
 constructor(private url:string,private rig:Rig,private onPop:(out:boolean,at:THREE.Vector3)=>void,private prepare:(o:THREE.Object3D)=>Promise<unknown>){
  this.material=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,metalness:1})
  this.material.onBeforeCompile=s=>{
   s.vertexShader=s.vertexShader.replace('#include <common>','#include <common>\nattribute vec4 _mat;\nvarying vec2 vMat;').replace('#include <begin_vertex>','#include <begin_vertex>\nvMat=_mat.xy;')
   s.fragmentShader=s.fragmentShader.replace('#include <common>','#include <common>\nvarying vec2 vMat;').replace('#include <roughnessmap_fragment>','float roughnessFactor=vMat.x;').replace('#include <metalnessmap_fragment>','float metalnessFactor=vMat.y;')
  }
  this.material.customProgramCacheKey=()=>'reindeer-sled-1'
  this.ropes=new Ropes()
  this.object.name='reindeer-sled'
  this.object.add(this.body,this.ropes.mesh)
  this.object.visible=false
 }
 /** fetched the first time it is asked for */
 private fetch(){
  if(this.wanted)return
  this.wanted=true
  loadSled(this.url).then(async({geometry,data,full})=>{
   const mesh=new THREE.Mesh(geometry,this.material)
   mesh.castShadow=true;mesh.receiveShadow=true;mesh.raycast=()=>{}
   mesh.userData.full=full;lighten(mesh,ROOM)
   // (its shaders are made ready behind the scenes first: made at the first picture, everything would stop for a moment)
   const both=new THREE.Group();both.add(mesh,new THREE.Mesh(this.ropes.mesh.geometry,this.ropes.mesh.material))
   both.children[1].receiveShadow=this.ropes.mesh.receiveShadow
   await this.prepare(both)
   if(this.gone)return
   this.body.add(mesh);this.data=data
  }).catch(e=>{this.wanted=false;console.warn('[reindeer] the sled could not be loaded',e)})
 }
 /** its bench as it is drawn just now (world) */
 seatPoint(out:THREE.Vector3){out.set(0,0.8,-0.12);if(this.data)out.fromArray(this.data.seat);return out.applyMatrix4(this.body.matrixWorld)}
 /** fully there (its seat can be used) */
 get ready(){return this.out&&!!this.data&&this.shown>0.95}

 /**
  * Every frame. deer: where the reindeer is; placed: its body's matrix (item space); out: is it wanted; air: the
  * reindeer is off the ground; reins: draw them (not through somebody on its back)
  */
 update(dt:number,out:boolean,deer:Place,placed:THREE.Matrix4,air:boolean,ground:Ground,reins:boolean){
  if(out)this.fetch()
  const have=!!this.data,was=this.out
  this.out=out
  if(!have||(!out&&this.shown<=0)){this.shown=0;this.object.visible=false;this.placed=false;return}
  this.shown=clamp(this.shown+dt*(out?2.4:-4),0,1)
  this.follow(dt,deer,air,ground)
  if(this.shown>0&&(!this.object.visible||was!==out))this.onPop(out,at.set(this.x,this.y+0.7,this.z))
  this.object.visible=this.shown>0
  // it springs out (a little past its size and back)
  const k=this.shown,s=out?1-Math.pow(1-k,3)+Math.sin(k*Math.PI)*0.12*(1-k):k*k
  this.body.position.set(this.x,this.y,this.z)
  this.body.rotation.set(this.pitch,this.yaw,0,'YXZ')
  this.body.scale.setScalar(Math.max(0.001,s))
  this.body.updateMatrix()
  this.ropes.mesh.visible=k>0.6
  if(this.ropes.mesh.visible)this.ropes.update(this.rig,placed,this.body.matrix,this.data!,reins)
 }

 private follow(dt:number,d:Place,air:boolean,ground:Ground){
  const sin=Math.sin(d.yaw),cos=Math.cos(d.yaw)
  const hx=d.x+sin*HITCH,hz=d.z+cos*HITCH
  let dx=hx-this.x,dz=hz-this.z,flat=Math.hypot(dx,dz)
  if(!this.placed||flat>LENGTH+3||Math.abs(this.y-d.y)>4){
   // straight behind
   this.placed=true;this.yaw=d.yaw;this.x=hx-sin*LENGTH;this.z=hz-cos*LENGTH;this.y=air?d.y:ground(this.x,d.y,this.z)??d.y;this.pitch=0
   dx=hx-this.x;dz=hz-this.z;flat=LENGTH
  }
  let yaw=flat>0.05?Math.atan2(dx,dz):d.yaw
  const bend=wrap(yaw-d.yaw)
  if(Math.abs(bend)>MAX_BEND)yaw=d.yaw+Math.sign(bend)*MAX_BEND
  this.yaw=wrap(yaw)
  const s=Math.sin(this.yaw),c=Math.cos(this.yaw)
  this.x=hx-s*LENGTH;this.z=hz-c*LENGTH
  let wantY:number,wantPitch:number
  const under=air?null:ground(this.x,Math.max(this.y,d.y),this.z)
  if(under!==null){
   const f=ground(this.x+s*0.8,under+0.2,this.z+c*0.8),r=ground(this.x-s*0.8,under+0.2,this.z-c*0.8)
   wantY=f!==null&&r!==null?Math.max(under,(f+r)/2):under
   wantPitch=f!==null&&r!==null?clamp(-Math.atan2(f-r,1.6),-0.5,0.5):0
  }else{
   // in the air it swings up behind the reindeer and levels out
   wantY=d.y;wantPitch=clamp(-Math.atan2(d.y-this.y,LENGTH),-0.6,0.6)
  }
  const kY=1-Math.exp(-dt*(air?3.2:14)),kP=1-Math.exp(-dt*(air?5:10))
  this.y+=(wantY-this.y)*kY;this.pitch+=(wantPitch-this.pitch)*kP
 }
 dispose(){this.gone=true;this.material.dispose();this.ropes.dispose()}
}
const at=new THREE.Vector3()

/** two traces (from the girth to the sled's bar) and two reins (from the collar to the dash): thin leather straps */
const SEGS=9,LINES=4
class Ropes{
 readonly mesh:THREE.Mesh
 private readonly pos:Float32Array
 constructor(){
  const n=LINES*(SEGS+1)*4
  this.pos=new Float32Array(n*3)
  const idx:number[]=[]
  for(let l=0;l<LINES;l++)for(let i=0;i<SEGS;i++)for(let k=0;k<4;k++){
   const a=(l*(SEGS+1)+i)*4+k,b=(l*(SEGS+1)+i)*4+(k+1)%4
   idx.push(a,b,a+4,b,b+4,a+4)
  }
  const g=new THREE.BufferGeometry()
  g.setAttribute('position',new THREE.BufferAttribute(this.pos,3).setUsage(THREE.DynamicDrawUsage))
  g.setIndex(idx)
  this.mesh=new THREE.Mesh(g,new THREE.MeshStandardMaterial({color:'#5a2f1a',roughness:0.7,flatShading:true,side:THREE.DoubleSide}))
  this.mesh.frustumCulled=false;this.mesh.raycast=()=>{}
  this.mesh.name='reindeer-sled-ropes'
 }
 update(rig:Rig,placed:THREE.Matrix4,sled:THREE.Matrix4,data:SledData,reins:boolean){
  for(let l=0;l<LINES;l++){
   const s=l%2?-1:1,rein=l>=2
   if(!rein){
    rig.point('loin',p0.set(0.232*s,0.80,0.13),p0).applyMatrix4(placed)
    p2.set(data.bar[0]*s,data.bar[1],data.bar[2]).applyMatrix4(sled)
    p1.addVectors(p0,p2).multiplyScalar(0.5);p1.y-=0.05
   }else{
    rig.point('neck',p0.set(0.165*s,0.99,0.585),p0).applyMatrix4(placed)
    p2.set(data.rein[0]*s,data.rein[1],data.rein[2]).applyMatrix4(sled)
    rig.point('loin',p1.set(0.34*s,1.10,-0.35),p1).applyMatrix4(placed)
    if(!reins)p1.copy(p0),p2.copy(p0)
   }
   dir.subVectors(p2,p0).normalize();u.set(0,1,0).addScaledVector(dir,-dir.y).normalize();w.crossVectors(dir,u)
   const h=rein?0.007:0.013,t=rein?0.004:0.005
   for(let i=0;i<=SEGS;i++){
    const k=i/SEGS,a=(1-k)*(1-k),b=2*k*(1-k),c=k*k
    for(let j=0;j<4;j++){
     const su=j===0||j===1?h:-h,sw=j===0||j===3?t:-t,o=((l*(SEGS+1)+i)*4+j)*3
     this.pos[o]=p0.x*a+p1.x*b+p2.x*c+u.x*su+w.x*sw
     this.pos[o+1]=p0.y*a+p1.y*b+p2.y*c+u.y*su+w.y*sw
     this.pos[o+2]=p0.z*a+p1.z*b+p2.z*c+u.z*su+w.z*sw
    }
   }
  }
  this.mesh.geometry.getAttribute('position').needsUpdate=true
 }
 dispose(){this.mesh.geometry.dispose();(this.mesh.material as THREE.Material).dispose()}
}
const p0=new THREE.Vector3(),p1=new THREE.Vector3(),p2=new THREE.Vector3(),dir=new THREE.Vector3(),u=new THREE.Vector3(),w=new THREE.Vector3()
