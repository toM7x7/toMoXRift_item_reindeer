/**
 * Light left in the air where a hoof pushes off it while the reindeer runs on the sky: a few glints that flare and
 * fade, drifting down a little. One Points object, drawn in the item's space (beside the reindeer, not in it), so it
 * stays where it was left while the reindeer runs on. Every screen makes its own from the same strides.
 */
import * as THREE from 'three'

const N=160,LIFE=1.6

export class SkyTrail{
 readonly object:THREE.Points
 private readonly pos:Float32Array
 private readonly age:Float32Array
 private readonly seed:Float32Array
 private readonly vel:Float32Array
 private next=0
 private readonly material:THREE.ShaderMaterial
 private readonly geo:THREE.BufferGeometry
 constructor(){
  this.pos=new Float32Array(N*3);this.age=new Float32Array(N).fill(99);this.seed=new Float32Array(N);this.vel=new Float32Array(N*3)
  for(let i=0;i<N;i++)this.seed[i]=Math.random()
  this.geo=new THREE.BufferGeometry()
  this.geo.setAttribute('position',new THREE.BufferAttribute(this.pos,3))
  this.geo.setAttribute('age',new THREE.BufferAttribute(this.age,1))
  this.geo.setAttribute('seed',new THREE.BufferAttribute(this.seed,1))
  this.material=new THREE.ShaderMaterial({
   // normal blending: a glint has to show against a bright daytime sky as well as at night
   transparent:true,depthWrite:false,blending:THREE.NormalBlending,
   uniforms:{uScale:{value:600},uLife:{value:LIFE}},
   vertexShader:`attribute float age;attribute float seed;uniform float uScale;uniform float uLife;varying float vA;varying float vSeed;
void main(){
 vec4 mv=modelViewMatrix*vec4(position,1.0);
 float k=age/uLife;
 vA=k<1.0?(k<0.08?k/0.08:pow(1.0-k,1.6)):0.0;
 vSeed=seed;
 gl_PointSize=k<1.0?uScale*(0.07+0.08*seed)*(k<0.08?0.6+5.0*k:1.0-0.5*k)/max(0.2,-mv.z):0.0;
 gl_Position=projectionMatrix*mv;
}`,
   fragmentShader:`varying float vA;varying float vSeed;
void main(){
 vec2 d=gl_PointCoord-0.5;float r=length(d)*2.0;
 // a soft round glow with a four-pointed star through it
 float glow=exp(-r*r*6.0);
 float core=exp(-r*r*40.0);
 float star=max(0.0,1.0-abs(d.x)*12.0)*max(0.0,1.0-abs(d.y)*2.1)+max(0.0,1.0-abs(d.y)*12.0)*max(0.0,1.0-abs(d.x)*2.1);
 // gold with a white heart; a few are paler, like frost
 vec3 gold=mix(vec3(1.0,0.72,0.18),vec3(0.75,0.88,1.0),step(0.75,vSeed));
 vec3 col=mix(gold,vec3(1.0,0.98,0.9),clamp(core+star*0.6,0.0,1.0));
 float a=clamp(glow*0.75+star*0.9+core,0.0,1.0)*vA;
 if(a<0.01)discard;
 gl_FragColor=vec4(col,a);
}`,
  })
  this.object=new THREE.Points(this.geo,this.material)
  this.object.frustumCulled=false
  this.object.name='reindeer-sky-trail'
  this.object.renderOrder=5
 }
 /** a puff of glints at p (item space) */
 burst(p:THREE.Vector3,count=5){
  for(let k=0;k<count;k++){
   const i=this.next;this.next=(this.next+1)%N
   const j=Math.random()*0.06
   this.pos[i*3]=p.x+(Math.random()-0.5)*0.08;this.pos[i*3+1]=p.y+(Math.random()-0.5)*0.05;this.pos[i*3+2]=p.z+(Math.random()-0.5)*0.08
   this.vel[i*3]=(Math.random()-0.5)*0.15;this.vel[i*3+1]=-0.12-Math.random()*0.15;this.vel[i*3+2]=(Math.random()-0.5)*0.15
   this.age[i]=-j
  }
 }
 /** how many glints are showing */
 get alive(){let n=0;for(let i=0;i<N;i++)if(this.age[i]<LIFE)n++;return n}
 update(dt:number){
  if(dt<=0)return
  let any=false
  for(let i=0;i<N;i++){
   if(this.age[i]>=LIFE)continue
   any=true
   this.age[i]+=dt
   this.pos[i*3]+=this.vel[i*3]*dt;this.pos[i*3+1]+=this.vel[i*3+1]*dt;this.pos[i*3+2]+=this.vel[i*3+2]*dt
  }
  if(any){(this.geo.getAttribute('position') as THREE.BufferAttribute).needsUpdate=true;(this.geo.getAttribute('age') as THREE.BufferAttribute).needsUpdate=true}
 }
 dispose(){this.geo.dispose();this.material.dispose()}
}
