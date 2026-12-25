/**
 * What a click (or any ray) finds: a few unseen boxes that ride on the bones, instead of the drawn body.
 * A ray against a skinned mesh bends every vertex on the CPU first (47k triangles: about 17 ms a ray on a PC),
 * so the drawn meshes are left out of ray tests altogether and these ~14 boxes (12 triangles each) stand in.
 * Each box is fitted to the vertices that mostly follow one bone (or one group of bones), along their main axes.
 */
import * as THREE from 'three'
import type {RigData} from './rig'

/** which bones each box covers, and the bone it rides on */
const GROUPS:[string,string[],string][]=[
 ['trunk',['loin','pelvis','chest'],'loin'],
 ['neck',['neck','neck2'],'neck'],
 ['head',['head','jaw','earL','earR'],'head'],
 ...(['L','R'] as const).flatMap(s=>[
  [`shoulder${s}`,[`scap${s}`,`hum${s}`],`hum${s}`],[`fore${s}`,[`rad${s}`],`rad${s}`],[`cannon${s}`,[`can${s}`,`fhoof${s}`],`can${s}`],
  [`thigh${s}`,[`fem${s}`],`fem${s}`],[`shank${s}`,[`tib${s}`],`tib${s}`],[`hock${s}`,[`met${s}`,`hhoof${s}`],`met${s}`],
 ] as [string,string[],string][]),
]

export function buildHitBoxes(rig:RigData,coat:THREE.BufferGeometry,bones:THREE.Bone[],pressable:()=>boolean):THREE.Mesh[]{
 const material=new THREE.MeshBasicMaterial({visible:false}),cast=THREE.Mesh.prototype.raycast
 const pos=coat.getAttribute('position'),joints=coat.getAttribute('_joints'),weights=coat.getAttribute('_weights')
 const index=new Map(rig.bones.map((b,i)=>[b.name,i]))
 // each vertex goes to the bone that moves it most
 const owner=new Int16Array(pos.count)
 for(let i=0;i<pos.count;i++){
  let best=0,w=-1
  for(let k=0;k<4;k++){const wk=weights.getComponent(i,k);if(wk>w){w=wk;best=joints.getComponent(i,k)}}
  owner[i]=best
 }
 const out:THREE.Mesh[]=[]
 const v=new THREE.Vector3()
 for(const [name,members,on] of GROUPS){
  const ids=new Set(members.map(n=>index.get(n)).filter((x):x is number=>x!==undefined))
  const pts:THREE.Vector3[]=[]
  for(let i=0;i<pos.count;i++)if(ids.has(owner[i]))pts.push(new THREE.Vector3().fromBufferAttribute(pos,i))
  const bi=index.get(on)
  if(pts.length<12||bi===undefined)continue
  const box=fitBox(pts)
  const mesh=new THREE.Mesh(new THREE.BoxGeometry(box.size.x,box.size.y,box.size.z),material)
  mesh.name='reindeer-hit-'+name
  // a bone's matrix is K * translate(pivot): a child placed at -pivot is in the resting body's space
  const piv=rig.bones[bi].pivot
  mesh.matrixAutoUpdate=false
  mesh.matrix.makeBasis(box.axes[0],box.axes[1],box.axes[2]).setPosition(v.copy(box.centre).sub(new THREE.Vector3(piv[0],piv[1],piv[2])))
  // (a material that is not visible: never drawn, still found)
  mesh.raycast=(ray,hits)=>{if(pressable())cast.call(mesh,ray,hits)}
  bones[bi].add(mesh)
  out.push(mesh)
 }
 return out
}

/** a box round points along their main axes, the outermost 2% left out at each end */
function fitBox(pts:THREE.Vector3[]){
 const c=new THREE.Vector3()
 for(const p of pts)c.add(p)
 c.divideScalar(pts.length)
 const m=[0,0,0,0,0,0,0,0,0]
 for(const p of pts){const d=[p.x-c.x,p.y-c.y,p.z-c.z];for(let i=0;i<3;i++)for(let j=0;j<3;j++)m[i*3+j]+=d[i]*d[j]}
 const axes=eigen(m)
 const size=new THREE.Vector3(),centre=c.clone()
 axes.forEach((a,k)=>{
  const proj=pts.map(p=>p.clone().sub(c).dot(a)).sort((x,y)=>x-y)
  const lo=proj[Math.floor(proj.length*0.02)],hi=proj[Math.ceil(proj.length*0.98)-1]
  size.setComponent(k,Math.max(0.03,(hi-lo)*(pts.length>250?0.9:1)))
  centre.addScaledVector(a,(lo+hi)/2)
 })
 return {centre,size,axes}
}

/** the eigenvectors of a symmetric 3x3 (Jacobi), right-handed */
function eigen(a:number[]):THREE.Vector3[]{
 const A=a.slice(),V=[1,0,0,0,1,0,0,0,1]
 for(let sweep=0;sweep<30;sweep++){
  for(const [p,q] of [[0,1],[0,2],[1,2]]){
   const apq=A[p*3+q]
   if(Math.abs(apq)<1e-12)continue
   const th=(A[q*3+q]-A[p*3+p])/(2*apq),t=Math.sign(th||1)/(Math.abs(th)+Math.sqrt(th*th+1)),cs=1/Math.sqrt(t*t+1),sn=t*cs
   for(let k=0;k<3;k++){const akp=A[k*3+p],akq=A[k*3+q];A[k*3+p]=cs*akp-sn*akq;A[k*3+q]=sn*akp+cs*akq}
   for(let k=0;k<3;k++){const apk=A[p*3+k],aqk=A[q*3+k];A[p*3+k]=cs*apk-sn*aqk;A[q*3+k]=sn*apk+cs*aqk}
   for(let k=0;k<3;k++){const vkp=V[k*3+p],vkq=V[k*3+q];V[k*3+p]=cs*vkp-sn*vkq;V[k*3+q]=sn*vkp+cs*vkq}
  }
 }
 const x=new THREE.Vector3(V[0],V[3],V[6]).normalize(),y=new THREE.Vector3(V[1],V[4],V[7]).normalize()
 const z=new THREE.Vector3().crossVectors(x,y).normalize()
 return [x,y,z]
}
