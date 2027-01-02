import * as T from 'three'

// H rev15: true groom fiber geometry (closes hair.groom_geometry zero
// placeholder). Strand ribbons rooted on scalp vertices of the fitted
// body, driven by look.hair* params from the Morph panel sliders:
// density = strand count, thickness = ribbon width, groom = length/flow,
// part offset/width = parting gap, whorl = flow rotation, baby = short
// front band strands. Visible once any hair slider has been touched.
const MAX=4000, SEG=3
const hash=i=>{let x=Math.sin(i*127.1)*43758.5453;return x-Math.floor(x)}
export function createHairFibers(body){
  const p=body.anchor, roots=[]
  for(let i=0;i<p.length;i+=3){
    const dx=p[i]*1000,dy=p[i+1]*1000-1610,dz=p[i+2]*1000-10
    const r=Math.hypot(dx,dy,dz)
    if(r<70||r>140||Math.abs(dx)>100)continue
    if(dy<-75)continue
    if(dz>55&&dy<45)continue // face front below hairline
    if(dz>30&&dy<15)continue
    roots.push(i/3)
  }
  // deterministic shuffle so density prefix is spatially uniform
  roots.sort((a,b)=>hash(a)-hash(b))
  const sel=roots.slice(0,MAX), n=sel.length
  const pos=new Float32Array(n*(SEG+1)*2*3)
  const idx=[]
  for(let s=0;s<n;s++){const b=s*(SEG+1)*2
    for(let k=0;k<SEG;k++){const a=b+k*2;idx.push(a,a+1,a+2,a+1,a+3,a+2)}}
  const geo=new T.BufferGeometry()
  geo.setAttribute('position',new T.BufferAttribute(pos,3).setUsage(T.DynamicDrawUsage))
  geo.setIndex(idx)
  const mat=new T.MeshStandardMaterial({color:0x2a1c12,roughness:.85,side:T.DoubleSide})
  const mesh=new T.Mesh(geo,mat)
  mesh.name='Groom fibers (rev15)';mesh.frustumCulled=false;mesh.visible=false
  let lastKey=''
  function update(m,look){
    const touched=['hairGroom','hairDensity','hairThickness','hairPartOffset','hairWhorlX','hairBabyDensity']
      .some(k=>Number.isFinite(look?.[k]))
    mesh.visible=touched&&look.showHair!==false
    if(!mesh.visible)return
    const pct=(v,d)=>Number.isFinite(v)?Math.max(0,Math.min(1,v*.01)):d
    const density=pct(look.hairDensity,.5),thick=pct(look.hairThickness,.5)
    const groom=pct(look.hairGroom,.5),baby=pct(look.hairBabyDensity,0)
    const partOff=Number.isFinite(look.hairPartOffset)?look.hairPartOffset:0
    const partW=Number.isFinite(look.hairPartWidth)?look.hairPartWidth:2
    const whorlX=Number.isFinite(look.hairWhorlX)?look.hairWhorlX:0
    const whorlY=Number.isFinite(look.hairWhorlY)?look.hairWhorlY:0
    const whorlDir=(Number.isFinite(look.hairWhorlDir)?look.hairWhorlDir:0)*Math.PI/180
    const count=Math.max(0,Math.round(n*(0.05+0.95*density)))
    geo.setDrawRange(0,count*SEG*6)
    if(look.hairColor)mat.color.set(look.hairColor)
    const key=[density,thick,groom,baby,partOff,partW,whorlX,whorlY,whorlDir,m.positions].join('|')
    // positions array identity changes per frame; rebuild strands each update
    const P=m.positions,N=m.normals
    const width=0.0004+thick*0.0016 // 0.4..2.0 mm ribbon
    const len=0.015+groom*0.075     // 15..90 mm
    for(let s=0;s<count;s++){
      const vi=sel[s],i3=vi*3
      const rx=P[i3],ry=P[i3+1],rz=P[i3+2]
      let nx=N?N[i3]:0,ny=N?N[i3+1]:1,nz=N?N[i3+2]:0
      const nl=Math.hypot(nx,ny,nz)||1;nx/=nl;ny/=nl;nz/=nl
      const xmm=rx*1000,ymm=ry*1000-1610,zmm=rz*1000-10
      // parting gap: strands near part line pushed away, shortened in gap
      const partD=Math.abs(xmm-partOff)
      const gap=partW>0?Math.max(0,1-partD/(partW+2)):0
      // flow: away from part, backward (-z), down; whorl rotates near crown
      let fx=(xmm>=partOff?1:-1)*0.35,fy=-0.55,fz=-0.75
      const wx=xmm-whorlX,wy=ymm-95-whorlY,wd=Math.hypot(wx,wy)
      if(wd<55){const a=Math.atan2(wy,wx)+whorlDir+Math.PI/2,w=1-wd/55
        fx=fx*(1-w)+Math.cos(a)*w;fy=fy*(1-w)+Math.sin(a)*0.4*w}
      const fl=Math.hypot(fx,fy,fz)||1;fx/=fl;fy/=fl;fz/=fl
      const front=zmm>30
      const L=len*(0.7+0.6*hash(vi*7))*(1-gap*0.85)*(front?0.35+baby*0.5:1)
      // ribbon side vector
      let sx=-fz,sz=fx;const sl=Math.hypot(sx,sz)||1;sx/=sl;sz/=sl
      const b=s*(SEG+1)*2*3
      for(let k=0;k<=SEG;k++){
        const t=k/SEG, bend=t*t
        const cx=rx+(nx*0.004*(1-t)+fx*L*t),cy=ry+(ny*0.004*(1-t)+fy*L*bend+0.01*t*(1-t)),cz=rz+(nz*0.004*(1-t)+fz*L*t)
        const w=width*(1-t*0.7)/2,o=b+k*6
        pos[o]=cx-sx*w;pos[o+1]=cy;pos[o+2]=cz-sz*w
        pos[o+3]=cx+sx*w;pos[o+4]=cy;pos[o+5]=cz+sz*w
      }
    }
    geo.attributes.position.needsUpdate=true
    mesh.userData={strands:count,roots:n}
    if(typeof window!=='undefined')window.__hairFibers={strands:count,roots:n,visible:true}
    lastKey=key
  }
  return {mesh,update,dispose(){geo.dispose();mat.dispose()}}
}
