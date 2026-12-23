import {test} from 'node:test'
import assert from 'node:assert/strict'
import {roadsideDetail,lodSplit,detailKinds} from './roadside-detail-placement.js'
import {roadsideDetailMeshes} from './roadside-detail.js'
import {roadHalfWidth} from './road-profile.js'

const track = {length:2000,at:d => ({x:d,y:1800+d*.05,z:0})}
const ground = (x,z) => 1800+x*.05
const center = {x:600,z:0}
const build = (d=600,radius=150) => roadsideDetail(track,d,radius,ground,center)

test('placement is deterministic and independent of where the ring is centred',() => {
  assert.deepEqual(build(),build())
  const key = item => `${item.kind}:${item.x.toFixed(3)}:${item.z.toFixed(3)}`
  const shifted = roadsideDetail(track,640,150,ground,{x:640,z:0})
  const overlap = new Set(shifted.filter(i => i.x>500 && i.x<700 && i.kind!=='rail').map(key))
  const original = new Set(build().filter(i => i.x>500 && i.x<700 && i.kind!=='rail').map(key))
  assert.ok(original.size>20)
  for (const k of overlap) assert.ok(original.has(k),k)
})

test('items stay inside the ring, off the road and on the ground',() => {
  const items = build()
  assert.ok(items.length>100)
  assert.ok(new Set(items.map(i => i.kind)).size>=5)
  for (const i of items) {
    assert.ok(detailKinds.includes(i.kind))
    assert.ok(Math.hypot(i.x-center.x,i.z-center.z)<=150.001)
    assert.equal(i.y,ground(i.x,i.z) ?? i.y)
    if (i.kind!=='rail') assert.ok(Math.abs(i.z)>=roadHalfWidth(i.y)+1.1,`${i.kind} at z=${i.z}`)
  }
})

test('placement skips ground that is not loaded',() => {
  assert.equal(roadsideDetail(track,600,150,() => undefined,center).length,0)
})

test('distance markers appear every 500 m',() => {
  const markers = roadsideDetail(track,1000,150,ground,{x:1000,z:0}).filter(i => i.kind==='marker')
  assert.equal(markers.length,1)
  assert.ok(Math.abs(markers[0].x-1000)<1)
})

test('lod split sends close items to the detailed mesh and culls the far ones',() => {
  const items = [10,40,60,120,400].map(x => ({x,z:0}))
  const {near,far} = lodSplit(items,0,0,45,150)
  assert.deepEqual(near.map(i => i.x),[10,40])
  assert.deepEqual(far.map(i => i.x),[60,120])
})

test('meshes use few instanced draws, swap LOD with distance and release on clear',() => {
  const detail = roadsideDetailMeshes()
  detail.set(build())
  detail.focus(600,0)
  const meshes = detail.group.children
  const drawn = meshes.filter(m => m.visible)
  assert.ok(drawn.length<=2*detailKinds.length)
  const near = meshes.find(m => m.name==='shrub-near'), far = meshes.find(m => m.name==='shrub-far')
  assert.ok(near.count>0 && far.count>0)
  assert.ok(near.geometry.attributes.position.count>far.geometry.attributes.position.count)
  const nearCount = near.count
  detail.focus(603,0)
  assert.equal(near.count,nearCount)
  detail.focus(520,0)
  assert.notEqual(near.count,nearCount)
  detail.clear()
  assert.ok(detail.group.children.every(m => !m.visible))
})
