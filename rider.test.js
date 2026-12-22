import test from 'node:test'
import assert from 'node:assert/strict'
import {advanceCrank,advanceWheel,standingEffort,wheelRadius} from './rider-motion.js'
import {createRider} from './rider.js'
import {qualities} from './quality.js'

const near = (a,b) => assert.ok(Math.abs(a-b) < 1e-10,`${a} should be near ${b}`)

test('crank follows measured RPM across variable frames and stops on zero or missing cadence', () => {
  near(advanceCrank(0,90,.5),1.5*Math.PI)
  near(advanceCrank(advanceCrank(.2,90,.25),90,5/12),.2)
  for (const rpm of [0,undefined,NaN,-1]) near(advanceCrank(1.7,rpm,.2),1.7)
  near(advanceCrank(1.7,125,0),1.7)
})

test('wheels roll with distance independently of the crank; standing requires pedaling power', () => {
  near(advanceWheel(0,Math.PI*wheelRadius),Math.PI)
  near(advanceWheel(1.7,2*Math.PI*wheelRadius),1.7)
  assert.equal(standingEffort(0,10,400),0)
  assert.equal(standingEffort(80,10,0),0)
  assert.equal(standingEffort(80,0,180),0)
  assert.equal(standingEffort(80,7.5,180),.5)
  assert.equal(standingEffort(80,2,430),1)
})

test('saved appearance switches visible meshes and their materials without rebuilding the rider', () => {
  const rider = createRider()
  rider.quality(qualities.medium)
  const visible = () => {
    const meshes = []
    rider.body.traverseVisible(part => { if (part.isMesh) meshes.push(part) })
    return meshes
  }
  const before = visible()
  const previousFrame = before.find(mesh => mesh.material.color.getHexString() === '2e8591')
  rider.appearance({frame:'aero',paint:'#a047c8',wheels:'deep',jersey:'#11aa77',pattern:'solid'})
  const after = visible()
  assert.ok(after.some(mesh => mesh.material.color.getHexString() === 'a047c8'))
  assert.ok(after.some(mesh => mesh.material.color.getHexString() === '11aa77'))
  assert.ok(!after.includes(previousFrame))
  assert.ok(after.some(mesh => !before.includes(mesh) && mesh.material.color.getHexString() === '27303b'))
  assert.ok(after.some(mesh => before.includes(mesh)))
  const triangles = () => visible().reduce((sum,mesh) => sum+mesh.geometry.index.count/3,0)
  const medium = triangles()
  rider.quality(qualities.low)
  assert.ok(triangles() < medium)
  rider.quality(qualities.high)
  assert.ok(triangles() > medium)
})

test('cornering banks the bike and translucent companion riders do not cast shadows', () => {
  const rider = createRider()
  rider.pose(0,0,0,0,0,0,0)
  const bike = rider.body.children[0]
  near(bike.rotation.z,0)
  rider.pose(0,0,0,0,.5,0,8)
  assert.ok(bike.rotation.z < 0)
  const companion = createRider({opacity:.52})
  let transparentMesh
  companion.body.traverse(part => {
    if (part.isMesh && part.material.opacity < 1) transparentMesh = part
  })
  assert.ok(transparentMesh)
  assert.equal(transparentMesh.castShadow,false)
})
