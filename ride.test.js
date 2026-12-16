import test from 'node:test'
import assert from 'node:assert/strict'
import {advance,course,routes} from './ride.js'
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

test('Kamas Loop closes at Kearns without the eastern mountain detour', () => {
  const loop = course(routes.find(r => r.name === 'Kamas Loop').points)
  assert.ok(Math.abs(loop.length-54744.45)<5)
  const mainStreet = loop.project(-111.280799,40.645261)
  assert.ok(loop.path.some(p => Math.hypot(p.x-mainStreet.x,p.z-mainStreet.z)<10))
  assert.ok(loop.path.every(p => p.x < mainStreet.x+20))
  assert.equal(loop.at(loop.length).x,0)
  assert.equal(loop.at(loop.length).z,0)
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
