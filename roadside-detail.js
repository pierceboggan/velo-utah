import * as T from 'three'
import {mergeGeometries} from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import {detailKinds,lodSplit} from './roadside-detail-placement.js'

const nearRange = 45, reach = 150, hysteresis = 5
const hash = (x,y,z) => {
  let h = Math.imul(Math.round(x*64),374761393)+Math.imul(Math.round(y*64),668265263)+Math.imul(Math.round(z*64),2246822519)|0
  h = Math.imul(h^h>>>13,1274126177)
  return ((h^h>>>16)>>>0)/4294967296
}

function colored(geometry,color,jitter=0) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry
  g.deleteAttribute('uv')
  const base = new T.Color(color), count = g.attributes.position.count, colors = new Float32Array(count*3)
  const pos = g.attributes.position, c = new T.Color()
  for (let i=0;i<count;i++) {
    // Darker toward the ground, plus per-vertex grain so flat faces are not uniform.
    const k = 1+(hash(pos.getX(i),pos.getY(i),pos.getZ(i))-.5)*jitter+Math.min(0,pos.getY(i))*.1
    c.copy(base).multiplyScalar(k)
    colors.set([c.r,c.g,c.b],i*3)
  }
  g.setAttribute('color',new T.BufferAttribute(colors,3))
  return g
}
// Lumpy low-poly blob: icosahedron vertices pushed in/out by a position hash so shared corners stay joined.
function blob(radius,detail,lump,color,stretch=[1,1,1],at=[0,0,0]) {
  const g = new T.IcosahedronGeometry(radius,detail)
  const p = g.attributes.position
  for (let i=0;i<p.count;i++) {
    const k = 1+(hash(p.getX(i),p.getY(i),p.getZ(i))-.5)*lump
    p.setXYZ(i,p.getX(i)*k*stretch[0]+at[0],p.getY(i)*k*stretch[1]+at[1],p.getZ(i)*k*stretch[2]+at[2])
  }
  g.computeVertexNormals()
  return colored(g,color,.25)
}
const cone = (r,h,y,sides,color) => colored(new T.ConeGeometry(r,h,sides).translate(0,y+h/2,0),color,.3)
const trunk = (r,h,sides,color) => colored(new T.CylinderGeometry(r*.7,r,h,sides).translate(0,h/2,0),color,.2)
const box = (w,h,d,y,color,x=0,z=0) => colored(new T.BoxGeometry(w,h,d).translate(x,y+h/2,z),color,.15)
const merge = parts => {
  const g = mergeGeometries(parts)
  parts.forEach(part => part.dispose())
  g.computeVertexNormals()
  return g
}

// Each kind has a near mesh and a cheaper far mesh; trees are authored at unit height.
const make = {
  boulder:[
    () => blob(1,1,.55,'#8b8780',[1,.68,.85]),
    () => blob(1,0,.45,'#8b8780',[1,.68,.85])
  ],
  shrub:[
    () => merge([blob(.55,1,.5,'#6f7a45',[1,.8,1],[0,.35,0]),blob(.4,1,.5,'#7e8750',[1,.85,1],[.45,.28,.15]),
      blob(.36,1,.5,'#5f6c3b',[1,.8,1],[-.4,.25,-.2])]),
    () => blob(.7,0,.4,'#6f7a45',[1.1,.65,1],[0,.3,0])
  ],
  conifer:[
    () => merge([trunk(.04,.22,5,'#4a3426'),cone(.3,.4,.14,7,'#2f4a31'),cone(.25,.36,.36,7,'#355437'),
      cone(.19,.3,.58,7,'#3a5b3b'),cone(.12,.22,.78,7,'#3f6240')]),
    () => merge([cone(.3,.62,.1,5,'#2f4a31'),cone(.18,.5,.5,5,'#3a5b3b')])
  ],
  broadleaf:[
    () => merge([trunk(.035,.5,5,'#6b5a48'),blob(.3,1,.45,'#7d9a3a',[1,.9,1],[0,.7,0]),
      blob(.2,1,.45,'#8aa842',[1,.9,1],[.16,.52,.08])]),
    () => merge([trunk(.035,.45,4,'#6b5a48'),blob(.33,0,.4,'#7d9a3a',[1,.9,1],[0,.68,0])])
  ],
  post:[() => box(.11,1.25,.11,0,'#6b4d33'),() => box(.11,1.25,.11,0,'#6b4d33')],
  rail:[
    () => merge([box(.05,.09,1,.45,'#8a6a49'),box(.05,.09,1,.85,'#8a6a49')]),
    () => merge([box(.05,.09,1,.45,'#8a6a49'),box(.05,.09,1,.85,'#8a6a49')])
  ],
  marker:[
    () => merge([box(.07,1.5,.07,0,'#c9c9c1'),box(.5,.34,.03,1.05,'#2e6b4a',0,.05)]),
    () => merge([box(.07,1.5,.07,0,'#c9c9c1'),box(.5,.34,.03,1.05,'#2e6b4a',0,.05)])
  ]
}
// Trees cast shadows only up close; scrub and fences never do.
const shadows = {boulder:true,conifer:true,broadleaf:true}

export function roadsideDetailMeshes() {
  const group = new T.Group()
  group.name = 'roadside-detail'
  const material = new T.MeshStandardMaterial({vertexColors:true,flatShading:true,roughness:.95,metalness:0})
  let items = [], focus, capacity = 0
  const meshes = {}
  const object = new T.Object3D(), color = new T.Color()
  const meshFor = (kind,lod,count) => {
    let mesh = meshes[kind]?.[lod]
    if (!mesh || mesh.instanceMatrix.count<count) {
      mesh?.removeFromParent()
      mesh?.dispose()
      const size = Math.max(64,2**Math.ceil(Math.log2(count)))
      mesh = new T.InstancedMesh(mesh?.geometry ?? make[kind][lod](),material,size)
      mesh.name = `${kind}-${lod?'far':'near'}`
      mesh.castShadow = !lod && !!shadows[kind]
      mesh.receiveShadow = !lod
      mesh.frustumCulled = false
      ;(meshes[kind] ??= [])[lod] = mesh
      group.add(mesh)
    }
    return mesh
  }
  function write(split) {
    for (const kind of detailKinds) for (const lod of [0,1]) {
      const list = split[lod ? 'far' : 'near'].filter(item => item.kind===kind)
      if (!list.length && !meshes[kind]?.[lod]) continue
      const mesh = meshFor(kind,lod,list.length)
      list.forEach((item,i) => {
        object.position.set(item.x,item.y,item.z)
        object.rotation.set(item.pitch ? -item.pitch : 0,item.yaw,0,'YXZ')
        if (kind==='rail') object.scale.set(1,1,item.scale)
        else object.scale.setScalar(item.scale)
        object.updateMatrix()
        mesh.setMatrixAt(i,object.matrix)
        mesh.setColorAt(i,color.setScalar(item.tint))
      })
      mesh.count = list.length
      mesh.visible = list.length>0
      mesh.instanceMatrix.needsUpdate = true
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true
    }
  }
  function refresh() {
    if (!focus) return
    const split = lodSplit(items,focus.x,focus.z,nearRange,reach)
    write(split)
    focus.rendered = {x:focus.x,z:focus.z}
    capacity = split.near.length+split.far.length
  }
  return {
    group,
    set(next) {
      items = next
      if (focus) refresh()
    },
    // Called every frame; re-buckets LOD only after the viewer has moved a few metres.
    focus(x,z) {
      if (focus && focus.rendered && Math.hypot(x-focus.rendered.x,z-focus.rendered.z)<hysteresis) return
      focus = {x,z,rendered:focus?.rendered}
      refresh()
    },
    clear() {
      items = []
      refresh()
    },
    get stats() { return {items:items.length,visible:capacity} },
    dispose() {
      for (const lods of Object.values(meshes)) for (const mesh of lods) { mesh?.geometry.dispose(); mesh?.dispose() }
      material.dispose()
    }
  }
}
