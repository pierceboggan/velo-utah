import test from 'node:test'
import assert from 'node:assert/strict'
import {createCompanions,draftSource,draftStrength,groupPower,groupRiders,paceFormationOffset,traceDistance} from './companions.js'
import {advance,course} from './ride.js'

const points = [[0,0,100],[0,.001,110]]
const track = course(points)
const trace = [
  {elapsedSeconds:0,distanceMeters:0},
  {elapsedSeconds:10,distanceMeters:30},
  {elapsedSeconds:20,distanceMeters:track.length}
]

test('playback interpolates samples and stays at start and finish', () => {
  assert.equal(traceDistance(trace,-1),0)
  assert.equal(traceDistance(trace,5),15)
  assert.equal(traceDistance(trace,10),30)
  assert.equal(traceDistance(trace,15),(30+track.length)/2)
  assert.equal(traceDistance(trace,30),track.length)
  assert.equal(traceDistance([...trace.slice(0,2),{elapsedSeconds:10,distanceMeters:40},trace[2]],10),40)
})

test('draft strength is strongest close behind a partner and fades out beyond the wake', () => {
  assert.equal(draftStrength(-1),0)
  assert.equal(draftStrength(0),0)
  assert.equal(draftStrength(.8),0)
  assert.ok(draftStrength(1.4) > 0 && draftStrength(1.4) < 1)
  assert.equal(draftStrength(2),1)
  assert.equal(draftStrength(8),.5)
  assert.equal(draftStrength(14),0)
  assert.equal(draftStrength(NaN),0)
})

test('pace partners move from a side-by-side lane into a safe single-file draft', () => {
  assert.equal(paceFormationOffset(-2),.65)
  assert.equal(paceFormationOffset(0),.65)
  assert.equal(paceFormationOffset(1.5),1.1)
  assert.equal(paceFormationOffset(3),1.55)
  assert.equal(paceFormationOffset(Infinity),.65)
})

test('trace lookup uses the selected route key and handles absent and invalid traces', async () => {
  const keys = []
  const companions = createCompanions({
    routeKeyForPoints: value => value === points ? 'route-a' : 'route-b',
    readLastCompletedTrace: async key => {
      keys.push(key)
      return key === 'route-a' ? trace : null
    }
  })
  assert.equal(await companions.select(points,track.length),true)
  companions.start({past:true})
  assert.equal(companions.positions(5).past,15)
  assert.equal(await companions.select([],track.length),false)
  companions.start({past:true})
  assert.equal(companions.positions(5).past,null)
  assert.deepEqual(keys,['route-a','route-b'])
  const invalid = createCompanions({routeKeyForPoints:() => 'x',readLastCompletedTrace:async () => trace.slice(0,2)})
  await assert.rejects(invalid.select(points,track.length),/invalid/)
  assert.equal(await createCompanions().select(points,track.length),false)
  const keyed = createCompanions({readLastCompletedTrace:async key => key === 'selected-key' ? trace : null})
  assert.equal(await keyed.select(points,track.length,'selected-key'),true)
})

test('a late trace lookup cannot replace the selected route', async () => {
  let resolve
  const companions = createCompanions({
    routeKeyForPoints:value => value,
    readLastCompletedTrace:key => key === 'old' ? new Promise(done => { resolve = done }) : Promise.resolve(null)
  })
  const old = companions.select('old',track.length)
  await Promise.resolve()
  assert.equal(await companions.select('new',track.length),false)
  resolve(trace)
  assert.equal(await old,false)
  companions.start({past:true})
  assert.equal(companions.positions(5).past,null)
})

test('partner follows rider physics on the ride clock and stops at finish', async () => {
  const companions = createCompanions({routeKeyForPoints:() => 'x',readLastCompletedTrace:async () => trace})
  await companions.select(points,track.length)
  companions.start({pace:true,target:2,kg:75,past:true})
  const expected = {distance:0,time:0,speed:0}
  companions.step(track,5)
  advance(expected,track,150,75,5)
  assert.equal(companions.positions(5).pace,expected.distance)
  const paused = companions.positions(5)
  companions.step(track,0)
  assert.deepEqual(companions.positions(5),paused)
  companions.step(track,1000)
  assert.deepEqual(companions.positions(1000),{pace:track.length,past:track.length,group:[],draft:null})
  companions.step(track,20)
  assert.equal(companions.positions(1020).pace,track.length)
  companions.start({})
  assert.deepEqual(companions.positions(0),{pace:null,past:null,group:[],draft:null})
})

test('peloton riders hold varied paces, draft each other and surge smoothly', () => {
  const companions = createCompanions()
  const long = course([[0,0,100],[0,.05,100]])
  companions.start({peloton:true,target:2.5,kg:75})
  const start = companions.positions(0,0).group
  assert.equal(start.length, groupRiders.length)
  assert.ok(new Set(start.map(r => r.lane)).size > 3)
  for (let t = 0; t < 120; t++) companions.step(long,1)
  const after = companions.positions(120,0).group
  const distances = after.map(r => r.distance)
  assert.ok(Math.max(...distances)-Math.min(...distances) > 3)
  assert.ok(after.some(r => r.drafting))
  assert.ok(new Set(after.map(r => r.watts)).size > 3)
  companions.start({})
  assert.deepEqual(companions.positions(0,0).group,[])
})

test('group power changes gradually', () => {
  const rider = groupRiders[0]
  for (let t = 0; t < 100; t++)
    assert.ok(Math.abs(groupPower(rider,200,t+1)-groupPower(rider,200,t)) < 4)
})

test('draft source picks the nearest rider ahead and reports drag savings', () => {
  const near = draftSource(100,[{id:'far',distance:125},{id:'near',distance:103},{id:'behind',distance:95}])
  assert.equal(near.id,'near')
  assert.equal(near.gap,3)
  assert.ok(near.factor > 0 && near.factor <= .3)
  assert.equal(draftSource(100,[{id:'behind',distance:99},{id:'far',distance:140}]),null)
})

test('the rider drafts a pace partner through the shared draft source', () => {
  const companions = createCompanions()
  companions.start({pace:true,target:3,kg:75})
  companions.step(track,0)
  const positions = companions.positions(0,-5)
  assert.equal(positions.draft.id,'Pace partner')
})
