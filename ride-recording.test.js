import test from 'node:test'
import assert from 'node:assert/strict'
import {routeKeyForPoints} from './route-identity.js'
import {loadRideState,saveCheckpoint,discardCheckpoint,finishRide,readLastCompletedTrace} from './ride-recording.js'
import {createCompanions} from './companions.js'
import {course} from './ride.js'

function storage() {
  const entries = new Map()
  globalThis.localStorage = {
    getItem:key => entries.get(key) ?? null,
    setItem:(key,value) => entries.set(key,value)
  }
}

const points = [[-111.5,40.6,2000],[-111.5,40.61,2050]]
const activity = () => ({
  routeKey:routeKeyForPoints(points),points,
  samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:10,distanceMeters:100}],
  events:[]
})

test('route identity is stable for the original points and changes with elevation', () => {
  assert.equal(routeKeyForPoints(points),routeKeyForPoints(structuredClone(points)))
  assert.match(routeKeyForPoints(points),/^route-v1-/)
  assert.notEqual(routeKeyForPoints(points),routeKeyForPoints([points[0],[-111.5,40.61,2051]]))
})

test('checkpoint, discard, partial end and completed traces have distinct effects', async () => {
  storage()
  const ride = activity()
  saveCheckpoint(ride)
  assert.deepEqual(loadRideState().checkpoint,ride)
  discardCheckpoint()
  assert.equal(loadRideState().checkpoint,null)
  saveCheckpoint(ride)
  finishRide(ride,false)
  assert.equal(loadRideState().checkpoint,null)
  assert.deepEqual(loadRideState().latest,ride)
  assert.equal(await readLastCompletedTrace(ride.routeKey),null)
  finishRide(ride,true)
  assert.deepEqual(await readLastCompletedTrace(ride.routeKey),ride.samples)
  assert.equal(await readLastCompletedTrace('different'),null)
})

test('storage errors and recording limits surface without discarding the previous checkpoint', () => {
  storage()
  const ride = activity()
  saveCheckpoint(ride)
  assert.throws(() => saveCheckpoint({...ride,samples:Array(18001).fill(ride.samples[0])}),/limit/)
  assert.deepEqual(loadRideState().checkpoint,ride)
  globalThis.localStorage.setItem = () => { throw Error('quota exceeded') }
  assert.throws(() => finishRide(ride,true),/quota exceeded/)
  assert.deepEqual(loadRideState().checkpoint,ride)
})

test('completed route recordings are available to the companion replay', async () => {
  storage()
  const track = course(points)
  const ride = activity()
  ride.samples[1].distanceMeters = track.length
  finishRide(ride,true)
  const companions = createCompanions({readLastCompletedTrace})
  assert.equal(await companions.select(points,track.length,routeKeyForPoints(points)),true)
  companions.start({past:true})
  assert.equal(companions.positions(5).past,track.length/2)
})
