import test from 'node:test'
import assert from 'node:assert/strict'
import {IDBFactory} from 'fake-indexeddb'
import {routeKeyForPoints} from './route-identity.js'
import {createCompanions} from './companions.js'
import {course} from './ride.js'

const legacyKey = 'velo-utah:ride-recording:v1'
let session = 0
const reopen = () => import(`./ride-recording.js?session=${++session}`)

function storage() {
  const entries = new Map()
  globalThis.indexedDB = new IDBFactory()
  globalThis.localStorage = {
    getItem:key => entries.get(key) ?? null,
    setItem:(key,value) => entries.set(key,value),
    removeItem:key => entries.delete(key)
  }
  return reopen()
}

const points = [[-111.5,40.6,2000],[-111.5,40.61,2050]]
const activity = () => ({
  routeKey:routeKeyForPoints(points),points,startedAt:1,
  samples:[{elapsedSeconds:0,distanceMeters:0},{elapsedSeconds:10,distanceMeters:100}],
  events:[]
})

test('route identity is stable for the original points and changes with elevation', () => {
  assert.equal(routeKeyForPoints(points),routeKeyForPoints(structuredClone(points)))
  assert.match(routeKeyForPoints(points),/^route-v1-/)
  assert.notEqual(routeKeyForPoints(points),routeKeyForPoints([points[0],[-111.5,40.61,2051]]))
})

test('checkpoint, discard, partial end and completed traces have distinct effects', async () => {
  const {loadRideState,saveCheckpoint,discardCheckpoint,finishRide,readLastCompletedTrace} = await storage()
  const ride = activity()
  await saveCheckpoint(ride)
  assert.deepEqual((await loadRideState()).checkpoint,ride)
  await discardCheckpoint()
  assert.equal((await loadRideState()).checkpoint,null)
  await saveCheckpoint(ride)
  await finishRide(ride,false)
  assert.equal((await loadRideState()).checkpoint,null)
  assert.deepEqual((await loadRideState()).latest,ride)
  assert.equal(await readLastCompletedTrace(ride.routeKey),null)
  await finishRide(ride,true)
  assert.deepEqual(await readLastCompletedTrace(ride.routeKey),ride.samples)
  assert.equal(await readLastCompletedTrace('different'),null)
})

test('checkpoint writes append bounded chunks and restore in order on a new connection', async () => {
  const {saveCheckpoint} = await storage()
  const ride = activity()
  ride.samples = Array.from({length:600},(_,i) => ({elapsedSeconds:i*5,distanceMeters:i}))
  const first = saveCheckpoint(ride)
  ride.samples.push({elapsedSeconds:3000,distanceMeters:600})
  ride.events.push({timestamp:3000,type:'stop'})
  await Promise.all([first,saveCheckpoint(ride),saveCheckpoint(ride)])

  const {loadRideState} = await reopen()
  assert.deepEqual((await loadRideState()).checkpoint,ride)
  const chunks = await new Promise((resolve,reject) => {
    const request = indexedDB.open('velo-utah:ride-recording')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const read = db.transaction('checkpoint-chunks').objectStore('checkpoint-chunks').getAll()
      read.onsuccess = () => { db.close(); resolve(read.result) }
      read.onerror = () => { db.close(); reject(read.error) }
    }
  })
  assert.deepEqual(chunks.map(chunk => chunk.samples.length),[256,256,88,1])
  assert.deepEqual(chunks.map(chunk => chunk.events.length),[0,0,0,1])
})

test('legacy checkpoint, latest ride and route traces migrate once', async () => {
  const {loadRideState,discardCheckpoint,readLastCompletedTrace} = await storage()
  const ride = activity()
  const old = {checkpoint:ride,latest:{...ride,startedAt:0},traces:[{routeKey:ride.routeKey,trace:ride.samples}]}
  localStorage.setItem(legacyKey,JSON.stringify(old))
  assert.deepEqual(await loadRideState(),old)
  assert.equal(localStorage.getItem(legacyKey),null)
  assert.deepEqual(await readLastCompletedTrace(ride.routeKey),ride.samples)
  await discardCheckpoint()

  localStorage.setItem(legacyKey,JSON.stringify(old))
  const {loadRideState:loadAgain} = await reopen()
  assert.deepEqual(await loadAgain(),{...old,checkpoint:null})
})

test('failed migration keeps the legacy data and allows a retry', async () => {
  const {loadRideState} = await storage()
  const old = {checkpoint:activity(),latest:null,traces:[]}
  const invalid = JSON.stringify({...old,checkpoint:{...old.checkpoint,events:null}})
  localStorage.setItem(legacyKey,invalid)
  await assert.rejects(loadRideState(),/Saved ride checkpoint is invalid/)
  assert.equal(localStorage.getItem(legacyKey),invalid)
  localStorage.setItem(legacyKey,JSON.stringify(old))
  assert.deepEqual(await loadRideState(),old)
})

test('failed writes and recording limits leave the previous checkpoint intact', async () => {
  const {loadRideState,saveCheckpoint,finishRide} = await storage()
  const ride = activity()
  await saveCheckpoint(ride)
  await assert.rejects(saveCheckpoint({...ride,samples:Array(18001).fill(ride.samples[0])}),/limit/)
  await assert.rejects(finishRide({...ride,invalid:() => {}},true),{name:'DataCloneError'})
  assert.deepEqual(await loadRideState(),{checkpoint:ride,latest:null,traces:[]})
})

test('completed route recordings are available to the companion replay', async () => {
  const {finishRide,readLastCompletedTrace} = await storage()
  const track = course(points)
  const ride = activity()
  ride.samples[1].distanceMeters = track.length
  await finishRide(ride,true)
  const companions = createCompanions({readLastCompletedTrace})
  assert.equal(await companions.select(points,track.length,routeKeyForPoints(points)),true)
  companions.start({past:true})
  assert.equal(companions.positions(5).past,track.length/2)
})
