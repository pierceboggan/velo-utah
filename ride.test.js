import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,course,draftFactor,routes,smoothReading} from './ride.js'
import {bikeData,heartData,simulation,controller} from './devices.js'
import {parkCityTerrain} from './terrain.js'

test('the offline climbs follow the same road to Empire and end at the paved passes', () => {
  const [guardsman,empire] = routes.map(r => r.points)
  assert.deepEqual(guardsman.slice(0,empire.length),empire)
  for (const [points,length,height] of [[empire,7470,2724.75],[guardsman,11643.21,2964.25]]) {
    const track = course(points)
    assert.ok(Math.abs(track.length-length)<5)
    assert.equal(track.at(track.length).y,height)
  }
})

test('terrain is aligned to geographic coordinates from either climb origin', () => {
  for (const route of routes.slice(0,2)) {
    const track = course(route.points)
    const terrain = parkCityTerrain(track)
    const sample = (lon,lat) => {
      const {x,z} = track.project(lon,lat)
      return terrain(x,z)
    }
    assert.equal(sample(-111.55,40.60),2956)
    assert.equal(sample(-111.50,40.64),2347)
    assert.ok(Math.abs(sample(-111.525,40.615)-2737.5)<.001)
    assert.equal(sample(-111.49,40.615),undefined)
  }
})

test('power, grade and mass affect motion, including downhill coasting', () => {
  function speed(power,rise,kg=75) {
    const ride = {time:0,distance:0,speed:0}
    advance(ride,course([[0,0,100],[0,.01,100+rise]]),power,kg,60)
    return ride.speed
  }
  const flat = speed(200,0)
  assert.ok(flat > 9 && flat < 10)
  assert.ok(speed(300,0) > flat)
  assert.ok(speed(200,80) < flat)
  assert.ok(speed(200,80,95) < speed(200,80))
  assert.ok(speed(0,-80) > flat)
  assert.equal(speed(0,80),0)
})

test('a nearby pace partner reduces aerodynamic drag only while ahead', () => {
  assert.equal(draftFactor(-1),0)
  assert.equal(draftFactor(0),0)
  assert.equal(draftFactor(30),0)
  assert.ok(draftFactor(10)>draftFactor(25))
  assert.ok(draftFactor(10)<.3)

  const track = course([[0,0,100],[0,.1,100]])
  const sheltered = {time:0,distance:0,speed:0}
  const exposed = {...sheltered}
  advance(sheltered,track,200,75,60,draftFactor(10))
  advance(exposed,track,200,75,60)
  assert.ok(sheltered.speed>exposed.speed)
})

test('cadence smoothing filters sensor jumps and clears missing readings', () => {
  const filtered = smoothReading(80,120,.1)
  assert.ok(filtered>80 && filtered<120)
  let settled = filtered
  for (let i=0;i<20;i++) settled = smoothReading(settled,120,.1)
  assert.ok(settled>filtered && settled<120)
  assert.equal(smoothReading(undefined,90,.1),90)
  assert.equal(smoothReading(90,undefined,.1),undefined)
})

test('Kamas Loop closes at Kearns without the eastern mountain detour', () => {
  const loop = course(routes.find(r => r.name === 'Kamas Loop').points)
  assert.ok(Math.abs(loop.length-54744.45)<5)
  const mainStreet = loop.project(-111.280799,40.645261)
  assert.ok(loop.path.some(p => Math.hypot(p.x-mainStreet.x,p.z-mainStreet.z)<10))
  assert.ok(loop.path.every(p => p.x < mainStreet.x+20))
  assert.equal(loop.at(loop.length).x,0)
  assert.equal(loop.at(loop.length).z,0)
})

test('Park City Town Loop follows Canyons, Old Ranch, Trailside and the US-40 frontage in order', () => {
  const {points,summit} = routes.find(r => r.name === 'Park City Town Loop')
  const loop = course(points)
  assert.ok(!summit)
  assert.deepEqual(points.at(-1),points[0])
  assert.ok(Math.abs(loop.length-24815)<20)

  let after = -1
  for (const [lon,lat] of [
    [-111.54406,40.68770], // Canyons Village access
    [-111.54208,40.69407], // West Old Ranch Road
    [-111.51577,40.71917], // Trailside Drive
    [-111.48236,40.71614], // US-40 frontage road by Home Depot
    [-111.46124,40.68358], // Quinn's Junction
    [-111.50087,40.66300] // Kearns Boulevard westbound
  ]) {
    const {x,z} = loop.project(lon,lat)
    const next = loop.path.findIndex((p,i) => i>after && Math.hypot(p.x-x,p.z-z)<15)
    assert.ok(next>after,`Expected ${lon}, ${lat} after sample ${after}`)
    after = next
  }
})

test('routes preserve summit and gain; ride ends exactly at finish', () => {
  const track = course([[0,0,100],[0,.001,110],[0,.002,100]])
  assert.ok(track.gain > 8 && track.gain <= 10)
  assert.equal(track.at(track.length).y,100)
  const ride = {time:0,distance:0,speed:0}
  advance(ride,track,250,75,300)
  assert.equal(ride.distance,track.length)
  assert.ok(ride.time < 300)
  assert.throws(() => course([[1,2,3],[2,3]]),/elevation/)
})

test('course rejects missing, invalid, too short, and too long tracks', () => {
  for (const points of [undefined,[]]) assert.throws(() => course(points),/No route points/)
  for (const point of [[0,91,100],[181,0,100],[0,0,NaN],[0,0,-501],[0,0,9001]])
    assert.throws(() => course([[0,0,100],point]),/coordinates and elevation/)
  for (const points of [
    [[0,0,100]],
    [[0,0,100],[0,.0001,100]],
    [[0,0,100],[0,5,100]]
  ]) assert.throws(() => course(points),/between 100 m and 500 km/)
})

test('duplicate GPS points do not change the course or introduce non-finite samples', () => {
  const points = [[-111.5,40.6,2000],[-111.5,40.61,2050]]
  const original = course(points)
  const duplicated = course([points[0],points[0],points[1],points[1]])
  assert.equal(duplicated.length,original.length)
  assert.deepEqual(duplicated.path,original.path)
  assert.ok(duplicated.path.every(point => Object.values(point).every(Number.isFinite)))
  assert.ok(Math.abs(duplicated.grade(0)-100*50/original.length)<.001)
  assert.ok(Math.abs(duplicated.grade(original.length)-100*50/original.length)<.001)
})

test('physics substeps preserve elapsed time and leave completed rides unchanged', () => {
  const track = course([[0,0,100],[0,.01,100]])
  const together = {time:0,distance:0,speed:0}
  const split = {...together}
  advance(together,track,200,75,10)
  for (let i=0;i<100;i++) advance(split,track,200,75,.1)
  assert.ok(Math.abs(together.distance-split.distance)<1e-8)
  assert.ok(Math.abs(together.speed-split.speed)<1e-8)
  assert.ok(Math.abs(together.time-10)<1e-10)
  const finished = {time:100,distance:track.length,speed:3}
  advance(finished,track,200,75,5)
  assert.deepEqual(finished,{time:100,distance:track.length,speed:3})
})

const view = bytes => new DataView(Uint8Array.from(bytes).buffer)
test('FTMS optional fields and heart rate widths', () => {
  assert.deepEqual(bikeData(view([126,0,10,0,2,0,171,0,5,0,1,2,3,4,5,44,1])),{cadence:85.5,power:300})
  assert.deepEqual(bikeData(view([65,0,255,255])),{power:0})
  assert.deepEqual(bikeData(view([4,0,0,0,120,0])),{cadence:60})
  assert.equal(heartData(view([0,156])),156)
  assert.equal(heartData(view([1,12,1])),268)
})

test('trainer control waits for acceptance, limits grades and returns to flat in order', async () => {
  const point = new EventTarget()
  const sent = []
  point.startNotifications = async () => {}
  point.writeValueWithResponse = async bytes => {
    sent.push([...bytes])
    point.value = view([128,bytes[0],1])
    point.dispatchEvent(new Event('characteristicvaluechanged'))
  }
  const grade = await controller(point)
  await Promise.all([grade(15),grade(0)])
  assert.deepEqual(sent,[[0],[7],[17,0,0,232,3,40,51],[17,0,0,0,0,40,51]])
  assert.equal(new DataView(simulation(-9).buffer).getInt16(3,true),-500)
  point.writeValueWithResponse = async () => {
    point.value = view([128,0,5])
    point.dispatchEvent(new Event('characteristicvaluechanged'))
  }
  await assert.rejects(controller(point),/FTMS 5/)
})
