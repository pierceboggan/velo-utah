import * as T from 'three'
import {mappedRoadside,inferredRoadside} from './roadside-placement.js'
import data from './roadside.json'
import {roadsideDetail} from './roadside-detail-placement.js'
import {roadsideDetailMeshes} from './roadside-detail.js'

function painted(width,height,paint,repeat) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  paint(canvas.getContext('2d'),width,height)
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.anisotropy = 8
  if (repeat) map.wrapS = map.wrapT = T.RepeatWrapping
  return map
}

// Deer Valley's timber chevrons: stained boards with a cream arrow pointing into the bend.
const chevronFace = () => painted(128,160,(g,w,h) => {
  g.fillStyle = '#7a5434'
  g.fillRect(0,0,w,h)
  for (let i=0;i<40;i++) {
    g.strokeStyle = `rgba(${30+Math.random()*40},${18+Math.random()*20},8,.5)`
    g.lineWidth = 1+Math.random()*2
    const y = Math.random()*h
    g.beginPath(); g.moveTo(0,y); g.bezierCurveTo(w*.3,y+4,w*.6,y-4,w,y+Math.random()*6-3); g.stroke()
  }
  g.fillStyle = '#efe3c2'
  g.beginPath()
  g.moveTo(28,22); g.lineTo(62,22); g.lineTo(104,80); g.lineTo(62,138); g.lineTo(28,138); g.lineTo(70,80)
  g.closePath(); g.fill()
})

const curveFace = () => painted(128,128,(g,w,h) => {
  g.fillStyle = '#f1c01c'
  g.fillRect(0,0,w,h)
  g.strokeStyle = '#141414'
  g.lineWidth = 6
  g.strokeRect(5,5,w-10,h-10)
  // Pre-rotate the arrow so it stands upright once the square board is hung as a diamond.
  g.translate(w/2,h/2)
  g.rotate(Math.PI/4)
  g.translate(-w/2,-h/2)
  g.lineWidth = 13
  g.lineCap = 'butt'
  g.beginPath(); g.moveTo(52,112); g.lineTo(52,70); g.quadraticCurveTo(52,44,78,44); g.stroke()
  g.fillStyle = '#141414'
  g.beginPath(); g.moveTo(76,24); g.lineTo(104,44); g.lineTo(76,64); g.closePath(); g.fill()
})

const chainLink = () => painted(64,64,(g,w,h) => {
  g.clearRect(0,0,w,h)
  g.strokeStyle = 'rgba(150,156,158,1)'
  g.lineWidth = 1.6
  for (let i=-w;i<w*2;i+=16) {
    g.beginPath(); g.moveTo(i,0); g.lineTo(i+h,h); g.stroke()
    g.beginPath(); g.moveTo(i+h,0); g.lineTo(i,h); g.stroke()
  }
},true)

export function roadside() {
  const group = new T.Group()
  const detail = roadsideDetailMeshes()
  group.add(detail.group)
  const box = new T.BoxGeometry(1,1,1)
  const shapes = {
    rail:new T.BoxGeometry(.16,1,.25),
    post:new T.BoxGeometry(.11,1,.11),
    pole:new T.CylinderGeometry(.025,.025,1,6),
    sign:new T.BoxGeometry(.65,.65,.04),
    // Unit-height cylinders with their base at the origin.
    mast:new T.CylinderGeometry(.5,.5,1,8).translate(0,.5,0),
    timber:new T.CylinderGeometry(.42,.5,1,7).translate(0,.5,0),
    panel:new T.PlaneGeometry(1,1),
    board:new T.PlaneGeometry(1,1)
  }
  const fenceMap = chainLink()
  const materials = {
    rail:new T.MeshStandardMaterial({color:0x9ca3a4,metalness:.65,roughness:.5}),
    post:new T.MeshStandardMaterial({color:0x777b79,roughness:.85}),
    pole:new T.MeshStandardMaterial({color:0xe9e7d8,roughness:.8}),
    tip:new T.MeshStandardMaterial({color:0xff6a00,roughness:.75}),
    sign:new T.MeshStandardMaterial({color:0xb6b8ad,metalness:.35,roughness:.7}),
    timber:new T.MeshStandardMaterial({color:0x5c4330,roughness:.95}),
    chevron:new T.MeshStandardMaterial({map:chevronFace(),roughness:.9,side:T.DoubleSide}),
    curve:new T.MeshStandardMaterial({map:curveFace(),roughness:.55,metalness:.1,side:T.DoubleSide}),
    steel:new T.MeshStandardMaterial({color:0x8e9496,metalness:.6,roughness:.45}),
    liftTower:new T.MeshStandardMaterial({color:0x6f7a7f,metalness:.5,roughness:.55}),
    chair:new T.MeshStandardMaterial({color:0x2c3136,metalness:.4,roughness:.6}),
    concrete:new T.MeshStandardMaterial({color:0xa9a59b,roughness:.95}),
    mesh:new T.MeshStandardMaterial({map:fenceMap,alphaTest:.4,side:T.DoubleSide,metalness:.5,roughness:.5}),
    wire:new T.LineBasicMaterial({color:0x26282a}),
    cable:new T.LineBasicMaterial({color:0x3a3e42})
  }
  const unitY = new T.Vector3(0,1,0), object = new T.Object3D()
  function instances(geometry,material,items,transform) {
    if (!items.length) return
    const mesh = new T.InstancedMesh(geometry,material,items.length)
    items.forEach((item,i) => {
      object.position.set(0,0,0)
      object.quaternion.identity()
      object.scale.set(1,1,1)
      transform(item,object)
      object.updateMatrix()
      mesh.setMatrixAt(i,object.matrix)
    })
    mesh.instanceMatrix.needsUpdate = true
    mesh.computeBoundingSphere()
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  // Thin wires and haul ropes as sagging polylines.
  function strands(spans,material) {
    const positions = []
    for (const {a,b,sag} of spans) {
      const steps = 8
      for (let i=0;i<steps;i++) for (const t of [i/steps,(i+1)/steps])
        positions.push(a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*t-4*sag*t*(1-t),a.z+(b.z-a.z)*t)
    }
    if (!positions.length) return
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
    group.add(new T.LineSegments(geometry,material))
  }
  function clear() {
    detail.clear()
    for (const mesh of group.children.filter(child => child!==detail.group)) {
      mesh.removeFromParent()
      if (mesh.isInstancedMesh) mesh.dispose()
      else mesh.geometry.dispose()
    }
  }
  // Ski-lift towers, crossarms, both haul ropes and the chairs hanging from them.
  function lifts(lines,inside) {
    const towers = [], arms = [], spans = [], chairs = []
    for (const {points} of lines) {
      const tops = points.map((p,i) => {
        if (p.y===undefined) return
        const prev = points[Math.max(0,i-1)], next = points[Math.min(points.length-1,i+1)]
        const dir = new T.Vector3(next.x-prev.x,0,next.z-prev.z).normalize()
        return {p,dir,side:new T.Vector3(-dir.z,0,dir.x),top:p.y+11}
      })
      tops.forEach(t => {
        if (!t || !inside(t.p,60)) return
        towers.push(t)
        arms.push(t)
      })
      for (let i=1;i<tops.length;i++) {
        const a = tops[i-1], b = tops[i]
        if (!a || !b || !inside(a.p,250) && !inside(b.p,250)) continue
        const length = Math.hypot(b.p.x-a.p.x,b.p.z-a.p.z), sag = Math.min(3,length*.012)
        for (const lane of [-2.6,2.6]) {
          const end = t => new T.Vector3(t.p.x+t.side.x*lane,t.top,t.p.z+t.side.z*lane)
          spans.push({a:end(a),b:end(b),sag})
          const dir = new T.Vector3(b.p.x-a.p.x,0,b.p.z-a.p.z).normalize()
          for (let s=7+(lane>0?6:0);s<length-4;s+=13) {
            const t = s/length, at = end(a).lerp(end(b),t)
            at.y -= 4*sag*t*(1-t)
            if (inside(at,0)) chairs.push({at,yaw:Math.atan2(dir.x,dir.z)})
          }
        }
      }
    }
    instances(shapes.mast,materials.liftTower,towers,(t,o) => {
      o.position.set(t.p.x,t.p.y,t.p.z)
      o.scale.set(.6,t.top-t.p.y+.4,.6)
    })
    instances(box,materials.liftTower,arms,(t,o) => {
      o.position.set(t.p.x,t.top+.25,t.p.z)
      o.rotation.y = Math.atan2(t.side.x,t.side.z)
      o.scale.set(.35,.5,6.4)
    })
    strands(spans,materials.cable)
    instances(box,materials.chair,chairs,(c,o) => {
      o.position.set(c.at.x,c.at.y-1.25,c.at.z)
      o.scale.set(.06,2.5,.06)
    })
    instances(box,materials.chair,chairs,(c,o) => {
      o.position.set(c.at.x,c.at.y-2.55,c.at.z)
      o.rotation.y = c.yaw+Math.PI/2
      o.scale.set(.55,.12,2)
    })
    instances(box,materials.chair,chairs,(c,o) => {
      o.position.set(c.at.x,c.at.y-2.1,c.at.z)
      o.rotation.y = c.yaw+Math.PI/2
      o.rotation.z = .2
      o.scale.set(.08,.7,2)
    })
  }
  // Weathered wooden distribution poles carrying three conductors.
  function power(lines,poles,inside) {
    const stands = [], spans = []
    for (const {points} of lines) {
      const tops = points.map((p,i) => {
        if (p.y===undefined) return
        const prev = points[Math.max(0,i-1)], next = points[Math.min(points.length-1,i+1)]
        const dir = new T.Vector3(next.x-prev.x,0,next.z-prev.z).normalize()
        return {p,side:new T.Vector3(-dir.z,0,dir.x),top:p.y+10.5}
      })
      for (const t of tops) if (t && inside(t.p,40)) stands.push(t)
      for (let i=1;i<tops.length;i++) {
        const a = tops[i-1], b = tops[i]
        if (!a || !b || !inside(a.p,250) && !inside(b.p,250)) continue
        const sag = Math.min(1.6,Math.hypot(b.p.x-a.p.x,b.p.z-a.p.z)*.015)
        for (const lane of [-1,0,1]) {
          const lift = lane ? 0 : .7
          spans.push({a:new T.Vector3(a.p.x+a.side.x*lane,a.top+lift,a.p.z+a.side.z*lane),
            b:new T.Vector3(b.p.x+b.side.x*lane,b.top+lift,b.p.z+b.side.z*lane),sag})
        }
      }
    }
    for (const p of poles) stands.push({p,side:new T.Vector3(1,0,0),top:p.y+10.5})
    instances(shapes.timber,materials.timber,stands,(t,o) => {
      o.position.set(t.p.x,t.p.y,t.p.z)
      o.scale.set(.3,t.top-t.p.y+1,.3)
    })
    instances(box,materials.timber,stands,(t,o) => {
      o.position.set(t.p.x,t.top,t.p.z)
      o.rotation.y = Math.atan2(t.side.x,t.side.z)
      o.scale.set(.12,.12,2.4)
    })
    strands(spans,materials.wire)
  }
  function update(track,d,center,radius,ground) {
    clear()
    const mapped = mappedRoadside(data.features,track,center,radius,ground)
    const inferred = inferredRoadside(track,d,radius,ground,mapped.rails)
    const inside = (p,margin=0) => Math.hypot(p.x-center.x,p.z-center.z)<=radius+margin
    const rails = [...mapped.rails,...inferred.rails].filter(rail => inside(rail.a) || inside(rail.b))
    const poles = inferred.poles.filter(p => inside(p))
    instances(shapes.rail,materials.rail,rails,(rail,o) => {
      const a = new T.Vector3(rail.a.x,rail.a.y+.8,rail.a.z)
      const b = new T.Vector3(rail.b.x,rail.b.y+.8,rail.b.z)
      const delta = b.clone().sub(a)
      o.position.copy(a).add(b).multiplyScalar(.5)
      o.quaternion.setFromUnitVectors(unitY,delta.clone().normalize())
      o.scale.y = delta.length()
    })
    instances(shapes.post,materials.post,rails,(rail,o) => {
      o.position.set(rail.a.x,rail.a.y+.45,rail.a.z)
      o.scale.y = .9
    })
    instances(shapes.pole,materials.pole,poles,(p,o) => {
      o.position.set(p.x,p.y+.75,p.z)
      o.scale.y = 1.5
    })
    instances(shapes.pole,materials.tip,poles,(p,o) => {
      o.position.set(p.x,p.y+1.4,p.z)
      o.scale.set(1.25,.25,1.25)
    })
    instances(shapes.post,materials.post,mapped.signs,(p,o) => {
      o.position.set(p.x,p.y+1,p.z)
      o.scale.y = 2
    })
    instances(shapes.sign,materials.sign,mapped.signs,(p,o) => {
      const nearest = track.path.reduce((best,q) =>
        (q.x-p.x)**2+(q.z-p.z)**2 < (best.x-p.x)**2+(best.z-p.z)**2 ? q : best,track.path[0])
      o.position.set(p.x,p.y+1.9,p.z)
      o.rotation.y = Math.atan2(nearest.x-p.x,nearest.z-p.z)
    })
    const chevrons = inferred.signs.filter(s => s.kind==='chevron' && inside(s))
    const curves = inferred.signs.filter(s => s.kind==='curve' && inside(s))
    instances(box,materials.timber,chevrons,(s,o) => {
      o.position.set(s.x,s.y+.65,s.z)
      o.rotation.y = s.yaw
      o.scale.set(.12,1.3,.1)
    })
    instances(shapes.board,materials.chevron,chevrons,(s,o) => {
      o.position.set(s.x,s.y+1.15,s.z)
      o.rotation.y = s.yaw
      o.translateZ(.06)
      o.scale.set(s.flip ? -.6 : .6,.75,1)
    })
    instances(shapes.post,materials.steel,curves,(s,o) => {
      o.position.set(s.x,s.y+1,s.z)
      o.scale.set(.6,2,.6)
    })
    instances(shapes.board,materials.curve,curves,(s,o) => {
      o.position.set(s.x,s.y+2.05,s.z)
      o.rotation.set(0,s.yaw,Math.PI/4,'YXZ')
      o.translateZ(.04)
      o.scale.set(s.flip ? -.62 : .62,.62,1)
    })
    const fence = inferred.fence.filter(f => inside(f.a) || inside(f.b))
    instances(box,materials.concrete,fence,(f,o) => {
      const dx = f.b.x-f.a.x, dz = f.b.z-f.a.z
      o.position.set((f.a.x+f.b.x)/2,(f.a.y+f.b.y)/2+.4,(f.a.z+f.b.z)/2)
      o.rotation.y = Math.atan2(dx,dz)
      o.scale.set(.6,.8,Math.hypot(dx,dz)+.05)
    })
    instances(shapes.mast,materials.steel,fence,(f,o) => {
      o.position.set(f.a.x,f.a.y+.8,f.a.z)
      o.scale.set(.09,2.6,.09)
    })
    instances(shapes.panel,materials.mesh,fence,(f,o) => {
      const dx = f.b.x-f.a.x, dz = f.b.z-f.a.z, length = Math.hypot(dx,dz)
      o.position.set((f.a.x+f.b.x)/2,(f.a.y+f.b.y)/2+2.05,(f.a.z+f.b.z)/2)
      o.rotation.y = Math.atan2(dx,dz)-Math.PI/2
      o.scale.set(length,2.5,1)
    })
    fenceMap.repeat.set(10,6)
    detail.set(roadsideDetail(track,d,radius,ground,center))
    lifts(mapped.lines.filter(l => l.kind==='aerialway'),inside)
    power(mapped.lines.filter(l => l.kind==='power'),mapped.poles,inside)
  }
  return {group,update,clear,focus:detail.focus,detailStats:() => detail.stats}
}
