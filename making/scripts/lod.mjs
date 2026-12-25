// Adds a coarse second set of triangles to a model made by deergen.py / sledgen.py: over the same vertices, appended to
// the same index list, so it costs only a few KB. The item draws it for the shadow and from far away.
// Usage: node making/scripts/lod.mjs [public/reindeer.glb public/sled.glb]     (run again after either .py; safe to repeat)
import {readFileSync,writeFileSync} from 'node:fs'
import {MeshoptSimplifier as S} from 'meshoptimizer'
/** how far a coarse surface may be from the real one (m), and the share of triangles to stop at */
const ERROR={coat:0.006,hard:0.006,sled:0.007},SHARE=0.12
await S.ready
for(const file of process.argv.length>2?process.argv.slice(2):['public/reindeer.glb','public/sled.glb']){
 const buf=readFileSync(file),jl=buf.readUInt32LE(12),j=JSON.parse(buf.subarray(20,20+jl).toString()),bin=Buffer.from(buf.subarray(28+jl))
 let out=[...bin.subarray(0,j.buffers[0].byteLength)],grown=false
 for(const mesh of j.meshes){
  const p=mesh.primitives[0],ia=j.accessors[p.indices],pa=j.accessors[p.attributes.POSITION],iv=j.bufferViews[ia.bufferView],pv=j.bufferViews[pa.bufferView]
  if(ia.componentType!==5123||pa.componentType!==5126)throw new Error('unexpected layout')
  const full=mesh.extras?.full??ia.count,io=(iv.byteOffset??0)+(ia.byteOffset??0),index=new Uint32Array(full),pos=new Float32Array(pa.count*3)
  for(let i=0;i<full;i++)index[i]=bin.readUInt16LE(io+i*2)
  const st=pv.byteStride??12,po=(pv.byteOffset??0)+(pa.byteOffset??0)
  for(let i=0;i<pa.count;i++)for(let k=0;k<3;k++)pos[i*3+k]=bin.readFloatLE(po+i*st+k*4)
  const [low,err]=S.simplify(index,pos,3,Math.floor(full*SHARE/3)*3,ERROR[mesh.name],['ErrorAbsolute'])
  while(out.length%4)out.push(0)
  const all=new Uint16Array(full+low.length);all.set(index);all.set(low,full)
  j.bufferViews.push({buffer:0,byteOffset:out.length,byteLength:all.byteLength,target:34963})
  out=out.concat([...new Uint8Array(all.buffer)])
  j.accessors[p.indices]={bufferView:j.bufferViews.length-1,componentType:5123,type:'SCALAR',count:all.length}
  mesh.extras={...mesh.extras,full}
  grown=true
  console.log(file,mesh.name,full/3,'->',low.length/3,'triangles, off by at most',(err*1000).toFixed(1),'mm')
 }
 if(!grown)continue
 // drop what nothing points at any more (the old index lists)
 const used=new Set([...j.accessors.map(a=>a.bufferView),...(j.images??[]).map(i=>i.bufferView)]),map=new Map(),views=[];let data=[]
 j.bufferViews.forEach((v,i)=>{if(!used.has(i))return;while(data.length%4)data.push(0);map.set(i,views.length);const o=v.byteOffset??0;views.push({...v,byteOffset:data.length});data=data.concat(out.slice(o,o+v.byteLength))})
 for(const a of j.accessors)a.bufferView=map.get(a.bufferView)
 for(const i of j.images??[])i.bufferView=map.get(i.bufferView)
 while(data.length%4)data.push(0)
 j.bufferViews=views;j.buffers=[{byteLength:data.length}]
 let js=Buffer.from(JSON.stringify(j));js=Buffer.concat([js,Buffer.alloc((4-js.length%4)%4,32)])
 const h=Buffer.alloc(20),h2=Buffer.alloc(8);h.write('glTF');h.writeUInt32LE(2,4);h.writeUInt32LE(28+js.length+data.length,8);h.writeUInt32LE(js.length,12);h.writeUInt32LE(0x4e4f534a,16);h2.writeUInt32LE(data.length,0);h2.writeUInt32LE(0x004e4942,4)
 writeFileSync(file,Buffer.concat([h,js,h2,Buffer.from(data)]))
 console.log(file,buf.length,'->',28+js.length+data.length,'bytes')
}
