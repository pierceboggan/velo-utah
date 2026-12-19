import * as T from 'three'
import {mappedRoadside,inferredRoadside} from './roadside-placement.js'

const assets = import.meta.glob('./roadside.json',{eager:true,import:'default'})
const data = assets['./roadside.json']
if (!data) console.warn('OSM roadside data is missing; run node scripts/capture-roadside.js to capture it.')

export function roadside() {
  const group = new T.Group()
  const shapes = {
    rail:new T.BoxGeometry(.16,1,.25),
    post:new T.BoxGeometry(.11,1,.11),
    pole:new T.CylinderGeometry(.025,.025,1,6),
    sign:new T.BoxGeometry(.65,.65,.04)
  }
  const materials = {
    rail:new T.MeshStandardMaterial({color:0x9ca3a4,metalness:.65,roughness:.5}),
    post:new T.MeshStandardMaterial({color:0x777b79,roughness:.85}),
    pole:new T.MeshStandardMaterial({color:0xe9e7d8,roughness:.8}),
    tip:new T.MeshStandardMaterial({color:0xff6a00,roughness:.75}),
    sign:new T.MeshStandardMaterial({color:0xb6b8ad,metalness:.35,roughness:.7})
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
    group.add(mesh)
  }
  function update(track,d,center,radius,ground) {
    for (const mesh of [...group.children]) {
      group.remove(mesh)
      mesh.dispose()
    }
    const mapped = mappedRoadside(data?.features ?? [],track,center,radius,ground)
    const inferred = inferredRoadside(track,d,radius,ground,mapped.rails)
    const inside = p => Math.hypot(p.x-center.x,p.z-center.z)<=radius
    const rails = [...mapped.rails,...inferred.rails].filter(rail => inside(rail.a) || inside(rail.b))
    const poles = inferred.poles.filter(inside)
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
  }
  return {group,update}
}
