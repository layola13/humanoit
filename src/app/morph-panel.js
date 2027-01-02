import {h,div,span,button,info,titleRow,attr,pressed,icon} from './ui.js'
import './morph-panel.css'
import {ageOf,setAge} from '../character/age.js'
import {proportions,editProportions} from '../epic/proportions.js'
import {contourControls} from '../epic/contour.js'
import {localControls} from '../epic/sculpt.js'
import {moods,localLights,defaultKeyElevation,defaultRimElevation} from '../studio/rig-light.js'
import {setLightRigPreset} from './scene-light.js'

// Morph 表情面板:490 个 ARKit 51 通道表情预设(含奇怪/动态/状态),点击经
// mappedExpressions 换算 raw rig 施加。tween 插值引擎:easeInOut、时长可调、
// 打断重定向;动态关键帧与 A/B 序列共用同一引擎。
const cats=[['all','全部'],['fav','收藏 ★'],['basic','基础'],['micro','微表情'],['asymmetric','不对称'],
  ['compound','复合'],['viseme','口型'],['reaction','反应'],['milestone','里程碑'],
  ['weird','奇怪'],['dynamic','动态'],['state','状态']]
let cache=null,loading=null
const ui={cat:'all',query:'',selected:'',duration:600,keepMs:1500,keepReturn:false,loops:3,
  seqA:'',seqB:'',mode:'ab'}
const FAV_KEY='humanoit.morphFavorites.v1'
const loadFavs=()=>{try{return new Set(JSON.parse(localStorage.getItem(FAV_KEY)||'[]'))}catch{return new Set()}}
const favs=loadFavs()
const saveFavs=()=>{try{localStorage.setItem(FAV_KEY,JSON.stringify([...favs]))}catch{}}
const ease=t=>t<.5?4*t*t*t:1-Math.pow(-2*t+2,3)/2
const lerpW=(a,b,t)=>{const o={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
  const v=(a[k]||0)+((b[k]||0)-(a[k]||0))*t;if(v>0.0005)o[k]=Math.min(1,v)}return o}

function load(){
  loading??=import('./morph-expressions.json').then(m=>cache=m.default.expressions)
  return loading
}

export function morphPanel(ctx){
  const head=ctx.body.head
  if(!head)return info('Load a Creator body to use Morph expressions.')
  const status=info('加载表情库…'),grid=div('morph-grid'),detail=div('morph-detail')
  const seqStatus=info('序列:未播放')
  let current={},currentFx={},currentPose={},basePose={},baseCheek=null,raf=0,anim=null,seq={state:'idle',mode:'',phase:'',cycle:0}
  const byId=id=>cache?.find(e=>e.id===id)
  const publish=()=>{window.__morphTween={current:{...current},fx:{...currentFx},pose:JSON.parse(JSON.stringify(currentPose)),animating:!!anim,duration:ui.duration,age:ageOf(ctx.s)}
    window.__morphSeq={...seq,seqA:ui.seqA,seqB:ui.seqB,keepMs:ui.keepMs,loops:ui.loops}}
  const lerpPose=(a,b,t)=>{const o={};for(const k of new Set([...Object.keys(a),...Object.keys(b)])){
    const va=a[k]||[0,0,0],vb=b[k]||[0,0,0],v=va.map((x,i)=>x+(vb[i]-x)*t)
    if(v.some(x=>Math.abs(x)>0.01))o[k]=v}return o}
  const write=(weights,phase,fx={},pose={})=>{
    current=weights;currentFx=fx;currentPose=pose
    const byName=new Map((head.mappedExpressions||[]).map(p=>[p.name,p.channels]))
    const raw={},missing=[]
    for(const [name,w] of Object.entries(weights)){
      const channels=byName.get(name)
      if(!channels){missing.push(name);continue}
      for(const [id,x] of Object.entries(channels))raw[id]=Math.min(1,(raw[id]||0)+x*w)
    }
    ctx.edit(s=>{s.head.expression={};s.head.rawExpression=raw;s.look.skinSweat=(fx.sweat||0)*100;s.look.skinFlush=(fx.flush||0)*100;s.look.reactionTear=(fx.tear||0)*100;s.look.reactionVeil=(fx.veil||0)*100;s.look.reactionMask=(fx.mask||0)*100;s.look.eyeStar=(fx.star||0)*100;s.look.eyeHeart=(fx.heart||0)*100
      // rev12 pose 真消费者:s.angles 关节角(deg),首次捕获用户原值,清零时还原
      for(const j of new Set([...Object.keys(basePose),...Object.keys(pose)])){
        if(!(j in basePose))basePose[j]=s.angles[j]?[...s.angles[j]]:null
        if(pose[j])s.angles[j]=pose[j].map((v,i)=>v+(basePose[j]?.[i]||0))
        else if(basePose[j])s.angles[j]=[...basePose[j]];else delete s.angles[j]}
      if(baseCheek===null)baseCheek=s.head.values.cheekVolume||0
      s.head.values.cheekVolume=Math.max(-100,baseCheek-(fx.cheekIn||0)*80)},phase,{panel:false})
    publish();return{raw,missing}
  }
  // tween 引擎:从当前权重插值到 target,打断时以当前插值点为新起点
  const tweenTo=(target,duration=ui.duration,onDone,fxTarget={},poseTarget={})=>{
    cancelAnimationFrame(raf)
    const from={...current},fromFx={...currentFx},fromPose=currentPose,t0=performance.now()
    anim={from,target:{...target},t0,duration}
    const step=now=>{
      const t=duration<=0?1:Math.min(1,(now-t0)/duration)
      write(lerpW(from,target,ease(t)),t<1?'drag':'commit',lerpW(fromFx,fxTarget,ease(t)),lerpPose(fromPose,poseTarget,ease(t)))
      if(t<1)raf=requestAnimationFrame(step)
      else{anim=null;publish();onDone?.()}
    }
    raf=requestAnimationFrame(step);publish()
  }
  const stopSeq=(why='stopped')=>{cancelAnimationFrame(raf);anim=null
    seq={state:'idle',mode:seq.mode,phase:why,cycle:seq.cycle}
    seqStatus.textContent='序列:'+why;publish()}
  const playKeyframes=e=>{
    stopSeq('dynamic');seq={state:'playing',mode:'dynamic',phase:e.id,cycle:0};publish()
    const frames=e.keyframes,t0=performance.now(),from={...current}
    const step=now=>{
      const el=now-t0
      let i=frames.findIndex(f=>f.t>=el)
      if(i<0){write(frames.at(-1).weights,'commit',frames.at(-1).fx||{},frames.at(-1).pose||{});seq={state:'idle',mode:'dynamic',phase:'done',cycle:1};publish();return}
      const prev=i===0?{t:0,weights:from,fx:currentFx,pose:currentPose}:frames[i-1],next=frames[i]
      const t=next.t===prev.t?1:(el-prev.t)/(next.t-prev.t)
      const et=ease(Math.max(0,Math.min(1,t)));write(lerpW(prev.weights,next.weights,et),'drag',lerpW(prev.fx||{},next.fx||{},et),lerpPose(prev.pose||{},next.pose||{},et))
      raf=requestAnimationFrame(step)
    }
    raf=requestAnimationFrame(step)
  }
  const showDetail=(e,extra='')=>{
    const byName=new Map((head.mappedExpressions||[]).map(p=>[p.name,p.channels]))
    const raw={},missing=[]
    for(const[name,w]of Object.entries(e.weights)){const ch=byName.get(name)
      if(!ch){missing.push(name);continue}
      for(const[id,x]of Object.entries(ch))raw[id]=Math.min(1,(raw[id]||0)+x*w)}
    detail.replaceChildren(div('morph-detail-title',e.name_zh+' · '+e.name_en),
      info('通道 '+Object.keys(e.weights).length+' 个 · raw rig '+Object.keys(raw).length+' 个'+
        (missing.length?' · 未映射 '+missing.join(','):'')+
        (e.zero_placeholders?.length?' · 零占位 '+e.zero_placeholders.join(','):'')+(e.fx?' · fx '+Object.keys(e.fx).join(','):'')+(e.pose?' · pose '+Object.keys(e.pose).join(','):'')+
        '。过渡 '+ui.duration+'ms easeInOut'+extra+'。权重为初值，未渲染对拍。'))
  }
  const apply=e=>{
    stopSeq('single');ui.selected=e.id;render()
    // milestone 年龄锚点联动:写 detail.age,ageHead/ageBody 真消费者施加年龄偏移
    let ageNote=''
    if(e.age_anchor?.years){const from=ageOf(ctx.s);ctx.edit(s=>setAge(s,e.age_anchor.years),'commit',{panel:false})
      ageNote='，年龄锚点 '+e.age_anchor.label_zh+' '+from+'→'+e.age_anchor.years+'岁'}
    if(e.keyframes?.length){playKeyframes(e);showDetail(e,'，动态关键帧 '+e.keyframes.length+' 帧播放中'+ageNote)}
    else{tweenTo(e.weights,ui.duration,null,e.fx||{},e.pose||{});showDetail(e,ageNote)}
  }
  const neutral=button('重置中性',()=>{stopSeq('neutral');ui.selected=''
    tweenTo({});render();detail.replaceChildren(info('重置中性，过渡 '+ui.duration+'ms。'))},
    'RotateCcw','secondary fill')
  // 时长滑杆
  const durLabel=span('','过渡时长 '+ui.duration+'ms')
  const dur=h('input');attr(dur,{type:'range',min:200,max:2000,step:50,value:ui.duration,'aria-label':'过渡时长'})
  dur.oninput=()=>{ui.duration=+dur.value;durLabel.textContent='过渡时长 '+ui.duration+'ms';publish()}
  // 序列区
  const selA=h('select'),selB=h('select')
  attr(selA,{'aria-label':'表情A','data-seq':'A'});attr(selB,{'aria-label':'表情B','data-seq':'B'})
  const fillSelects=()=>{if(!cache)return
    for(const[sel,key]of[[selA,'seqA'],[selB,'seqB']]){
      sel.replaceChildren(...cache.map(e=>{const o=h('option','',e.name_zh);o.value=e.id;return o}))
      if(ui[key])sel.value=ui[key];else{ui[key]=sel.value}
      sel.onchange=()=>{ui[key]=sel.value;publish()}}}
  const setA=button('设当前为A',()=>{if(ui.selected){ui.seqA=ui.selected;selA.value=ui.seqA;publish()}},'','chip')
  const setB=button('设当前为B',()=>{if(ui.selected){ui.seqB=ui.selected;selB.value=ui.seqB;publish()}},'','chip')
  const keepLabel=span('','keep '+ui.keepMs+'ms')
  const keep=h('input');attr(keep,{type:'range',min:0,max:5000,step:100,value:ui.keepMs,'aria-label':'keep时长'})
  keep.oninput=()=>{ui.keepMs=+keep.value;keepLabel.textContent='keep '+ui.keepMs+'ms';publish()}
  const keepReturn=h('input');attr(keepReturn,{type:'checkbox','aria-label':'keep后回A'})
  keepReturn.onchange=()=>ui.keepReturn=keepReturn.checked
  const loops=h('input');attr(loops,{type:'number',min:0,max:99,value:ui.loops,'aria-label':'循环次数0为无限'})
  loops.onchange=()=>{ui.loops=+loops.value;publish()}
  const playSeq=mode=>{
    const A=byId(ui.seqA),B=byId(ui.seqB)
    if(!A||!B){seqStatus.textContent='序列:先选 A 与 B';return}
    stopSeq('start');seq={state:'playing',mode,phase:'toA',cycle:0};publish()
    const go=(target,phase,done)=>{seq.phase=phase;seqStatus.textContent='序列 '+mode+' '+phase+' 第'+(seq.cycle+1)+'轮';publish()
      tweenTo(target.weights,ui.duration,done,target.fx||{},target.pose||{})}
    if(mode==='ab'){go(A,'A',()=>go(B,'B',()=>{seq={state:'idle',mode,phase:'done-at-B',cycle:1};seqStatus.textContent='序列 A-->B 完成，停在 B';publish()}))}
    else if(mode==='keep'){go(A,'A',()=>go(B,'B-keep',()=>{
      seq.phase='keeping';seqStatus.textContent='序列 A-B(keep) 保持 B '+ui.keepMs+'ms';publish()
      const t0=performance.now();anim={keep:true}
      const wait=now=>{if(now-t0<ui.keepMs){raf=requestAnimationFrame(wait);return}
        anim=null
        if(ui.keepReturn)go(A,'return-A',()=>{seq={state:'idle',mode,phase:'done-returned-A',cycle:1};seqStatus.textContent='序列 keep 完成，已回 A';publish()})
        else{seq={state:'idle',mode,phase:'done-keep-B',cycle:1};seqStatus.textContent='序列 keep 完成，保持 B';publish()}}
      raf=requestAnimationFrame(wait)}))}
    else{const cycle=()=>{go(A,'A',()=>go(B,'B',()=>{seq.cycle++
      if(ui.loops===0||seq.cycle<ui.loops)cycle()
      else{seq={state:'idle',mode,phase:'done',cycle:seq.cycle};seqStatus.textContent='序列 A-B-A-B 完成 '+seq.cycle+' 轮';publish()}}))}
      cycle()}
  }
  const seqRow=div('morph-seq',
    div('morph-seq-title','表情序列 A / B'),
    div('morph-seq-pick',span('','A'),selA,setA),
    div('morph-seq-pick',span('','B'),selB,setB),
    div('morph-seq-modes',
      button('A-->B',()=>playSeq('ab'),'','chip'),
      button('A-B(keep)',()=>playSeq('keep'),'','chip'),
      button('A-B-A-B',()=>playSeq('loop'),'','chip'),
      button('停止',()=>stopSeq('stopped'),'','chip')),
    div('morph-seq-opts',keepLabel,keep,span('','keep后回A'),keepReturn,
      span('','循环次数(0=无限)'),loops),
    seqStatus)

  // 组合权重层(UE5 animation weight 式):按层序合成后 clamp 0-1
  const composeLayers=spec=>{const r={}
    for(const L of spec){if(L.enabled===false)continue;const w=L.weight??1
      for(const[k,v]of Object.entries(L.weights||{})){
        const cur=r[k]||0
        if(L.mode==='additive')r[k]=cur+v*w
        else if(L.mode==='replace')r[k]=cur+(v-cur)*w
        else if(L.mode==='override')r[k]=v*w
        else if(L.mode==='multiply')r[k]=cur*((1-w)+w*v)
        else if(L.mode==='max')r[k]=Math.max(cur,v*w)
        r[k]=Math.max(0,Math.min(1,r[k]))}}
    for(const k of Object.keys(r))if(r[k]<=0.0005)delete r[k]
    return r}
  window.__morphCompose=composeLayers
  let layers=[{id:'',weight:0.8,mode:'additive',enabled:true}]
  const blendList=div('morph-blend-list'),blendOut=info('合成通道:无')
  const applyBlend=()=>{
    const spec=layers.map(L=>({...L,weights:byId(L.id)?.weights||{}}))
    const composed=composeLayers(spec)
    window.__morphBlend={layers:layers.map(L=>({...L})),composed}
    blendOut.textContent='合成通道 '+Object.keys(composed).length+' 个: '+
      Object.entries(composed).sort((a,b)=>b[1]-a[1]).slice(0,12).map(([k,v])=>k+' '+v.toFixed(2)).join(', ')
    stopSeq('blend');tweenTo(composed)}
  const renderBlend=()=>{
    blendList.replaceChildren(...layers.map((L,i)=>{
      const sel=h('select');attr(sel,{'aria-label':'层表情','data-blend-layer':i})
      if(cache){sel.replaceChildren(...cache.map(e=>{const o=h('option','',e.name_zh);o.value=e.id;return o}))
        if(!L.id)L.id=cache[0].id;sel.value=L.id}
      sel.onchange=()=>{L.id=sel.value;applyBlend()}
      const wt=h('input');attr(wt,{type:'range',min:0,max:1,step:0.05,value:L.weight,'aria-label':'层权重'})
      const wtLabel=span('',L.weight.toFixed(2))
      wt.oninput=()=>{L.weight=+wt.value;wtLabel.textContent=L.weight.toFixed(2);applyBlend()}
      const mode=h('select');attr(mode,{'aria-label':'混合模式'})
      mode.replaceChildren(...[['additive','Additive叠加'],['replace','Replace替换'],['override','Override覆盖'],['multiply','Multiply相乘'],['max','Max取大']]
        .map(([v,t])=>{const o=h('option','',t);o.value=v;return o}))
      mode.value=L.mode;mode.onchange=()=>{L.mode=mode.value;applyBlend()}
      const en=h('input');attr(en,{type:'checkbox','aria-label':'启用层'});en.checked=L.enabled
      en.onchange=()=>{L.enabled=en.checked;applyBlend()}
      const up=button('↑',()=>{if(i>0){[layers[i-1],layers[i]]=[layers[i],layers[i-1]];renderBlend();applyBlend()}},'','chip')
      const down=button('↓',()=>{if(i<layers.length-1){[layers[i+1],layers[i]]=[layers[i],layers[i+1]];renderBlend();applyBlend()}},'','chip')
      const del=button('删',()=>{layers.splice(i,1);renderBlend();applyBlend()},'','chip')
      return div('morph-blend-row',span('','层'+(i+1)),sel,wt,wtLabel,mode,en,up,down,del)}))
    window.__morphBlend={layers:layers.map(L=>({...L})),composed:composeLayers(layers.map(L=>({...L,weights:byId(L.id)?.weights||{}})))}}
  const blendRow=div('morph-seq',div('morph-seq-title','表情组合权重（层叠加）'),
    blendList,
    div('morph-seq-modes',
      button('加一层',()=>{layers.push({id:cache?.[0]?.id||'',weight:0.5,mode:'additive',enabled:true});renderBlend()},'','chip'),
      button('应用组合',()=>applyBlend(),'','chip')),
    blendOut)
  const headOut=info('头部微调:245项注册表,skin/eye接shader uniform,hair groom scalp shader施加 rev6')
  // 眼部一次一参接线:values/anatomy/look 三路,DIFF见 head/eye-wiring.md
  const eyeSliders=[['眼球径mm',22,26,24,v=>{s=>0}],]
  const mkEye=(label,min,max,def,applyFn,calib)=>{
    const inp=h('input');attr(inp,{type:'range',min,max,step:0.1,value:def,'aria-label':label})
    const fmt=v=>label+' '+v+(calib?' 预计Δ'+((v-def)*calib).toFixed(2)+'mm(×'+calib+')':'')
    const lab=span('',fmt(def))
    inp.oninput=()=>{const v=+inp.value;lab.textContent=fmt(v);ctx.edit(s=>applyFn(s,v),'drag',{panel:false});window.__headEye={label,value:v}}
    return div('morph-dur',lab,inp)}
  const clamp100=v=>Math.max(-100,Math.min(100,v))
  const eyeRow=div('morph-seq',div('morph-seq-title','眼部微调(接几何)'),
    mkEye('眼球径mm',22,26,24,(s,v)=>{s.head.values.eyeSize=clamp100((v/26.18-1)/0.00135)}),
    mkEye('瞳距mm',58,70,64,(s,v)=>{const g=clamp100((v-64)/0.033);s.head.anatomy.left.globeOut=g;s.head.anatomy.right.globeOut=g},0.97),
    mkEye('突出mm',-3,0.5,0,(s,v)=>{const g=clamp100(v/0.018);s.head.anatomy.left.globeDepth=g;s.head.anatomy.right.globeDepth=g},0.517),
    mkEye('眼宽mm',24,34,29,(s,v)=>{s.head.values.eyeWidth=clamp100((v-29)*10)},0.80),
    mkEye('眼高mm',8,16,11,(s,v)=>{s.head.values.eyeHeight=clamp100((v-11)*15)},0.233),
    mkEye('虹膜径mm',10,13,11.5,(s,v)=>{s.look.eyeIris=Math.max(0,Math.min(100,(v-9.35)/0.0546))}),
    mkEye('瞳孔径mm',2,8,4,(s,v)=>{s.look.eyePupil=Math.max(0,Math.min(100,(v-2)/6*100))}),
    mkEye('泪膜wetness%',0,100,70,(s,v)=>{s.look.eyeWetness=v}),
    mkEye('kappa角deg',0,8,5,(s,v)=>{s.head.kappaAngle=v;window.__headEye={label:'kappa',value:v,note:'参数化,gaze偏移待施加'}}),
    mkEye('外眦上提Δmm',-4.1,4.1,0,(s,v)=>{const g=clamp100(v/4.1*100);s.head.anatomy.left.outerCanthus=g;s.head.anatomy.right.outerCanthus=g},0.39),
    mkEye('内眦上提Δmm',-4.1,4.1,0,(s,v)=>{const g=clamp100(v/4.1*100);s.head.anatomy.left.innerCanthus=g;s.head.anatomy.right.innerCanthus=g},0.61),
    mkEye('眼褶上提Δmm',-2.66,2.66,0,(s,v)=>{const g=clamp100(v/2.66*100);s.head.anatomy.left.lidFoldHeight=g;s.head.anatomy.right.lidFoldHeight=g},0.113),
    mkEye('眉毛旋%',0,100,0,(s,v)=>{s.look.browHairSwirl=v;s.head.browDetail={...s.head.browDetail,hairSwirl:v}}),
    mkEye('头发密度%',0,100,50,(s,v)=>{s.look.hairDensity=v;s.head.hairDetail={...s.head.hairDetail,density:v}}),
    mkEye('发丝粗细%',0,100,50,(s,v)=>{s.look.hairThickness=v;s.head.hairDetail={...s.head.hairDetail,thickness:v}}),
    mkEye('分缝偏移mm',-20,20,0,(s,v)=>{s.look.hairPartOffset=v;s.head.hairDetail={...s.head.hairDetail,partOffsetMm:v}}),
    mkEye('胎毛密度%',0,100,0,(s,v)=>{s.look.hairBabyDensity=v;s.head.hairDetail={...s.head.hairDetail,babyHairDensity:v}}),
    // H rev5 hair groom 参数化(施加待 groom 对拍明示)
    mkEye('分缝宽mm',0,20,2,(s,v)=>{s.look.hairPartWidth=v;s.head.hairDetail={...s.head.hairDetail,partWidthMm:v}}),
    mkEye('分缝角deg',-45,45,0,(s,v)=>{s.look.hairPartAngle=v;s.head.hairDetail={...s.head.hairDetail,partAngleDeg:v}}),
    mkEye('分缝锐度%',0,100,50,(s,v)=>{s.look.hairPartSharpness=v;s.head.hairDetail={...s.head.hairDetail,partSharpness:v}}),
    mkEye('发旋偏移Xmm',-40,40,0,(s,v)=>{s.look.hairWhorlX=v;s.head.hairDetail={...s.head.hairDetail,whorlOffsetXMm:v}}),
    mkEye('发旋偏移Ymm',-40,40,0,(s,v)=>{s.look.hairWhorlY=v;s.head.hairDetail={...s.head.hairDetail,whorlOffsetYMm:v}}),
    mkEye('发旋方向deg',-180,180,0,(s,v)=>{s.look.hairWhorlDir=v;s.head.hairDetail={...s.head.hairDetail,whorlDirection:v}}),
    mkEye('发旋紧度%',0,100,50,(s,v)=>{s.look.hairWhorlTightness=v;s.head.hairDetail={...s.head.hairDetail,whorlTightness:v}}),
    mkEye('胎毛长mm',0,30,5,(s,v)=>{s.look.hairBabyLength=v;s.head.hairDetail={...s.head.hairDetail,babyHairLengthMm:v}}),
    mkEye('胎毛带宽mm',0,20,3,(s,v)=>{s.look.hairBabyBand=v;s.head.hairDetail={...s.head.hairDetail,babyHairBandMm:v}}),
    mkEye('groom造型%',0,100,50,(s,v)=>{s.look.hairGroom=v;s.head.hairDetail={...s.head.hairDetail,groomGeometry:v}}))
  // 眉鼻口一次一参:catalog位移标定 browHeight峰4.2 browArch峰5 noseWidth±6/侧 noseLength-4.1 noseDepth尖5 mouthWidth±7.4/侧 upper/lowerLip峰3.6 (mm/100档)
  const browRow=div('morph-seq',div('morph-seq-title','眉鼻微调(接几何)'),
    mkEye('眉高Δmm',-4.2,4.2,0,(s,v)=>{s.head.values.browHeight=clamp100(v/4.2*100)}),
    mkEye('眉峰Δmm',-5,5,0,(s,v)=>{s.head.values.browArch=clamp100(v/5*100)}),
    mkEye('眉突Δmm',-4.8,4.8,0,(s,v)=>{s.head.values.browDepth=clamp100(v/4.8*100)}),
    mkEye('鼻翼宽Δmm',-12,12,0,(s,v)=>{s.head.values.noseWidth=clamp100(v/12*100)}),
    mkEye('鼻长Δmm',-4.1,4.1,0,(s,v)=>{s.head.values.noseLength=clamp100(-v/4.1*100)}),
    mkEye('鼻突Δmm',-5,5,0,(s,v)=>{s.head.values.noseDepth=clamp100(v/5*100)}),
    mkEye('鼻尖角Δdeg',-6,6,0,(s,v)=>{s.head.values.tipAngle=clamp100(v/6*100)}),
    mkEye('眉角外抬Δmm',-2.4,2.4,0,(s,v)=>{s.head.values.browArch=clamp100(-v/2.4*100)}),
    mkEye('内眦赘皮%',0,100,20,(s,v)=>{const g=clamp100((v-20)*2);s.head.anatomy.left.innerCanthus=g;s.head.anatomy.right.innerCanthus=g}))
  const mouthRow=div('morph-seq',div('morph-seq-title','口唇微调(接几何)'),
    mkEye('口宽Δmm',-14.8,14.8,0,(s,v)=>{s.head.values.mouthWidth=clamp100(v/14.8*100)}),
    mkEye('上唇Δmm',-3.6,3.6,0,(s,v)=>{s.head.values.upperLip=clamp100(v/3.6*100)}),
    mkEye('下唇Δmm',-3.6,3.6,0,(s,v)=>{s.head.values.lowerLip=clamp100(v/3.6*100)}),
    mkEye('口高Δmm',-4.2,4.2,0,(s,v)=>{s.head.values.mouthHeight=clamp100(v/4.2*100)}),
    mkEye('口突Δmm',-4.4,4.4,0,(s,v)=>{s.head.values.mouthDepth=clamp100(v/4.4*100)}))
  const teethRow=div('morph-seq',div('morph-seq-title','牙舌微调(接几何)+皮肤眼细节(参数化)'),
    mkEye('牙长',-1,1,0,(s,v)=>{s.head.teeth.length=v}),
    mkEye('牙间隙',-1,1,0,(s,v)=>{s.head.teeth.spacing=v}),
    mkEye('牙弓窄',0,1,0,(s,v)=>{s.head.teeth.narrow=v}),
    mkEye('覆合',-1,1,0,(s,v)=>{s.head.teeth.overbite=v}),
    mkEye('舌伸出',0,1,0,(s,v)=>{s.head.rawExpression={...s.head.rawExpression,tongueOut:v}}),
    // H rev5:接 shader uniform 真消费者 skinMarks/skinFreckles/eyeVeins/eyeFibres/eyeRing
    mkEye('痣密度%',0,100,0,(s,v)=>{s.look.skinMoleDensity=v;s.head.skinDetail={...s.head.skinDetail,moleDensity:v}}),
    mkEye('雀斑%',0,100,8,(s,v)=>{s.look.skinFreckles=v;s.look.skinClusters=v;s.look.skinFreckleBoost=v;s.head.skinDetail={...s.head.skinDetail,freckle:v}}),
    mkEye('疤痕%',0,100,0,(s,v)=>{s.look.skinScar=v;s.head.skinDetail={...s.head.skinDetail,scar:v}}),
    mkEye('巩膜血丝%',0,100,40,(s,v)=>{s.look.eyeVeins=v;s.look.eyeVesselReach=Math.min(100,v+25)}),
    mkEye('虹膜纹理%',0,100,50,(s,v)=>{s.look.eyeFibres=v;s.look.eyeFractal=v;s.look.eyeCrypts=v}),
    mkEye('角膜缘环%',0,100,55,(s,v)=>{s.look.eyeRing=v}))
  const subRow=div('morph-seq',div('morph-seq-title','skin/eye子项独立(rev6)'),
    mkEye('痣直径x',0.2,3,1,(s,v)=>{s.look.skinMoleDiameter=v}),
    mkEye('痣隆起%',0,100,0,(s,v)=>{s.look.skinMoleElevation=v}),
    mkEye('痣暗度x',0,3,1,(s,v)=>{s.look.skinMoleDarkness=v}),
    mkEye('雀斑直径x',0.2,3,1,(s,v)=>{s.look.skinFreckleDiameter=v}),
    mkEye('疤长x',0.2,3,1,(s,v)=>{s.look.skinScarLength=v}),
    mkEye('疤宽x',0.2,3,1,(s,v)=>{s.look.skinScarWidth=v}),
    mkEye('疤隆起%',0,100,0,(s,v)=>{s.look.skinScarElevation=v}),
    mkEye('疤对比x',0,3,1,(s,v)=>{s.look.skinScarContrast=v}),
    mkEye('血丝密度%',0,100,40,(s,v)=>{s.look.eyeVeins=v}),
    mkEye('血丝管径%',0,100,65,(s,v)=>{s.look.eyeVesselReach=v}),
    mkEye('虹膜纤维%',0,100,50,(s,v)=>{s.look.eyeFibres=v}),
    mkEye('虹膜分形%',0,100,50,(s,v)=>{s.look.eyeFractal=v}),
    mkEye('虹膜隐窝%',0,100,50,(s,v)=>{s.look.eyeCrypts=v}),
    mkEye('虹膜沟%',0,100,50,(s,v)=>{s.look.eyeFurrows=v}),
    mkEye('角膜缘环宽%',0,100,55,(s,v)=>{s.look.eyeRing=v}))
  const subRow2=div('morph-seq',div('morph-seq-title','skin/eye剩余子项(rev7)'),
    mkEye('痣数量%',0,100,0,(s,v)=>{s.look.skinMoleCount=v;s.look.skinMoleDensity=Math.max(s.look.skinMoleDensity||0,30)}),
    mkEye('雀斑对比x',0,3,1,(s,v)=>{s.look.skinFreckleContrast=v;s.look.skinFreckleBoost=60;s.look.skinFreckles=60}),
    mkEye('疤数量%',0,100,0,(s,v)=>{s.look.skinScarCount=v}),
    mkEye('疤成熟%',0,100,50,(s,v)=>{s.look.skinScarMaturity=v;s.look.skinScar=Math.max(s.look.skinScar||0,60)}),
    mkEye('巩膜红度%',0,100,0,(s,v)=>{s.look.eyeRedness=v}),
    mkEye('血丝弯曲%',0,100,0,(s,v)=>{s.look.eyeTortuosity=v}),
    mkEye('虹膜对比%',0,100,50,(s,v)=>{s.look.eyeIrisContrast=v}),
    mkEye('虹膜异色%',0,100,0,(s,v)=>{s.look.eyeHeterochromia=v}),
    mkEye('缘环暗度%',0,100,50,(s,v)=>{s.look.eyeRingDarkness=v}),
    mkEye('缘环锐度%',0,100,50,(s,v)=>{s.look.eyeRingSharpness=v}))

  // rev22 身体控制接几何:proportions一批滑杆写 detail.proportions,
  // 真消费者 epic/index shapeProportions->proportionField warp 整皮顶点
  const bodyIds=['neck','shoulder','chest','waist','hip','upper','lower','arm','hand','thigh','calf','foot','ribDepth','waistDepth','seatDepth','legDepth']
  const bodyRow=div('morph-seq',div('morph-seq-title','身体比例微调(接几何 rev22)'),
    ...bodyIds.map(id=>{const f=proportions.find(p=>p.id===id)
      const def=ctx.s.detail?.proportions?.[id]??0
      const inp=h('input');attr(inp,{type:'range',min:f.min,max:f.max,step:1,value:def,'aria-label':'身体 '+f.label})
      const lab=span('',f.label+' '+def+f.unit)
      inp.oninput=()=>{const v=+inp.value;lab.textContent=f.label+' '+v+f.unit
        ctx.edit(s=>{editProportions(s.detail)[id]=v},'drag',{panel:false})
        window.__bodyProps={...(window.__bodyProps||{}),[id]:v}}
      return div('morph-dur',lab,inp)}))
  // rev27 contour第一批:Back&shoulders+Joint placement+Torso共65项,
  // 写 detail.localContours(与原生Local contours同一字段),真消费者
  // epic/index shapeContour->contourField/backSurface/fairTorso warp整皮
  const contourBatch=contourControls.filter(f=>f.group==='Back & shoulders'||f.group==='Joint placement'||f.group.startsWith('Torso · '))
  const contourRow=div('morph-seq',div('morph-seq-title','轮廓微调 contour第一批65项(接几何 rev27)'),
    ...contourBatch.map(f=>{const def=ctx.s.detail?.localContours?.[f.id]??0
      const inp=h('input');attr(inp,{type:'range',min:f.min,max:f.max,step:f.step,value:def,'aria-label':'轮廓 '+f.group+' '+f.label})
      const lab=span('',f.group+' '+f.label+' '+def+f.unit)
      inp.oninput=()=>{const v=+inp.value;lab.textContent=f.group+' '+f.label+' '+v+f.unit
        ctx.edit(s=>{(s.detail.localContours??={})[f.id]=v},'drag',{panel:false})
        window.__contour={...(window.__contour||{}),[f.id]:v}}
      return div('morph-dur',lab,inp)}))
  // rev28 contour第二批:Leg16站x4轴64+Arm11站x3轴33=97,同字段同消费者
  const contourBatch2=contourControls.filter(f=>f.group.startsWith('Leg · ')||f.group.startsWith('Arm · '))
  const contourRow2=div('morph-seq',div('morph-seq-title','轮廓微调 contour第二批97项 Leg+Arm(接几何 rev28)'),
    ...contourBatch2.map(f=>{const def=ctx.s.detail?.localContours?.[f.id]??0
      const inp=h('input');attr(inp,{type:'range',min:f.min,max:f.max,step:f.step,value:def,'aria-label':'轮廓 '+f.group+' '+f.label})
      const lab=span('',f.group+' '+f.label+' '+def+f.unit)
      inp.oninput=()=>{const v=+inp.value;lab.textContent=f.group+' '+f.label+' '+v+f.unit
        ctx.edit(s=>{(s.detail.localContours??={})[f.id]=v},'drag',{panel:false})
        window.__contour={...(window.__contour||{}),[f.id]:v}}
      return div('morph-dur',lab,inp)}))
  // rev29 proportions余24(primary余16+foot8):同 detail.proportions 字段,
  // 真消费者 shapeProportions->proportionField/footProfile warp整皮
  const propRest=proportions.filter(f=>!bodyIds.includes(f.id))
  const propRow=div('morph-seq',div('morph-seq-title','身体比例余24项 head/foot/Z向(接几何 rev29)'),
    ...propRest.map(f=>{const def=ctx.s.detail?.proportions?.[f.id]??0
      const inp=h('input');attr(inp,{type:'range',min:f.min,max:f.max,step:f.step,value:def,'aria-label':'身体 '+f.label})
      const lab=span('',f.label+' '+def+f.unit)
      inp.oninput=()=>{const v=+inp.value;lab.textContent=f.label+' '+v+f.unit
        ctx.edit(s=>{editProportions(s.detail)[f.id]=v},'drag',{panel:false})
        window.__bodyProps={...(window.__bodyProps||{}),[f.id]:v}}
      return div('morph-dur',lab,inp)}))
  // rev29 local_sculpt14:写 detail[id](与原生customBody同一字段),
  // 真消费者 epic createSculptor refine 整皮
  const sculptRow=div('morph-seq',div('morph-seq-title','局部雕刻 local_sculpt14项(接几何 rev29)'),
    ...localControls.map(([id,label,min=-100,max=100])=>{const def=ctx.s.detail?.[id]??0
      const inp=h('input');attr(inp,{type:'range',min,max,step:1,value:def,'aria-label':'雕刻 '+label})
      const lab=span('',label+' '+def+'%')
      inp.oninput=()=>{const v=+inp.value;lab.textContent=label+' '+v+'%'
        ctx.edit(s=>{s.detail[id]=v},'drag',{panel:false})
        window.__sculpt={...(window.__sculpt||{}),[id]:v}}
      return div('morph-dur',lab,inp)}))
  const headRow=div('morph-seq',div('morph-seq-title','头部器官微调 H0-H8+细节'),headOut,eyeRow,browRow,mouthRow,teethRow,subRow,subRow2,
    button('加载头部注册表',async()=>{const m=await import('./head-registry.json');const list=m.default||m;headOut.textContent='头部注册表 '+list.length+' 项: '+[...new Set(list.map(e=>e.organ))].join('/')+' 零占位 '+list.filter(e=>e.zero_placeholder).length},'','chip'))

  // rev34 服装/发型库/场景灯光三面快速接线(全走原生消费者):
  // 灯光 moods 经 setLightRigPreset(同 Scene 面板);服装 wardrobe 槽位写
  // look.outer/bottom/head+clothing/shade(同 parts set);发型 cuts 经
  // hair-studio applyStyle+settings(同 Hair 库 Apply cut)。服装/发型模块
  // 动态导入避免面板首载加重与导入环,按钮填充后发布 __rev34 计数。
  const rev34={light:Object.keys(moods).length,cloth:0,hair:0}
  const lightRow=div('morph-seq',div('morph-seq-title','场景灯光 moods(rev34)'),
    ...Object.entries(moods).map(([id,m])=>{const b=button(m.name,()=>{
      setLightRigPreset(ctx,id);window.__rev34={...rev34,lightPick:id}},'','chip')
      b.dataset.light=id;return b}))
  const clothRow=div('morph-seq',div('morph-seq-title','服装槽位 wardrobe(rev34)'))
  const hairRow=div('morph-seq',div('morph-seq-title','发型库 cuts(rev34)'))
  import('../wardrobe/index.js').then(({wardrobeItems})=>{
    for(const [slot,items] of Object.entries(wardrobeItems))
      for(const it of items){rev34.cloth++
        const b=button(slot+':'+it.name,()=>{ctx.edit(s=>{s.look[slot]=it.id;
          s.look.shade='studio';s.look.clothing=true},'commit',{panel:true})
          window.__rev34={...rev34,clothPick:slot+':'+it.id}},'','chip')
        b.dataset.cloth=slot+':'+it.id;clothRow.append(b)}
    window.__rev34={...rev34}}).catch(e=>clothRow.append(info('服装库加载失败:'+e.message)))
  Promise.all([import('../hair-studio/library.js'),import('../hair-studio/curves.js')])
    .then(([{applyStyle},{cuts,settings}])=>{
      for(const [id,name] of Object.entries(cuts)){rev34.hair++
        const b=button(name,()=>{applyStyle(ctx,{name,groom:settings(id),
          color:ctx.s.look.hairColor});window.__rev34={...rev34,hairPick:id}},'','chip')
        b.dataset.hair=id;hairRow.append(b)}
      window.__rev34={...rev34}}).catch(e=>hairRow.append(info('发型库加载失败:'+e.message)))
  window.__rev34={...rev34}
  // rev35 三面未接清:nightLooks6 经原生 featuredLooks(确认流+替换全部层
  // +recent 记录,同服装 Library);nightPresets27 经 addGarmentPreset
  // (同 Library 卡片,wearer 同 panel);背景/点光/灯光滑杆写 look 同字段
  // (同 Scene/close-light 面板 component),背景模式经 setBackground。
  const rev35={looks:0,presets:0,sliders:0,bg:0}
  const looksRow=div('morph-seq',div('morph-seq-title','整套穿搭 nightLooks6(rev35,替换全部层)'))
  const presetsRow=div('morph-seq',div('morph-seq-title','夜场单品 nightPresets27(rev35)'))
  const bgRow=div('morph-seq',div('morph-seq-title','背景/点光/灯光滑杆(rev35)'))
  import('../clothing/library.js').then(({featuredLooks})=>{
    const el=featuredLooks(ctx)
    el.querySelectorAll('.outfit-card').forEach((c,i)=>{c.dataset.nightlook=String(i);rev35.looks++
      c.addEventListener('click',()=>{window.__rev35={...rev35,lookPick:i}})})
    looksRow.append(el);window.__rev35={...rev35}
  }).catch(e=>looksRow.append(info('nightLooks 加载失败:'+e.message)))
  Promise.all([import('../content/night.js'),import('../clothing/atelier.js')])
    .then(([{nightPresets},{addGarmentPreset}])=>{
      for(const p of nightPresets){rev35.presets++
        const b=button(p.slot+':'+p.name,()=>{ctx.edit(s=>{
          addGarmentPreset(s,p.id,{body:ctx.runtime.root,frame:ctx.model})
          ctx.clothing?.showOutfit?.()},'commit',{panel:true})
          window.__rev35={...rev35,presetPick:p.id}},'','chip')
        b.dataset.nightpreset=p.id;presetsRow.append(b)}
      window.__rev35={...rev35}
    }).catch(e=>presetsRow.append(info('nightPresets 加载失败:'+e.message)))
  const lookSlider=(id,label,min,max,def,unit,step=1)=>{rev35.sliders++
    const cur=ctx.s.look?.[id]??def
    const inp=h('input');attr(inp,{type:'range',min,max,step,value:cur,'aria-label':'灯光 '+label})
    inp.dataset.slider=id
    const lab=span('',label+' '+cur+unit)
    inp.oninput=()=>{const v=+inp.value;lab.textContent=label+' '+v+unit
      ctx.edit(s=>{s.look[id]=v},'drag',{panel:false})
      window.__rev35={...rev35,sliderPick:id+':'+v}}
    return div('morph-dur',lab,inp)}
  // Scene 面板 9 滑杆(同 id/范围/默认)
  bgRow.append(...[
    ['lightAngle','Light rotation',-180,180,0,'°'],
    ['keyElevation','Key elevation',-30,80,moods[ctx.s.look.light]?.elevation??defaultKeyElevation,'°'],
    ['exposure','Exposure',-2,2,0,'EV',.05],['keyPower','Key light',0,200,100,'%'],
    ['keyShadow','Key shadow',0,100,76,'%'],['keyWarmth','Key warmth',-100,100,0,'%'],
    ['fillPower','Fill light',0,200,100,'%'],['edgePower','Rim light',0,200,100,'%'],
    ['ambientPower','Ambient light',0,200,100,'%']
  ].map(a=>lookSlider(...a)))
  // 点光 2 盏 x4 滑杆+颜色(localLights 同字段,消费者 rig-light updatePoint)
  for(const pl of localLights){
    bgRow.append(div('morph-seq-title',pl.label))
    bgRow.append(...pl.controls.map(c=>lookSlider(c.id,pl.label+' '+c.label,c.min,c.max,c.default,c.unit,c.step)))
    rev35.sliders++
    const col=h('input');attr(col,{type:'color',value:ctx.s.look?.[pl.color]??'#ffffff','aria-label':pl.label+' color'})
    col.dataset.slider=pl.color
    col.oninput=()=>{ctx.edit(s=>{s.look[pl.color]=col.value},'drag',{panel:false})
      window.__rev35={...rev35,sliderPick:pl.color+':'+col.value}}
    bgRow.append(div('morph-dur',span('',pl.label+' color'),col))
  }
  // close-light 滑杆(同 close-light-panel id/范围;spot 开关/aim/flag/tint 仍原生面板)
  bgRow.append(...[
    ['keyDistance','Key distance',25,300,60,'cm',.5],['keyCone','Key beam angle',8,144,48,'°',.5],
    ['keyFeather','Key soft edge',0,100,12,'%'],['fillDistance','Fill distance',25,300,60,'cm',.5],
    ['fillCone','Fill beam angle',8,144,48,'°',.5],['fillFeather','Fill soft edge',0,100,12,'%'],
    ['fillAngle','Fill rotation',-180,180,45,'°',.5],['fillElevation','Fill elevation',-30,80,25,'°',.5],
    ['rimAngle','Rim rotation',-180,180,0,'°',.5],
    ['rimElevation','Rim elevation',-80,80,defaultRimElevation,'°',.5],
    ['rimPower','Rim intensity',0,200,100,'%',.5],
    ['polishPower','Nail reflections',0,200,0,'%'],
    ['polishAngle','Reflection angle',-180,180,0,'°'],['polishElevation','Reflection height',-80,80,28,'°'],
    ['polishSize','Reflection size',45,180,100,'%']
  ].map(a=>lookSlider(...a)))
  // 背景模式 preset/solid 经原生 setBackground(先切 Background 模式);
  // 全景 numeric 仅已有 sceneBackground 时接(无资产不造部分状态)。
  for(const [mode,label] of [['preset','背景 Studio preset'],['solid','背景 Solid color']]){
    rev35.bg++
    const b=button(label,async()=>{try{
      setLightRigPreset(ctx,'none')
      const {setBackground}=await import('./background-library.js')
      await setBackground(ctx,mode==='solid'?{mode,color:'#181818'}:{mode})
      window.__rev35={...rev35,bgPick:mode}
    }catch(e){bgRow.append(info('背景切换失败:'+e.message))}},'','chip')
    b.dataset.bg=mode;bgRow.append(b)}
  if(ctx.s.look?.sceneBackground){
    const bgSlider=(id,label,min,max,def,unit,step=1)=>{rev35.sliders++
      const cur=ctx.s.look.sceneBackground[id]??def
      const inp=h('input');attr(inp,{type:'range',min,max,step,value:cur,'aria-label':'背景 '+label})
      inp.dataset.slider='bg:'+id
      const lab=span('',label+' '+cur+unit)
      inp.oninput=()=>{const v=+inp.value;lab.textContent=label+' '+v+unit
        ctx.edit(s=>{s.look.sceneBackground[id]=v},'drag',{panel:false})
        window.__rev35={...rev35,sliderPick:'bg:'+id+':'+v}}
      return div('morph-dur',lab,inp)}
    bgRow.append(bgSlider('rotation','Background rotation',-180,180,0,'°',.1),
      bgSlider('brightness','Background brightness',0,200,100,'%'),
      bgSlider('lightingIntensity','Environment light',0,300,100,'%'))
    if(ctx.s.look.sceneBackground.mode==='panorama')
      bgRow.append(bgSlider('pitch','Pitch adjustment',-90,90,0,'°',.1),
        bgSlider('roll','Roll adjustment',-90,90,0,'°',.1))
  }else bgRow.append(info('背景全景 numeric(旋转/亮度/环境光/pitch/roll)需先在 Scene 面板导入全景资产,本行不造部分状态。'))
  window.__rev35={...rev35}

  // rev36 清未接:spot/tint(同 close-light-panel 字段/消费者)、背景导入
  // (原生 backgroundPanel 整面嵌入:导入/库/projection/校准/FOV)、
  // 发型包+用户库/最近(同 hair library applyStyle 路径)。
  const rev36={spot:0,tint:0,bgPanel:0,hairPack:0,hairUser:0,hairRecent:0}
  const spotRow=div('morph-seq',div('morph-seq-title','聚光 spot/tint(rev36)'))
  const bgImportRow=div('morph-seq',div('morph-seq-title','背景导入/库/校准/FOV(rev36)'))
  const hairLibRow=div('morph-seq',div('morph-seq-title','发型包/用户库(rev36)'))
  const hex6=n=>'#'+n.toString(16).padStart(6,'0')
  const spotToggle=(id,label)=>{rev36.spot++
    const b=pressed(button(label,()=>{const on=ctx.s.look[id]!==true
      ctx.edit(s=>{if(on){s.look[id]=true
        if(id.endsWith('Spot'))s.look[id.replace('Spot','Target')]??=ctx.stage.orbit.target.toArray()}
        else delete s.look[id]},'commit',{panel:true})
      window.__rev36={...rev36,spotPick:id+':'+on}},'','chip'),ctx.s.look[id]===true)
    b.dataset.spot=id;return b}
  spotRow.append(spotToggle('keySpot','Key spotlight'),spotToggle('fillSpot','Fill spotlight'),
    spotToggle('keyFlag','Key flag'),spotToggle('rimIndependent','Independent rim'),
    spotToggle('polishStrip','Strip lights'))
  for(const role of ['key','fill']){rev36.spot++
    const b=button('Aim '+role+' at view center',()=>{
      ctx.edit(s=>s.look[role+'Target']=ctx.stage.orbit.target.toArray())
      window.__rev36={...rev36,spotPick:'aim:'+role}},'','chip')
    b.dataset.spot='aim:'+role;spotRow.append(b)}
  const spotSlider=(id,label,min,max,def,unit,step=1)=>{rev36.spot++
    const cur=ctx.s.look?.[id]??def
    const inp=h('input');attr(inp,{type:'range',min,max,step,value:cur,'aria-label':label})
    inp.dataset.spot=id
    const lab=span('',label+' '+cur+unit)
    inp.oninput=()=>{const v=+inp.value;lab.textContent=label+' '+v+unit
      ctx.edit(s=>{s.look[id]=v},'drag',{panel:false})
      window.__rev36={...rev36,spotPick:id+':'+v}}
    return div('morph-dur',lab,inp)}
  spotRow.append(spotSlider('keyDiameter','Key diameter',0,80,0,'mm'),
    spotSlider('keyFlagAngle','Flag rotation',-180,180,0,'°',.5),
    spotSlider('keyFlagDepth','Flag depth',0,100,25,'%',.1),
    spotSlider('keyFlagLength','Flag length',1,100,100,'%',.1),
    spotSlider('keyFlagShift','Flag shift',-50,50,0,'%',.1),
    spotSlider('keyFlagFeather','Flag feather',1,50,10,'%',.1))
  const tintPick=(id,label,def)=>{rev36.tint++
    const col=h('input');attr(col,{type:'color',value:ctx.s.look?.[id]??def,'aria-label':label})
    col.dataset.tint=id
    col.oninput=()=>{ctx.edit(s=>{s.look[id]=col.value},'drag',{panel:false})
      window.__rev36={...rev36,tintPick:id+':'+col.value}}
    return div('morph-dur',span('',label),col)}
  const mood0=moods[ctx.s.look.light]??moods.nocturne
  spotRow.append(tintPick('keyColor','Key color',hex6(mood0.key[0])),
    tintPick('fillColor','Fill color',hex6(mood0.fill[0])),
    tintPick('rimColor','Rim color',hex6(mood0.edge[0])),
    tintPick('ambientColor','Ambient color',hex6(mood0.hemi[0])),
    tintPick('keyFlagColor','Flag filter','#000000'))
  rev36.tint++
  const tintReset=button('Use scene colors',()=>{ctx.edit(s=>{
    delete s.look.keyColor;delete s.look.fillColor
    delete s.look.rimColor;delete s.look.ambientColor},'commit',{panel:true})
    window.__rev36={...rev36,tintPick:'reset'}},'','chip')
  tintReset.dataset.tint='reset';spotRow.append(tintReset)
  // 背景:原生 backgroundPanel 整面(导入/库选择/backdrop/projection/
  // grounded 校准/rotation-pitch-roll/save-reset/brightness/环境光/
  // 分辨率/FOV/placement/reflection cache)。须 Background 模式:
  // 未切时先切(面板重建),再点载入。
  const bgLoad=button('载入背景导入面板',async()=>{
    const {sceneLightingMode}=await import('./scene-light.js')
    if(sceneLightingMode(ctx.s.look)!=='Background'){
      setLightRigPreset(ctx,'none')
      window.__rev36={...rev36,bgPick:'switch-background'};return}
    const {backgroundPanel}=await import('./background-panel.js')
    bgImportRow.querySelector('.scene-background-panel')?.remove()
    bgImportRow.append(backgroundPanel(ctx));rev36.bgPanel=1
    window.__rev36={...rev36,bgPick:'loaded'}},'','chip')
  bgLoad.dataset.bgimport='load';bgImportRow.append(bgLoad,
    info('导入 jpg/png/hdr/exr+校准 json、库选择、projection、校准、FOV 均在原生面板内;先切 Background 再载入。'))
  // 发型包 1 + 用户库 + 最近:同 hair library 卡片 applyStyle 路径;
  // 包未装时跳 Packages(不造假应用)。
  const hairRefresh=async()=>{
    hairLibRow.querySelectorAll('[data-hairlib]').forEach(e=>e.remove())
    rev36.hairPack=0;rev36.hairUser=0;rev36.hairRecent=0
    try{
      const [{hairPackages,installed},{applyStyle,readPackageHair},storage]=await Promise.all([
        import('../content/character-library.js'),import('../hair-studio/library.js'),
        import('./storage.js')])
      for(const item of hairPackages){rev36.hairPack++
        const ok=await installed(item).catch(()=>false)
        const b=button(item.title+(ok?'':' · Packages'),()=>{
          if(ok)applyStyle(ctx,{name:item.title,id:'library:'+item.id,
            load:()=>readPackageHair(item)})
          else ctx.preferences('packages')
          window.__rev36={...rev36,hairPick:'pack:'+item.id+':'+ok}},'','chip')
        b.dataset.hairlib='pack:'+item.id;hairLibRow.append(b)}
      for(const row of await storage.listHairstyles()){rev36.hairUser++
        const b=button('用户:'+row.name,()=>{applyStyle(ctx,row)
          window.__rev36={...rev36,hairPick:'user:'+row.id}},'','chip')
        b.dataset.hairlib='user:'+row.id;hairLibRow.append(b)}
      for(const row of await storage.listRecentHairstyles(ctx.s.hairHistoryId)){
        rev36.hairRecent++
        const b=button('最近:'+row.name,()=>{applyStyle(ctx,row)
          window.__rev36={...rev36,hairPick:'recent:'+row.recentId}},'','chip')
        b.dataset.hairlib='recent:'+row.recentId;hairLibRow.append(b)}
    }catch(e){hairLibRow.append(info('发型库加载失败:'+e.message))}
    window.__rev36={...rev36}}
  const hairBtn=button('刷新发型包/用户库',hairRefresh,'','chip')
  hairBtn.dataset.hairrefresh='1';hairLibRow.append(hairBtn);hairRefresh()
  window.__rev36={...rev36}
  const search=h('input')
  attr(search,{placeholder:'搜索表情（中文/英文/id）',type:'search','aria-label':'搜索表情'})
  search.value=ui.query;search.oninput=()=>{ui.query=search.value;render()}
  const catRow=div('morph-cats')
  function render(){
    const t0=performance.now()
    catRow.replaceChildren(...cats.map(([id,label])=>{
      const n=!cache?null:id==='all'?cache.length:id==='fav'?cache.filter(e=>favs.has(e.id)).length:cache.filter(e=>e.category===id).length
      const b=pressed(button(label+(n!=null?' '+n:''),()=>{ui.cat=id;render()},'','chip'),ui.cat===id)
      b.dataset.cat=id;return b}))
    if(!cache)return
    const q=ui.query.trim().toLowerCase()
    const list=cache.filter(e=>(ui.cat==='all'||(ui.cat==='fav'?favs.has(e.id):e.category===ui.cat))&&
      (!q||(e.name_zh+' '+e.name_en+' '+e.id+' '+e.category).toLowerCase().includes(q)))
    const ms=performance.now()-t0
    window.__morphSearch={query:ui.query,cat:ui.cat,count:list.length,total:cache.length,favorites:favs.size,filterMs:+ms.toFixed(2)}
    status.textContent='共 '+cache.length+' 个表情，当前显示 '+list.length+' 个，收藏 '+favs.size+' 个。搜索/筛选 '+ms.toFixed(1)+'ms。点击平滑过渡施加，★收藏。'
    grid.replaceChildren(...list.map(e=>{
      const b=pressed(button(e.name_zh,()=>apply(e),'','chip morph-item',e.name_en+' · '+e.id),ui.selected===e.id)
      b.dataset.id=e.id
      const star=pressed(button(favs.has(e.id)?'★':'☆',ev=>{ev.stopPropagation()
        favs.has(e.id)?favs.delete(e.id):favs.add(e.id);saveFavs();render()},
        '','chip morph-star',(favs.has(e.id)?'取消收藏 ':'收藏 ')+e.name_zh),favs.has(e.id))
      star.dataset.fav=e.id;star.setAttribute('aria-label',(favs.has(e.id)?'取消收藏 ':'收藏 ')+e.name_zh)
      return div('morph-cell',b,star)}))
    if(!list.length)grid.append(info(ui.cat==='fav'&&!q?'还没有收藏，点表情旁的 ☆ 收藏。':'没有匹配的表情。'))
  }
  render();publish()
  load().then(()=>{fillSelects();renderBlend();render()}).catch(err=>{status.textContent='表情库加载失败：'+err.message})
  return div('param-body',div('pad stack',
    titleRow('Morph 表情'),status,
    div('search',icon('Search',15),search),
    catRow,div('morph-dur',durLabel,dur),neutral,seqRow,blendRow,bodyRow,propRow,sculptRow,contourRow,contourRow2,headRow,lightRow,clothRow,hairRow,looksRow,presetsRow,bgRow,spotRow,bgImportRow,hairLibRow,detail,grid))
}
