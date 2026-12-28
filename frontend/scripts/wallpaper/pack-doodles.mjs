// 给「办公涂鸦」排位置：大的先放开，中的、小的往空的地方放，最后用小零碎塞满缝（按真实形状算，不碰到，四边能接上）。
// 只有加了、改了 doodles.mjs 里的图案才要重跑：node scripts/wallpaper/pack-doodles.mjs，再跑 node scripts/make-wallpapers.mjs。
// 用系统的 Edge 把形状画出来算；结果写进 doodle-layout.json：[图案, x, y, 转几度, 放大多少]
import { writeFileSync } from 'node:fs'
import { chromium } from '@playwright/test'
import * as I from './doodles.mjs'

const W = 600
const H = 660
const b = await chromium.launch({ channel: 'msedge' })
const p = await b.newPage()
const placed=await p.evaluate(async({I,W,H})=>{
let seed=20261228;const rnd=()=>(seed=seed*16807%2147483647)/2147483647
const occ=new Uint8Array(W*H),out=[]
const D=190
const mask=async(s,rot,k,m)=>{const sv=`<svg xmlns="http://www.w3.org/2000/svg" width="${D}" height="${D}" viewBox="${-D/2} ${-D/2} ${D} ${D}" fill="#000" stroke="#000" stroke-width="${1.6+2*m}" stroke-linejoin="round" stroke-linecap="round"><g transform="rotate(${rot})scale(${k})">${s.replaceAll('INK','#000').replaceAll('fill="none"','fill="none"')}</g></svg>`
const im=new Image();im.src='data:image/svg+xml,'+encodeURIComponent(sv);await im.decode();const c=document.createElement('canvas');c.width=c.height=D;const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(im,0,0);const d=x.getImageData(0,0,D,D).data;const r=[];for(let j=0;j<D;j++)for(let i=0;i<D;i++)if(d[(j*D+i)*4+3]>60)r.push([i-D/2,j-D/2]);return r}
const at=(x,y)=>((y%H+H)%H|0)*W+((x%W+W)%W|0)
const put=async(name,s,rot,k,m,tries,far=0)=>{const tight=await mask(s,rot,k,m),wide=await mask(s,rot,k,m+(tries>1000?16:9)),solid=await mask(s,rot,k,0);const test=tight.filter((_,i)=>i%3==0),ring=wide.filter((_,i)=>i%11==0);let best=null
for(let t=0;t<tries;t++){const x=Math.floor(rnd()*W),y=Math.floor(rnd()*H);if(far&&out.some(o=>o[0]===name&&Math.hypot(Math.min(Math.abs(o[1]-x),W-Math.abs(o[1]-x)),Math.min(Math.abs(o[2]-y),H-Math.abs(o[2]-y)))<far))continue
let ok=true;for(const[a,c]of test)if(occ[at(x+a,y+c)]){ok=false;break}if(!ok)continue
let n=0;for(const[a,c]of ring)n+=occ[at(x+a,y+c)];if(!best||n<best[2])best=[x,y,n]
if(name.startsWith('big')&&best)break}
if(!best)return false;for(const[a,c]of solid)occ[at(best[0]+a,best[1]+c)]=1;out.push([name,best[0],best[1],rot,k]);return true}
const mix=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a}
const miss=[]
// 大的：先在 3×3 的格子附近放开，不挤成一团
const bigs=['catLaptop','office','whale','bubbles','balloon','bike','dino','island','panda'];const slots=[[95,85],[300,120],[500,80],[90,310],[300,345],[500,300],[100,530],[300,565],[500,520]]
for(let i=0;i<9;i++){const n=bigs[i],rot=Math.round((rnd()-.5)*10);const x=slots[i][0]+Math.round((rnd()-.5)*40),y=slots[i][1]+Math.round((rnd()-.5)*40);const solid=await mask(I.big[n],rot,1,0);for(const[a,c]of solid)occ[at(x+a,y+c)]=1;out.push([n,x,y,rot,1])}
for(const n of mix(Object.keys(I.mid))){let ok=false;for(const k of[1,.92,.84,.76])if(!ok)ok=await put(n,I.mid[n],Math.round((rnd()-.5)*30),k,4,2500);if(!ok)miss.push(n)}
for(let r=0;r<3;r++)for(const n of mix(Object.keys(I.small)))await put(n,I.small[n],Math.round((rnd()-.5)*50),[1.05,.95,.85,.8][r],4,1000,150)
const T=['sp','ring','dot','plus','sp2','ring','dot','x','h','pill','ring','dot','wave','hex','tri','ring','dot','sp2']
let fail=0;for(let i=0;i<900&&fail<40;i++){const n=T[i%T.length];(await put(n,I.tiny[n],Math.round(rnd()*90-45),1,5.2,500,n=='dot'||n=='ring'?0:44))?fail=0:fail++}
for(let i=0;i<25;i++)await put('dot',I.tiny.dot,0,.7,4.5,600)
return{out,miss,fill:occ.reduce((a,b)=>a+b,0)/occ.length}},{ I: { ...I }, W, H })
await b.close()
console.log(placed.out.length, '个，放不下的：', placed.miss, '铺满', placed.fill.toFixed(2))
writeFileSync(new URL('./doodle-layout.json', import.meta.url), `[\n${placed.out.map((r) => `  ${JSON.stringify(r)}`).join(',\n')}\n]\n`)
