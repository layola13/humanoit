// Compress a GLB for distribution: quantize attributes/morph targets
// (KHR_mesh_quantization) and meshopt-encode every bufferView
// (EXT_meshopt_compression). Morph target names/weights/sparsity are
// preserved, so external viewers can still play expressions by name;
// they must provide a meshopt decoder (three: setMeshoptDecoder).
// Usage: node scripts/qa/glb-compress.mjs <in.glb> <out.glb> [--exp-bits=14]
// Prints a JSON report {before,after,ratio,maxErrorByRole,...}.
// Note: output of a GLB containing licensed template data inherits that
// license; this tool does not make it redistributable.
import {readFile,writeFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'
import {MeshoptEncoder} from 'meshoptimizer/meshopt_encoder.module.js'
import {parseGlb} from './glb-morphs.mjs'

const NC={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}
const CT_SIZE={5120:1,5121:1,5122:2,5123:2,5125:4,5126:4}

function readFloats(doc,bin,accessorIndex,part){
  // part: null (dense base) or 'indices'/'values' of a sparse accessor
  const a=doc.accessors[accessorIndex]
  let bvIndex,byteOffset=0,componentType=a.componentType,count=a.count,comps=NC[a.type]
  if(part==='indices'){bvIndex=a.sparse.indices.bufferView;byteOffset=a.sparse.indices.byteOffset||0;
    componentType=a.sparse.indices.componentType;count=a.sparse.count;comps=1}
  else if(part==='values'){bvIndex=a.sparse.values.bufferView;byteOffset=a.sparse.values.byteOffset||0;
    count=a.sparse.count}
  else{bvIndex=a.bufferView;byteOffset=a.byteOffset||0}
  const bv=doc.bufferViews[bvIndex]
  const base=(bv.byteOffset||0)+byteOffset
  const stride=bv.byteStride||CT_SIZE[componentType]*comps
  const out=new Float64Array(count*comps)
  const view=new DataView(bin.buffer,bin.byteOffset,bin.byteLength)
  for(let i=0;i<count;i++)for(let c=0;c<comps;c++){
    const at=base+i*stride+c*CT_SIZE[componentType]
    out[i*comps+c]=componentType===5126?view.getFloat32(at,true)
      :componentType===5125?view.getUint32(at,true)
      :componentType===5123?view.getUint16(at,true)
      :componentType===5122?view.getInt16(at,true)
      :componentType===5121?view.getUint8(at):view.getInt8(at)
  }
  return {values:out,count,comps,componentType,bvIndex}
}

// Quantize floats to normalized ints, padded to a 4-byte-multiple stride
// (meshopt attribute encoding requirement). Returns bytes + max abs error.
function quantize(values,comps,bits,signed){
  const max=signed?(1<<(bits-1))-1:(1<<bits)-1
  const elemBytes=(bits/8)*comps
  const stride=Math.ceil(elemBytes/4)*4
  const count=values.length/comps
  const bytes=new Uint8Array(count*stride)
  const view=new DataView(bytes.buffer)
  let maxError=0
  for(let i=0;i<values.length;i++){
    const v=Math.max(signed?-1:0,Math.min(1,values[i]))
    const q=Math.round(v*max)
    maxError=Math.max(maxError,Math.abs(q/max-values[i]))
    const at=Math.floor(i/comps)*stride+(i%comps)*(bits/8)
    if(bits===16){if(signed)view.setInt16(at,q,true);else view.setUint16(at,q,true)}
    else{if(signed)view.setInt8(at,q);else view.setUint8(at,q)}
  }
  return {bytes,stride,maxError}
}

export async function compressGlb(input,{expBits=14}={}){
  await MeshoptEncoder.ready
  const {doc,bin}=parseGlb(input)
  // role per accessor: attribute name, 'indices', 'target:POSITION', ...
  const role=new Map()
  for(const mesh of doc.meshes)for(const prim of mesh.primitives){
    for(const [name,ai] of Object.entries(prim.attributes))role.set(ai,name)
    if(prim.indices!==undefined)role.set(prim.indices,'indices')
    for(const target of prim.targets||[])
      for(const [name,ai] of Object.entries(target))role.set(ai,'target:'+name)
  }
  for(const skin of doc.skins||[])role.set(skin.inverseBindMatrices,'inverseBindMatrices')

  const chunks=[] // {bytes} in output BIN order
  const maxErrorByRole={}
  const note=(r,e)=>{maxErrorByRole[r]=Math.max(maxErrorByRole[r]||0,e)}
  let compressedViews=0,rawViews=0

  const emit=(bvIndex,data,count,stride,mode,filter)=>{
    const bv=doc.bufferViews[bvIndex]
    let encoded
    if(mode)encoded=MeshoptEncoder.encodeGltfBuffer(data,count,stride,mode)
    if(!encoded||encoded.length>=data.length&&!filter){
      // keep raw (still the possibly-quantized bytes)
      bv.byteOffset=chunks.reduce((s,c)=>s+c.length,0)
      bv.byteLength=data.length
      if(stride!==undefined)bv.byteStride=stride;else delete bv.byteStride
      delete bv.extensions
      chunks.push(data);rawViews++
      return
    }
    const offset=chunks.reduce((s,c)=>s+c.length,0)
    bv.byteOffset=0
    bv.byteLength=count*stride
    bv.byteStride=stride
    bv.extensions={EXT_meshopt_compression:{buffer:0,byteOffset:offset,
      byteLength:encoded.length,byteStride:stride,count,mode,
      ...(filter?{filter}:{})}}
    chunks.push(encoded);compressedViews++
    // align next chunk to 4 bytes
    const pad=(4-(encoded.length%4))%4
    if(pad)chunks.push(new Uint8Array(pad))
  }

  const seen=new Set()
  const processView=(bvIndex,produce)=>{
    if(seen.has(bvIndex))return
    seen.add(bvIndex);produce()
  }

  doc.accessors.forEach((a,ai)=>{
    const r=role.get(ai)||'other'
    const comps=NC[a.type]
    // sparse indices / values first (they have their own bufferViews)
    if(a.sparse){
      processView(a.sparse.indices.bufferView,()=>{
        const {values,count}=readFloats(doc,bin,ai,'indices')
        const wide=a.count>65535
        const bytes=new Uint8Array(count*(wide?4:2))
        const view=new DataView(bytes.buffer)
        values.forEach((v,i)=>wide?view.setUint32(i*4,v,true):view.setUint16(i*2,v,true))
        a.sparse.indices.componentType=wide?5125:5123
        emit(a.sparse.indices.bufferView,bytes,count,wide?4:2,'INDICES')
      })
      processView(a.sparse.values.bufferView,()=>{
        const {values,count}=readFloats(doc,bin,ai,'values')
        if(r==='target:NORMAL'||r==='target:POSITION'){
          // Morph deltas stay float+exponential: normal deltas can exceed
          // [-1,1], and int16-normalized morph attributes render speckled
          // in three.js (rev18 viewer check), so do not quantize them.
          const filtered=MeshoptEncoder.encodeFilterExp(
            Float32Array.from(values),count,12,8)
          emit(a.sparse.values.bufferView,filtered,count,12,'ATTRIBUTES','EXPONENTIAL')
        }else{
          const q=quantize(values,comps,16,true);note(r,q.maxError)
          emit(a.sparse.values.bufferView,q.bytes,count,q.stride,'ATTRIBUTES')
          a.componentType=5122;a.normalized=true
        }
      })
      return
    }
    if(a.bufferView===undefined)return
    processView(a.bufferView,()=>{
      const {values,count,componentType}=readFloats(doc,bin,ai,null)
      if(r==='POSITION'||r==='target:NORMAL'||r==='target:POSITION'){
        const filtered=MeshoptEncoder.encodeFilterExp(
          Float32Array.from(values),count,12,expBits)
        emit(a.bufferView,filtered,count,12,'ATTRIBUTES','EXPONENTIAL')
      }else if(r.startsWith('TEXCOORD')){
        // UVs can exceed [0,1]; exponential filter instead of clamping
        const filtered=MeshoptEncoder.encodeFilterExp(
          Float32Array.from(values),count,8,12)
        emit(a.bufferView,filtered,count,8,'ATTRIBUTES','EXPONENTIAL')
      }else if(r==='NORMAL'||r.startsWith('target:')||r==='_BROWOFFSET'){
        const q=quantize(values,comps,16,true);note(r,q.maxError)
        a.componentType=5122;a.normalized=true
        emit(a.bufferView,q.bytes,count,q.stride,'ATTRIBUTES')
      }else if(r==='WEIGHTS_0'){
        // uint8 weights caused garment poke-through in the rev18 viewer
        // check (differential skinning vs body); keep float+exponential.
        const filtered=MeshoptEncoder.encodeFilterExp(
          Float32Array.from(values),count,16,10)
        emit(a.bufferView,filtered,count,16,'ATTRIBUTES','EXPONENTIAL')
      }else if(r==='JOINTS_0'){
        let max=0;for(const v of values)if(v>max)max=v
        if(max<256){
          const bytes=new Uint8Array(count*4)
          values.forEach((v,i)=>bytes[Math.floor(i/comps)*4+(i%comps)]=v)
          a.componentType=5121
          emit(a.bufferView,bytes,count,4,'ATTRIBUTES')
        }else{
          const src=bin.subarray(doc.bufferViews[a.bufferView].byteOffset||0,
            (doc.bufferViews[a.bufferView].byteOffset||0)+doc.bufferViews[a.bufferView].byteLength)
          emit(a.bufferView,new Uint8Array(src),count,8,'ATTRIBUTES')
        }
      }else if(r==='_OCCLUSION'||r==='_STRAIN'){
        const q=quantize(values,comps,8,false);note(r,q.maxError)
        a.componentType=5121;a.normalized=true
        emit(a.bufferView,q.bytes,count,q.stride,'ATTRIBUTES')
      }else if(r==='indices'){
        const size=CT_SIZE[componentType]
        const src=bin.subarray(doc.bufferViews[a.bufferView].byteOffset||0,
          (doc.bufferViews[a.bufferView].byteOffset||0)+count*size)
        emit(a.bufferView,new Uint8Array(src),count,size,'TRIANGLES')
      }else{
        // inverseBindMatrices and anything unknown: meshopt if stride fits
        const stride=CT_SIZE[componentType]*comps
        const bv=doc.bufferViews[a.bufferView]
        const src=bin.subarray(bv.byteOffset||0,(bv.byteOffset||0)+bv.byteLength)
        if(stride%4===0&&stride<=256&&src.length===count*stride)
          emit(a.bufferView,new Uint8Array(src),count,stride,'ATTRIBUTES')
        else emit(a.bufferView,new Uint8Array(src),count,undefined,null)
      }
    })
  })
  // any bufferView not referenced by an accessor: copy raw
  doc.bufferViews.forEach((bv,i)=>{
    if(seen.has(i))return
    const src=bin.subarray(bv.byteOffset||0,(bv.byteOffset||0)+bv.byteLength)
    emit(i,new Uint8Array(src),1,undefined,null)
  })

  const binLength=chunks.reduce((s,c)=>s+c.length,0)
  doc.buffers=[{byteLength:binLength}]
  doc.extensionsUsed=[...new Set([...(doc.extensionsUsed||[]),
    'EXT_meshopt_compression','KHR_mesh_quantization'])]
  doc.extensionsRequired=[...new Set([...(doc.extensionsRequired||[]),
    'EXT_meshopt_compression','KHR_mesh_quantization'])]
  let jsonBytes=new TextEncoder().encode(JSON.stringify(doc))
  const jsonPad=(4-(jsonBytes.length%4))%4
  if(jsonPad){
    const padded=new Uint8Array(jsonBytes.length+jsonPad)
    padded.set(jsonBytes);padded.fill(0x20,jsonBytes.length)
    jsonBytes=padded
  }
  const out=new Uint8Array(20+jsonBytes.length+8+binLength)
  const view=new DataView(out.buffer)
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true)
  view.setUint32(8,out.length,true)
  view.setUint32(12,jsonBytes.length,true);view.setUint32(16,0x4e4f534a,true)
  out.set(jsonBytes,20)
  view.setUint32(20+jsonBytes.length,binLength,true)
  view.setUint32(24+jsonBytes.length,0x004e4942,true)
  let at=28+jsonBytes.length
  for(const chunk of chunks){out.set(chunk,at);at+=chunk.length}
  return {bytes:out,report:{before:input.length,after:out.length,
    ratio:+(out.length/input.length).toFixed(4),expBits,
    compressedViews,rawViews,maxErrorByRole}}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [input,output]=process.argv.slice(2).filter(a=>!a.startsWith('--'))
  const expArg=process.argv.find(a=>a.startsWith('--exp-bits='))
  if(!input||!output){console.error('usage: glb-compress.mjs <in.glb> <out.glb> [--exp-bits=14]');process.exit(2)}
  const {bytes,report}=await compressGlb(new Uint8Array(await readFile(input)),
    {expBits:expArg?+expArg.split('=')[1]:14})
  await writeFile(output,bytes)
  console.log(JSON.stringify(report,null,1))
}
