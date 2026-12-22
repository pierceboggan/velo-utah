import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tileStream,tileWindow} from './lidar-stream.js'
import {tileMeters} from './lidar-grid.js'

const R = 6378137
const course = {
  length:4000,at:d => ({x:d,z:0}),
  unproject:(x,z) => ({lon:x/R*180/Math.PI,lat:(2*Math.atan(Math.exp(z/R))-Math.PI/2)*180/Math.PI})
}
const files = new Map()
for (let x=-4;x<40;x++) for (let y=-4;y<4;y++) files.set(`${x}_${y}`,`${x}_${y}`)
const tick = () => new Promise(resolve => setImmediate(resolve))

test('route-ahead windows prioritize the rider and bound retained tiles',() => {
  const {wanted,current} = tileWindow(course,0,files)
  const entries = [...wanted.keys()]
  assert.ok(wanted.size<=256)
  assert.ok(entries.slice(0,current.size).every(key => current.has(key)))
  assert.ok(wanted.has('6_0'))
  assert.ok(!current.has('6_0'))
  const end = tileWindow(course,course.length,files)
  assert.ok([...end.wanted.values()].every(tile => (tile.tx+.5)*tileMeters>course.length-500))
})

test('stream limits requests, caches ahead and aborts stale loads on jumps',async () => {
  const requests = [], changes = []
  const stream = tileStream(files,(url,signal) => new Promise((resolve,reject) => {
    requests.push({url,signal,resolve})
    signal.addEventListener('abort',() => reject(Error('aborted')),{once:true})
  }),relevant => changes.push(relevant))
  try {
    stream.update(course,0)
    assert.equal(requests.length,4)
    requests[0].resolve({ground:[]})
    await tick()
    assert.equal(requests.length,5)
    assert.deepEqual(changes,[true])
    stream.update(course,3000)
    assert.ok(requests.slice(1,5).every(request => request.signal.aborted))
    await tick()
    assert.ok(stream.tiles.size<=256)
    assert.ok(!stream.tiles.has(requests[0].url))
    const recent = requests.at(-1)
    stream.clear()
    recent.resolve({ground:[]})
    await tick()
    assert.equal(stream.tiles.size,0)
    assert.deepEqual(changes,[true])
  } finally { stream.clear() }
})

test('prefetched tiles remain cached when the rider reaches them',async () => {
  const requests = []
  const stream = tileStream(files,async url => { requests.push(url); return {ground:[]} },() => {})
  try {
    stream.update(course,0)
    await tick()
    assert.ok(stream.tiles.get('6_0').data)
    const count = requests.filter(key => key==='6_0').length
    stream.update(course,800)
    await tick()
    assert.equal(requests.filter(key => key==='6_0').length,count)
    assert.ok(stream.tiles.get('6_0').data)
    stream.update({...course},800)
    await tick()
    assert.equal(requests.filter(key => key==='6_0').length,count+1)
  } finally { stream.clear() }
})

test('failed tiles report errors and stop after bounded retries',async t => {
  t.mock.timers.enable({apis:['setTimeout','Date']})
  const warnings = t.mock.method(console,'warn',() => {})
  let attempts = 0
  const stream = tileStream(new Map([['0_0','tile']]),async () => {
    attempts++
    throw Error('unavailable')
  },() => assert.fail('failed tiles must not report readiness'))
  try {
    stream.update(course,0)
    await tick()
    t.mock.timers.tick(1000)
    await tick()
    t.mock.timers.tick(2000)
    await tick()
    t.mock.timers.tick(10000)
    await tick()
    assert.equal(attempts,3)
    assert.equal(warnings.mock.callCount(),3)
    assert.equal(stream.tiles.get('0_0').data,undefined)
    stream.clear()
    t.mock.timers.tick(10000)
    await tick()
    assert.equal(attempts,3)
  } finally { stream.clear() }
})
