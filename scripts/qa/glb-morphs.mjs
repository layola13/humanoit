// Independent GLB morph-target inspector (no three.js): verifies that an
// exported GLB really carries named facial morph targets with non-zero
// POSITION deltas, so external viewers can play expressions by name.
// Usage: node scripts/qa/glb-morphs.mjs <file.glb> [expectedTargetCount]
import {readFile} from 'node:fs/promises'
import {pathToFileURL} from 'node:url'

const CT={5120:[Int8Array,1],5121:[Uint8Array,1],5122:[Int16Array,2],
  5123:[Uint16Array,2],5125:[Uint32Array,4],5126:[Float32Array,4]}
const NC={SCALAR:1,VEC2:2,VEC3:3,VEC4:4,MAT4:16}

export function parseGlb(bytes){
  const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2)
    throw Error('Not a GLB 2.0 file')
  if(view.getUint32(8,true)!==bytes.byteLength)throw Error('GLB length mismatch')
  const jsonLength=view.getUint32(12,true)
  if(view.getUint32(16,true)!==0x4e4f534a)throw Error('Missing JSON chunk')
  const doc=JSON.parse(new TextDecoder().decode(bytes.subarray(20,20+jsonLength)))
  const binAt=20+jsonLength
  const binLength=view.getUint32(binAt,true)
  if(view.getUint32(binAt+4,true)!==0x004e4942)throw Error('Missing BIN chunk')
  return {doc,bin:bytes.subarray(binAt+8,binAt+8+binLength)}
}

function accessor(doc,bin,index){
  const a=doc.accessors[index],[ArrayType,size]=CT[a.componentType],n=NC[a.type]
  const out=new Float64Array(a.count*n)
  const read=(part,count,comps,componentType)=>{
    const bv=doc.bufferViews[part.bufferView]
    const [Type,sz]=CT[componentType]
    const base=(bv.byteOffset||0)+(part.byteOffset||0)
    const stride=bv.byteStride||sz*comps
    const values=[]
    for(let k=0;k<count;k++){
      const at=bin.byteOffset+base+k*stride
      values.push([...new Type(bin.buffer.slice(at,at+sz*comps))])
    }
    return values
  }
  if(a.bufferView!==undefined)
    read(a,a.count,n,a.componentType).forEach((v,k)=>out.set(v,k*n))
  if(a.sparse){
    const indices=read(a.sparse.indices,a.sparse.count,1,
      a.sparse.indices.componentType).map(v=>v[0])
    const values=read(a.sparse.values,a.sparse.count,n,a.componentType)
    indices.forEach((k,i)=>out.set(values[i],k*n))
  }
  return out
}

export function inspectMorphs(bytes){
  const {doc,bin}=parseGlb(bytes)
  const nodeNames=new Map()
  for(const node of doc.nodes||[])if(node.mesh!==undefined)nodeNames.set(node.mesh,node.name)
  const meshes=[]
  doc.meshes.forEach((mesh,mi)=>{
    for(const prim of mesh.primitives){
      const targets=prim.targets||[]
      if(!targets.length)continue
      const names=mesh.extras?.targetNames||[]
      const stats=targets.map((target,ti)=>{
        if(target.POSITION===undefined)return {name:names[ti],maxMm:0,nonZero:0}
        const d=accessor(doc,bin,target.POSITION)
        let max=0,nonZero=0
        for(let k=0;k<d.length;k+=3){
          const m=Math.hypot(d[k],d[k+1],d[k+2])
          if(m>0)nonZero++
          if(m>max)max=m
        }
        return {name:names[ti],maxMm:max*1000,nonZero}
      })
      meshes.push({name:nodeNames.get(mi)||mesh.name||`mesh${mi}`,
        verts:doc.accessors[prim.attributes.POSITION].count,
        targets:targets.length,names,stats,
        dead:stats.filter(s=>s.maxMm===0).map(s=>s.name)})
    }
  })
  const uniqueNames=[...new Set(meshes.flatMap(m=>m.names))]
  return {size:bytes.byteLength,meshes:doc.meshes.length,
    joints:doc.skins?.[0]?.joints.length||0,images:doc.images?.length||0,
    morphMeshes:meshes,uniqueNames}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [file,expected]=process.argv.slice(2)
  if(!file){console.error('usage: glb-morphs.mjs <file.glb> [expectedTargetCount]');process.exit(2)}
  const report=inspectMorphs(new Uint8Array(await readFile(file)))
  console.log(file,'size',report.size,'meshes',report.meshes,
    'joints',report.joints,'images',report.images)
  for(const m of report.morphMeshes){
    const maxes=m.stats.map(s=>s.maxMm).sort((a,b)=>a-b)
    console.log(m.name,'verts',m.verts,'targets',m.targets,
      'maxMm min/med/max',maxes[0].toFixed(2),
      maxes[maxes.length>>1].toFixed(2),maxes.at(-1).toFixed(2),
      'dead',m.dead.length)
  }
  console.log('unique target names',report.uniqueNames.length,report.uniqueNames.join(','))
  const want=expected?Number(expected):51
  // Accessory meshes (eyes/teeth/lashes) legitimately carry zero deltas for
  // most channels; the body mesh must have every target alive.
  const alive=report.morphMeshes.some(m=>m.targets>=want&&!m.dead.length)
  if(report.uniqueNames.length<want||!alive){
    console.error('FAIL: expected',want,'named targets, all alive on at least one mesh')
    process.exit(1)
  }
  console.log('OK')
}
