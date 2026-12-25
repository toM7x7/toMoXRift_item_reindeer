/**
 * Loads public/reindeer.glb (made by making/scripts/deergen.py) and builds the two skinned meshes:
 *  - the coat: body, legs and ears with the side photo projected on them
 *  - the hard parts: hooves, dewclaws, eyes, antlers, the collar and its bells (vertex colours)
 * Bones are flat (all children of the same group as the meshes): each bone's matrix is its skinning matrix K times
 * its resting pivot, and its inverse is the pivot taken away, so a vertex goes to K * (resting position).
 */
import * as THREE from 'three'
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js'
import type {RigData} from './rig'

export interface DeerSource{rig:RigData;coat:THREE.BufferGeometry;hard:THREE.BufferGeometry;map:THREE.Texture|null;/** how many indices the full-detail triangles take (the coarse ones follow) */full:{coat:number;hard:number}}

const cache=new Map<string,Promise<DeerSource>>()

export function loadDeer(url:string):Promise<DeerSource>{
 let p=cache.get(url)
 if(!p){
  p=new GLTFLoader().loadAsync(url).then(gltf=>{
   let rig:RigData|null=null,coat:THREE.BufferGeometry|null=null,hard:THREE.BufferGeometry|null=null,map:THREE.Texture|null=null
   const full={coat:Infinity,hard:Infinity}
   gltf.scene.traverse(o=>{
    const r=(o.userData as {deer?:RigData}).deer
    if(r)rig=r
    const mesh=o as THREE.Mesh
    if(!mesh.isMesh)return
    if(mesh.name==='coat'||mesh.name==='hard')full[mesh.name]=(mesh.userData as {full?:number}).full??(mesh.geometry.userData as {full?:number}).full??Infinity
    if(mesh.name==='coat'){coat=mesh.geometry;map=(mesh.material as THREE.MeshStandardMaterial).map??null}
    if(mesh.name==='hard')hard=mesh.geometry
   })
   if(!rig||!coat||!hard)throw new Error('reindeer: the model file is incomplete')
   for(const g of [coat,hard] as THREE.BufferGeometry[]){
    g.setAttribute('skinIndex',g.getAttribute('_joints'))
    g.setAttribute('skinWeight',g.getAttribute('_weights'))
    g.setAttribute('normal',g.getAttribute('_nrm'))
   }
   return {rig,coat,hard,map,full}
  })
  p.catch(()=>cache.delete(url))
  cache.set(url,p)
 }
 return p
}

export interface DeerLook{coat:THREE.MeshStandardMaterial;hard:THREE.MeshStandardMaterial;uniforms:{hideHead:{value:number};nose:{value:number}};dispose():void}

/**
 * The coat: one texture with the side photo (uv), the back from above and the saddle cloth. Surfaces that face up
 * take the back's own photo; where neither camera saw the surface (the rump, the chest) the photo is softened, and
 * fine hair noise stands in for detail. Head, jaw and ears can be left out (the wearer's own first-person view).
 */
export function makeLook(src:DeerSource):DeerLook{
 const uniforms={hideHead:{value:0},nose:{value:0},noseAt:{value:new THREE.Vector4(0,src.rig.nose[1]-0.004,src.rig.nose[2]-0.012,0.05)}}
 const back=src.rig.back
 const backV=new THREE.Vector4(back.v0,back.u1,back.x,back.du)
 const coat=new THREE.MeshStandardMaterial({map:src.map,roughness:0.92,metalness:0,side:THREE.DoubleSide,shadowSide:THREE.BackSide})
 if(src.map){src.map.colorSpace=THREE.SRGBColorSpace;src.map.anisotropy=4;src.map.needsUpdate=true}
 coat.onBeforeCompile=shader=>{
  shader.uniforms.uHideHead=uniforms.hideHead
  shader.uniforms.uNose=uniforms.nose
  shader.uniforms.uNoseAt=uniforms.noseAt
  shader.uniforms.uBack={value:backV}
  shader.vertexShader=shader.vertexShader
   .replace('#include <common>',`#include <common>
attribute vec4 _look;
varying vec3 vRestN;
varying vec3 vRestP;
varying vec2 vLook;`)
   .replace('#include <begin_vertex>',`#include <begin_vertex>
vRestN=normal;vRestP=position;vLook=_look.xy;`)
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <common>',`#include <common>
uniform float uHideHead;
uniform float uNose;
uniform vec4 uNoseAt;
uniform vec4 uBack;
varying vec3 vRestN;
varying vec3 vRestP;
varying vec2 vLook;
float rd_hash(vec3 p){p=fract(p*vec3(0.1031,0.1030,0.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float rd_noise(vec3 p){
 vec3 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
 return mix(mix(mix(rd_hash(i),rd_hash(i+vec3(1,0,0)),f.x),mix(rd_hash(i+vec3(0,1,0)),rd_hash(i+vec3(1,1,0)),f.x),f.y),
            mix(mix(rd_hash(i+vec3(0,0,1)),rd_hash(i+vec3(1,0,1)),f.x),mix(rd_hash(i+vec3(0,1,1)),rd_hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}`)
   .replace('#include <map_fragment>',`
// the wearer's own first-person view: no head
if(uHideHead>0.5&&vLook.x>0.5)discard;
// from inside the neck the far side of the skin is seen (in shadow), or the chest below would be a hole; nobody else sees it
if(uHideHead<0.5&&!gl_FrontFacing)discard;
vec4 texel=texture2D(map,vMapUv);
if(vLook.y>-0.5){
 vec3 rn=normalize(vRestN);
 float away=1.0-smoothstep(0.2,0.7,abs(rn.x));
 texel=mix(texel,textureLod(map,vMapUv,3.5),away*0.8);
 // the back, seen from above
 float up=smoothstep(0.35,0.75,rn.y)*clamp(vLook.y,0.0,1.0);
 vec2 bu=vec2(vMapUv.x-uBack.w,uBack.x+(1.0-uBack.x)*clamp(vRestP.x/uBack.z*0.5+0.5,0.02,0.98));
 up*=step(bu.x,uBack.y-0.004)*smoothstep(0.004,0.05,bu.x);
 vec2 bc=clamp(bu,vec2(0.002),vec2(uBack.y-0.004,1.0));
 vec4 above=textureGrad(map,bc,dFdx(bu),dFdy(bu));
 above=mix(above,textureLod(map,bc,2.6),1.0-smoothstep(-0.52,-0.45,vRestP.z));
 texel=mix(texel,above,up);
 // the white patch round the tail: seen edge-on by both cameras, so soft
 float rump=1.0-smoothstep(-0.50,-0.41,vRestP.z);
 texel=mix(texel,textureLod(map,vMapUv,3.2),rump*0.85*(1.0-up));
 // hair: fine streaks running back along the body and down the legs
 float hair=rd_noise(vRestP*vec3(300.0,110.0,70.0));
 texel.rgb*=mix(1.0,0.80+0.40*hair,0.25+0.45*max(away*(1.0-up),rump));
}
float nose=uNose*(1.0-smoothstep(uNoseAt.w*0.62,uNoseAt.w,distance(vRestP,uNoseAt.xyz)));
texel.rgb=mix(texel.rgb,vec3(0.72,0.012,0.012)*(0.75+0.5*dot(texel.rgb,vec3(0.6))),nose);
if(!gl_FrontFacing)texel.rgb*=vec3(0.55,0.47,0.42);
diffuseColor*=texel;`)
   .replace('#include <roughnessmap_fragment>','float roughnessFactor=mix(roughness,0.28,nose);')
   .replace('#include <emissivemap_fragment>','#include <emissivemap_fragment>\ntotalEmissiveRadiance+=vec3(1.0,0.03,0.015)*nose*0.6;')
 }
 coat.customProgramCacheKey=()=>'reindeer-coat-10'
 const hard=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,metalness:1})
 hard.onBeforeCompile=shader=>{
  shader.uniforms.uHideHead=uniforms.hideHead
  shader.vertexShader=shader.vertexShader
   .replace('#include <common>','#include <common>\nattribute vec4 _mat;\nattribute vec4 _look;\nvarying vec4 vMat;\nvarying float vHead;')
   .replace('#include <begin_vertex>','#include <begin_vertex>\nvMat=_mat;vHead=_look.x;')
  shader.fragmentShader=shader.fragmentShader
   .replace('#include <common>','#include <common>\nuniform float uHideHead;\nvarying vec4 vMat;\nvarying float vHead;')
   .replace('#include <color_fragment>','#include <color_fragment>\nif(uHideHead>0.5&&(vHead>0.5||length(vViewPosition)<0.34))discard;')
   .replace('#include <roughnessmap_fragment>','float roughnessFactor=vMat.x;')
   .replace('#include <metalnessmap_fragment>','float metalnessFactor=vMat.y;')
 }
 hard.customProgramCacheKey=()=>'reindeer-hard-7'
 return {coat,hard,uniforms,dispose(){coat.dispose();hard.dispose()}}
}
