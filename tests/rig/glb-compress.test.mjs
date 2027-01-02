import test from 'node:test'
import assert from 'node:assert/strict'
import {compressGlb} from '../../scripts/qa/glb-compress.mjs'
import {parseGlb} from '../../scripts/qa/glb-morphs.mjs'
import {MeshoptDecoder} from 'meshoptimizer/meshopt_decoder.module.js'

// Synthetic GLB: grid mesh with normals/uvs/skin weights, one dense and
// one sparse morph target. No licensed data.
function fixture(){
  const n=40,verts=n*n
  const positions=new Float32Array(verts*3),normals=new Float32Array(verts*3)
  const uvs=new Float32Array(verts*2),weights=new Float32Array(verts*4)
  const joints=new Uint16Array(verts*4),smile=new Float32Array(verts*3)
  for(let i=0;i<verts;i++){
    positions.set([(i%n)/n,Math.floor(i/n)/n,0],i*3)
    normals.set([0,0,1],i*3)
    uvs.set([(i%n)/n*1.05,Math.floor(i/n)/n],i*2) // u exceeds 1 on purpose
    weights.set([0.75,0.25,0,0],i*4)
    joints.set([1,2,0,0],i*4)
    smile.set([0,0.01*Math.sin(i),0],i*3)
  }
  const indices=[]
  for(let y=0;y<n-1;y++)for(let x=0;x<n-1;x++){
    const a=y*n+x;indices.push(a,a+1,a+n,a+1,a+n+1,a+n)
  }
  const sparseIndices=new Uint32Array([0,verts-1])
  const sparseValues=new Float32Array([0,-0.03,0, 0,-0.02,0])
  const parts=[positions,normals,uvs,weights,joints,smile,
    new Uint32Array(indices),sparseIndices,sparseValues]
  const binLength=parts.reduce((s,p)=>s+p.byteLength,0)
  const bin=new Uint8Array(binLength),views=[];let at=0
  for(const part of parts){
    bin.set(new Uint8Array(part.buffer,part.byteOffset,part.byteLength),at)
    views.push({buffer:0,byteOffset:at,byteLength:part.byteLength})
    at+=part.byteLength
  }
  const acc=(bufferView,componentType,count,type,extra={})=>
    ({bufferView,componentType,count,type,...extra})
  const doc={asset:{version:'2.0',copyright:'© synthetic'},scene:0,
    scenes:[{nodes:[0]}],nodes:[{name:'Body',mesh:0,skin:0}],
    skins:[{joints:[0],inverseBindMatrices:8}],
    meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1,TEXCOORD_0:2,
      WEIGHTS_0:3,JOINTS_0:4},indices:6,
      targets:[{POSITION:5},{POSITION:7}]}],
      extras:{targetNames:['mouthSmileLeft','jawOpen']},weights:[0,0]}],
    accessors:[acc(0,5126,verts,'VEC3'),acc(1,5126,verts,'VEC3'),
      acc(2,5126,verts,'VEC2'),acc(3,5126,verts,'VEC4'),
      acc(4,5123,verts,'VEC4'),acc(5,5126,verts,'VEC3'),
      acc(6,5125,indices.length,'SCALAR'),
      {componentType:5126,count:verts,type:'VEC3',
        sparse:{count:2,indices:{bufferView:7,componentType:5125},
          values:{bufferView:8}}},
      acc(0,5126,1,'MAT4')],
    bufferViews:views,buffers:[{byteLength:binLength}]}
  const json=new TextEncoder().encode(JSON.stringify(doc))
  const pad=x=>(4-x%4)%4
  const out=new Uint8Array(20+json.length+pad(json.length)+8+binLength)
  const view=new DataView(out.buffer)
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true)
  view.setUint32(8,out.byteLength,true)
  view.setUint32(12,json.length+pad(json.length),true)
  view.setUint32(16,0x4e4f534a,true)
  out.fill(0x20,20,20+json.length+pad(json.length));out.set(json,20)
  const binAt=20+json.length+pad(json.length)
  view.setUint32(binAt,binLength,true);view.setUint32(binAt+4,0x004e4942,true)
  out.set(bin,binAt+8)
  return out
}

test('compressGlb shrinks, preserves morph names, decodes within error',async()=>{
  const input=fixture()
  const {bytes,report}=await compressGlb(input)
  assert.ok(report.after<report.before*0.6,`ratio ${report.ratio}`)
  assert.equal(report.before,input.length)
  const {doc,bin}=parseGlb(bytes) // multibyte copyright must not corrupt JSON
  assert.deepEqual(doc.meshes[0].extras.targetNames,['mouthSmileLeft','jawOpen'])
  assert.ok(doc.extensionsRequired.includes('EXT_meshopt_compression'))
  assert.ok(doc.extensionsRequired.includes('KHR_mesh_quantization'))
  // decode POSITION view and compare against the synthetic grid
  await MeshoptDecoder.ready
  const bv=doc.bufferViews[doc.accessors[0].bufferView]
  const ext=bv.extensions.EXT_meshopt_compression
  const out=new Uint8Array(ext.count*ext.byteStride)
  MeshoptDecoder.decodeGltfBuffer(out,ext.count,ext.byteStride,
    bin.subarray(ext.byteOffset,ext.byteOffset+ext.byteLength),ext.mode,ext.filter)
  const pos=new Float32Array(out.buffer)
  assert.ok(Math.abs(pos[3]-1/40)<0.001)
  assert.ok(Math.abs(pos[(40*40-1)*3]-39/40)<0.001)
  // morph deltas and skin weights stay float (exponential filter):
  // quantized morph/weight attributes render speckled / poke through
  assert.equal(doc.accessors[7].componentType,5126)
  assert.equal(doc.accessors[3].componentType,5126)
  // joints narrowed to uint8, normals quantized int16 normalized
  assert.equal(doc.accessors[4].componentType,5121)
  assert.equal(doc.accessors[1].componentType,5122)
  assert.equal(doc.accessors[1].normalized,true)
})
