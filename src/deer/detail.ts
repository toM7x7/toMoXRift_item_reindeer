/**
 * Drawing less where it does not show. Each model file carries a coarse second list of triangles after the full one
 * (making/scripts/lod.mjs; userData.full = where it starts). The shadow is always cast by the coarse one (within a few
 * millimetres), and so is the picture from further than FAR, where those millimetres are less than a pixel.
 */
import * as THREE from 'three'

/** metres from the camera, in the body's own size */
const FAR=9
const c=new THREE.Vector3(),e=new THREE.Vector3()

/** sphere: what holds every pose of it (the mesh's own space): out of sight, it is not drawn */
export function lighten(mesh:THREE.Mesh,sphere:THREE.Sphere){
 mesh.frustumCulled=true
 if((mesh as THREE.SkinnedMesh).isSkinnedMesh)(mesh as THREE.SkinnedMesh).boundingSphere=sphere
 else mesh.geometry.boundingSphere=sphere
 const g=mesh.geometry,all=g.index?.count??0,full=(mesh.userData as {full?:number}).full??all
 if(full>=all)return
 // (the geometry is shared by every reindeer in the room: said anew before each draw)
 g.setDrawRange(0,full)
 mesh.onBeforeRender=(_r,_s,camera)=>{
  c.copy(sphere.center).applyMatrix4(mesh.matrixWorld);e.setFromMatrixPosition(camera.matrixWorld)
  if(c.distanceTo(e)>FAR*mesh.matrixWorld.getMaxScaleOnAxis())g.setDrawRange(full,all-full);else g.setDrawRange(0,full)
 }
 mesh.onBeforeShadow=()=>g.setDrawRange(full,all-full)
 mesh.onAfterShadow=()=>g.setDrawRange(0,full)
}
