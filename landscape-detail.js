import * as T from 'three'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {detailAt} from './landscape-grid.js'
import {tileElevation} from './scenery-grid.js'

const conifer = mergeGeometries([
  new T.ConeGeometry(.21,.70,5).translate(0,.39,0),
  new T.ConeGeometry(.145,.53,5).translate(0,.735,0)
])
const rock = new T.IcosahedronGeometry(.65,0).scale(1,.58,.78).translate(0,.16,0)
const dummy = new T.Object3D(), color = new T.Color()

export function landscapeDetails(tile,parent,size,dense=false) {
  const {west,north,width,depth,heights} = tile
  const {mask} = parent
  const tree = [], stone = []
  const stride = dense ? 2 : 4
  for (let z=stride;z<size-1;z+=stride) for (let x=stride;x<size-1;x+=stride) {
    if (dense && x%4===0 && z%4===0) continue
    const random = Math.imul(x+Math.round(west),0x9e3779b1)^Math.imul(z+Math.round(north),0x85ebca6b)
    const variation = (random&255)/255, turn = ((random>>>8)&255)/255
    const u = (x+(dense ? variation-.5 : 0))/(size-1)
    const v = (z+(dense ? turn-.5 : 0))/(size-1)
    const index = z*size+x
    const px = west+width*u, pz = north+depth*v
    const type = detailAt(mask,(px-parent.west)/parent.width,(pz-parent.north)/parent.depth)
    if (!type) continue
    const y = dense ? tileElevation(heights,u,v) : heights[index]*.1
    if (type===1) tree.push([u,v,y,5+9*variation,random])
    else if (type===2 && (random&3)===0) {
      const dx = (heights[index+1]-heights[index-1])*.05*(size-1)/width
      const dz = (heights[index+size]-heights[index-size])*.05*(size-1)/depth
      if (Math.hypot(dx,dz)>.58) stone.push([u,v,y,1.3+2.7*variation,random])
    }
  }
  const meshes = []
  for (const [entries,shape,tint] of [[tree,conifer,0x293d32],[stone,rock,0x7f7567]]) {
    if (!entries.length) continue
    const material = new T.MeshLambertMaterial({color:tint,fog:false})
    const mesh = new T.InstancedMesh(shape,material,entries.length)
    entries.forEach(([u,v,y,scale,random],i) => {
      dummy.position.set((u-.5)*width,y-.25,(v-.5)*depth)
      dummy.rotation.y = random*.00001
      dummy.scale.setScalar(scale)
      dummy.updateMatrix()
      mesh.setMatrixAt(i,dummy.matrix)
      mesh.setColorAt(i,color.setScalar(.68+.32*((random>>>8)&255)/255))
    })
    meshes.push(mesh)
  }
  return meshes
}
