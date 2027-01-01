import data from '../app/morph-expressions.json'
import {CommandError} from './errors.js'
// Morph 表情 MCP 工具:与面板共用 490 预设数据、tween 插值与组合合成数学。
const lib=data.expressions,byId=new Map(lib.map(e=>[e.id,e]))
let current={},selected=null,raf=0,seq={state:'idle',mode:'',phase:'',cycle:0}
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2
const lerpW=(a,b,t)=>{const o={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
  const v=(a[k]||0)+((b[k]||0)-(a[k]||0))*t;if(v>0.0005)o[k]=Math.min(1,v)}return o}
export function composeLayers(spec){const r={}
  for(const L of spec){if(L.enabled===false)continue;const w=L.weight??1
    for(const[k,v]of Object.entries(L.weights||{})){const cur=r[k]||0
      if(L.mode==='additive')r[k]=cur+v*w
      else if(L.mode==='replace')r[k]=cur+(v-cur)*w
      else if(L.mode==='override')r[k]=v*w
      else if(L.mode==='multiply')r[k]=cur*((1-w)+w*v)
      else if(L.mode==='max')r[k]=Math.max(cur,v*w)
      r[k]=Math.max(0,Math.min(1,r[k]))}}
  for(const k of Object.keys(r))if(r[k]<=0.0005)delete r[k]
  return r}
function write(ctx,weights,phase){
  current=weights
  const head=ctx.body.head
  if(!head)throw new CommandError('Load a Creator body to use Morph expressions.')
  const byName=new Map((head.mappedExpressions||[]).map(p=>[p.name,p.channels])),raw={}
  for(const[name,w]of Object.entries(weights)){
    const channels=byName.get(name);if(!channels)continue
    for(const[id,x]of Object.entries(channels))raw[id]=Math.min(1,(raw[id]||0)+x*w)}
  ctx.edit(s=>{s.head.expression={};s.head.rawExpression=raw},phase,{panel:false})
}
function tweenTo(ctx,target,duration,onDone){
  cancelAnimationFrame(raf)
  const from={...current},t0=performance.now()
  const step=now=>{const t=duration<=0?1:Math.min(1,(now-t0)/duration)
    write(ctx,lerpW(from,target,ease(t)),t<1?'drag':'commit')
    if(t<1)raf=requestAnimationFrame(step);else onDone?.()}
  raf=requestAnimationFrame(step)
}
function stopSeq(phase='stopped'){cancelAnimationFrame(raf);seq={state:'idle',mode:seq.mode,phase,cycle:seq.cycle}}
const get=id=>{const e=byId.get(id);if(!e)throw new CommandError('Unknown expression id: '+id);return e}
const scaled=(e,intensity)=>Object.fromEntries(Object.entries(e.weights).map(([k,v])=>[k,v*intensity]))

export function run(ctx,name,args){
  switch(name){
    case 'humanoit_list_expressions':{
      const q=(args.query||'').toLowerCase()
      const list=lib.filter(e=>(!args.category||e.category===args.category)&&
        (!q||(e.name_zh+' '+e.name_en+' '+e.id).toLowerCase().includes(q)))
      return {total:list.length,offset:args.offset,expressions:list.slice(args.offset,args.offset+args.limit)
        .map(e=>({id:e.id,name_zh:e.name_zh,name_en:e.name_en,category:e.category,intensity:e.intensity,
          channels:Object.keys(e.weights).length,zero_placeholders:e.zero_placeholders||[]}))}}
    case 'humanoit_set_expression':{
      const e=get(args.id);stopSeq('single');selected=e.id
      const target=scaled(e,args.intensity)
      if(e.keyframes?.length){
        seq={state:'playing',mode:'dynamic',phase:e.id,cycle:0}
        const frames=e.keyframes,t0=performance.now(),from={...current}
        const step=now=>{const el=now-t0;let i=frames.findIndex(f=>f.t>=el)
          if(i<0){write(ctx,scaled({weights:frames.at(-1).weights},args.intensity),'commit')
            seq={state:'idle',mode:'dynamic',phase:'done',cycle:1};return}
          const prev=i===0?{t:0,weights:from}:frames[i-1],next=frames[i]
          const t=next.t===prev.t?1:(el-prev.t)/(next.t-prev.t)
          write(ctx,lerpW(prev.weights,scaled({weights:next.weights},args.intensity),
            ease(Math.max(0,Math.min(1,t)))),'drag')
          raf=requestAnimationFrame(step)}
        raf=requestAnimationFrame(step)
      }else tweenTo(ctx,target,args.durationMs)
      return {applied:e.id,weights:target}}
    case 'humanoit_blend_expressions':{
      stopSeq('blend');selected=null
      const composed=composeLayers(args.layers.map(L=>({...L,weights:get(L.id).weights})))
      tweenTo(ctx,composed,args.durationMs)
      return {weights:composed}}
    case 'humanoit_expression_sequence':{
      const A=get(args.a),B=get(args.b);stopSeq('start')
      seq={state:'playing',mode:args.mode,phase:'toA',cycle:0};selected=null
      const go=(e,phase,done)=>{seq.phase=phase;tweenTo(ctx,e.weights,args.durationMs,done)}
      if(args.mode==='a-b')go(A,'A',()=>go(B,'B',()=>{
        seq={state:'idle',mode:args.mode,phase:'done-at-B',cycle:1}}))
      else if(args.mode==='a-b-keep')go(A,'A',()=>go(B,'B-keep',()=>{
        seq.phase='keeping';const t0=performance.now()
        const wait=now=>{if(now-t0<args.keepMs){raf=requestAnimationFrame(wait);return}
          if(args.keepReturn)go(A,'return-A',()=>{
            seq={state:'idle',mode:args.mode,phase:'done-returned-A',cycle:1}})
          else seq={state:'idle',mode:args.mode,phase:'done-keep-B',cycle:1}}
        raf=requestAnimationFrame(wait)}))
      else{const cycle=()=>go(A,'A',()=>go(B,'B',()=>{seq.cycle++
        if(args.loops===0||seq.cycle<args.loops)cycle()
        else seq={state:'idle',mode:args.mode,phase:'done',cycle:seq.cycle}}));cycle()}
      return {started:true,mode:args.mode,a:A.id,b:B.id}}
    case 'humanoit_get_expression':
      return {weights:{...current},selected,sequence:{...seq}}
    case 'humanoit_reset_expression':
      stopSeq('neutral');selected=null;tweenTo(ctx,{},args.durationMs)
      return {weights:{}}
    default:throw new CommandError('Unknown expression operation.')
  }
}
