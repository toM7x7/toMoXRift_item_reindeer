// 音：鈴は録音（Freesound の CC0、public/bell-*.mp3、出典は README）、ほかは合成。
// AudioContext はページで1つを共有し、失敗しても（非対応・自動再生の制限・読み込めない）動きには影響させない。
// 鈴のファイルが読めないうちは、合成の鈴で鳴らす。
import {FileLoader} from 'three'
import type {SoundName} from './motions'

type WindowWithWebkitAudio=Window&{webkitAudioContext?:typeof AudioContext}
let shared:AudioContext|null=null
let noise:AudioBuffer|null=null

function context(){
 if(shared)return shared
 try{const Ctor=window.AudioContext||(window as WindowWithWebkitAudio).webkitAudioContext;shared=Ctor?new Ctor():null}catch{shared=null}
 if(shared)loadBells()
 return shared
}
function noiseBuffer(ctx:AudioContext){
 if(noise)return noise
 noise=ctx.createBuffer(1,ctx.sampleRate,ctx.sampleRate)
 const d=noise.getChannelData(0)
 let s=12345
 for(let i=0;i<d.length;i++){s=(Math.imul(s,1664525)+1013904223)|0;d[i]=(s>>>8)/8388608-1}
 return noise
}
const LEVEL:Record<SoundName,number>={clop:0.22,click:0.08,bellStep:0.16,bellSky:0.22,bellShake:0.26,scrape:0.2,grunt:0.3,snort:0.2,thud:0.4}

/** the recorded sleigh bells: which files each kind of jingle picks from (two of each, never the same twice running) */
const BELL_FILES:Record<'bellStep'|'bellSky'|'bellShake',string[]>={
 bellStep:['bell-short-1.mp3','bell-short-2.mp3'],
 bellSky:['bell-mid-1.mp3','bell-mid-2.mp3'],
 bellShake:['bell-long-1.mp3','bell-long-2.mp3'],
}
type BellKind=keyof typeof BELL_FILES
const bellBuffers=new Map<string,AudioBuffer|null>()
const lastBell=new Map<BellKind,number>()
let bellBase:string|null=null
/** where the item's files are (useXRift().baseUrl): the bells load from there once there is an AudioContext */
export function setSoundBase(base:string){
 if(bellBase===base)return
 bellBase=base
 loadBells()
}
function loadBells(){
 const ctx=context()
 if(!ctx||bellBase===null)return
 for(const files of Object.values(BELL_FILES))for(const f of files){
  const url=bellBase+f
  if(bellBuffers.has(url))continue
  bellBuffers.set(url,null)
  new FileLoader().setResponseType('arraybuffer').loadAsync(url)
   .then(data=>ctx.decodeAudioData(data as ArrayBuffer))
   .then(b=>{bellBuffers.set(url,b)},()=>{})
 }
}
/** a recorded jingle, a little higher or lower each time; false if the files are not there (yet) */
function playBell(ctx:AudioContext,out:AudioNode,t:number,kind:BellKind){
 if(bellBase===null)return false
 const files=BELL_FILES[kind]
 let i=Math.floor(Math.random()*files.length)
 if(files.length>1&&i===lastBell.get(kind))i=(i+1)%files.length
 const buf=bellBuffers.get(bellBase+files[i])
 if(!buf)return false
 lastBell.set(kind,i)
 const src=ctx.createBufferSource()
 src.buffer=buf
 src.playbackRate.value=0.93+Math.random()*0.15
 src.connect(out)
 src.start(t)
 return true
}

function tone(ctx:AudioContext,out:AudioNode,t:number,type:OscillatorType,f0:number,f1:number,dur:number,gain:number,attack=0.003){
 const o=ctx.createOscillator(),g=ctx.createGain()
 o.type=type
 o.frequency.setValueAtTime(f0,t)
 o.frequency.exponentialRampToValueAtTime(Math.max(1,f1),t+dur)
 g.gain.setValueAtTime(0.0001,t)
 g.gain.exponentialRampToValueAtTime(gain,t+attack)
 g.gain.exponentialRampToValueAtTime(0.0001,t+dur)
 o.connect(g).connect(out)
 o.start(t);o.stop(t+dur+0.02)
}
function hiss(ctx:AudioContext,out:AudioNode,t:number,kind:BiquadFilterType,freq:number,q:number,dur:number,gain:number,attack=0.002){
 const n=ctx.createBufferSource(),f=ctx.createBiquadFilter(),g=ctx.createGain()
 n.buffer=noiseBuffer(ctx)
 f.type=kind;f.frequency.value=freq;f.Q.value=q
 g.gain.setValueAtTime(0.0001,t)
 g.gain.exponentialRampToValueAtTime(gain,t+attack)
 g.gain.exponentialRampToValueAtTime(0.0001,t+dur)
 n.connect(f).connect(g).connect(out)
 n.start(t,Math.random()*0.5,dur+0.02)
}
/** one small sleigh bell: a few inharmonic partials, struck */
function bell(ctx:AudioContext,out:AudioNode,t:number,f:number,gain:number){
 for(const [m,d,g] of [[1,0.32,1],[1.48,0.22,0.6],[2.12,0.16,0.45],[2.93,0.1,0.3]] as const)tone(ctx,out,t,'sine',f*m,f*m*0.997,d,gain*g,0.0015)
 hiss(ctx,out,t,'highpass',6000,0.7,0.02,gain*0.4)
}

/** @param gain 0..1 how hard  @param distance from the listener (m) */
export function playSound(name:SoundName,gain:number,distance:number){
 const ctx=context()
 if(!ctx)return
 if(ctx.state==='suspended'){ctx.resume().catch(()=>{});if(ctx.state==='suspended')return}
 const level=LEVEL[name]*gain/(1+(distance/5)**2)
 if(level<0.002)return
 const t=ctx.currentTime+0.005
 const out=ctx.createGain()
 out.gain.value=level
 out.connect(ctx.destination)
 switch(name){
  case 'clop':
   tone(ctx,out,t,'sine',140,70,0.09,1)
   hiss(ctx,out,t,'bandpass',900,1.2,0.05,0.5)
   break
  case 'click':
   // the reindeer's click: a tendon slipping over a bone in the foot, a dry tick
   hiss(ctx,out,t,'bandpass',2600,6,0.025,1,0.001)
   tone(ctx,out,t,'triangle',1900,1500,0.02,0.5,0.001)
   break
  case 'bellStep':case 'bellSky':case 'bellShake':{
   if(playBell(ctx,out,t,name))break
   // not loaded (yet): the synthesised bells
   const n=3+Math.floor(Math.random()*3)
   out.gain.value=level*0.6
   for(let i=0;i<n;i++)bell(ctx,out,t+Math.random()*0.09,2350+Math.random()*900,0.6+Math.random()*0.4)
   break
  }
  case 'scrape':
   hiss(ctx,out,t,'bandpass',1400,0.9,0.22,1,0.02)
   hiss(ctx,out,t+0.05,'highpass',3500,0.7,0.18,0.5,0.02)
   break
  case 'snort':
   hiss(ctx,out,t,'bandpass',800,1.4,0.24,1,0.01)
   break
  case 'grunt':{
   // a low, pulsed 'ugh'
   const f=ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=520;f.Q.value=2;f.connect(out)
   for(let i=0;i<4;i++)tone(ctx,f,t+i*0.075,'sawtooth',105-i*6,90-i*6,0.09,0.8,0.01)
   hiss(ctx,f,t,'bandpass',300,1.2,0.3,0.5)
   break
  }
  case 'thud':
   tone(ctx,out,t,'sine',75,40,0.3,1)
   hiss(ctx,out,t,'lowpass',300,0.7,0.2,0.6)
   break
 }
}
