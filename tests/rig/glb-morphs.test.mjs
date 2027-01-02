import test from 'node:test'
import assert from 'node:assert/strict'
import {inspectMorphs} from '../../scripts/qa/glb-morphs.mjs'

// Synthetic GLB fixture: one triangle, two named morph targets (one sparse).
function fixture(){
  const positions=new Float32Array([0,0,0, 1,0,0, 0,1,0])
  const smile=new Float32Array([0,0.01,0, 0,0.02,0, 0,0,0])
  const sparseIndices=new Uint16Array([1])
  const sparseValues=new Float32Array([0,-0.03,0])
  const parts=[positions,smile,sparseIndices,sparseValues]
  const binLength=parts.reduce((n,p)=>n+p.byteLength,0)
  const bin=new Uint8Array(binLength)
  const views=[];let at=0
  for(const part of parts){
    bin.set(new Uint8Array(part.buffer),at)
    views.push({buffer:0,byteOffset:at,byteLength:part.byteLength})
    at+=part.byteLength
  }
  const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],
    nodes:[{name:'Body',mesh:0}],
    meshes:[{primitives:[{attributes:{POSITION:0},
      targets:[{POSITION:1},{POSITION:2}]}],
      extras:{targetNames:['mouthSmileLeft','jawOpen']},weights:[0,0]}],
    accessors:[
      {bufferView:0,componentType:5126,count:3,type:'VEC3'},
      {bufferView:1,componentType:5126,count:3,type:'VEC3'},
      {componentType:5126,count:3,type:'VEC3',
        sparse:{count:1,indices:{bufferView:2,componentType:5123},
          values:{bufferView:3}}}],
    bufferViews:views,buffers:[{byteLength:binLength}]}
  const json=new TextEncoder().encode(JSON.stringify(doc))
  const pad=n=>(4-n%4)%4
  const out=new Uint8Array(12+8+json.length+pad(json.length)+8+binLength+pad(binLength))
  const view=new DataView(out.buffer)
  view.setUint32(0,0x46546c67,true);view.setUint32(4,2,true)
  view.setUint32(8,out.byteLength,true)
  view.setUint32(12,json.length+pad(json.length),true)
  view.setUint32(16,0x4e4f534a,true)
  out.fill(0x20,20,20+json.length+pad(json.length))
  out.set(json,20)
  const binAt=20+json.length+pad(json.length)
  view.setUint32(binAt,binLength+pad(binLength),true)
  view.setUint32(binAt+4,0x004e4942,true)
  out.set(bin,binAt+8)
  return out
}

test('inspectMorphs reads named targets and sparse deltas',()=>{
  const report=inspectMorphs(fixture())
  assert.deepEqual(report.uniqueNames,['mouthSmileLeft','jawOpen'])
  assert.equal(report.morphMeshes.length,1)
  const [mesh]=report.morphMeshes
  assert.equal(mesh.name,'Body')
  assert.equal(mesh.verts,3)
  assert.equal(mesh.dead.length,0)
  assert.ok(Math.abs(mesh.stats[0].maxMm-20)<1e-6)
  assert.ok(Math.abs(mesh.stats[1].maxMm-30)<1e-6)
  assert.equal(mesh.stats[1].nonZero,1)
})
