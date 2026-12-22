import test from 'node:test'
import assert from 'node:assert/strict'
import {birdHabitat,defaultSoundSettings,rideMix,soundSettings} from './ride-audio-mix.js'
import {canopySound,roadSound} from './ride-audio-scene.js'
import {course,routes} from './ride.js'

const state = {speed:10,cadence:70,watts:170,surface:'asphalt',aspen:.5,conifer:.5,accent:0}
const mix = (changes,options = defaultSoundSettings) => rideMix({...state,...changes},options)

test('motion, cadence and coasting drive separate bicycle layers', () => {
  const slow = mix({speed:4,cadence:40}), fast = mix({speed:16,cadence:100}), stopped = mix({speed:0,cadence:0})
  assert.ok(fast.wind>slow.wind && fast.windHz>slow.windHz && fast.tire>slow.tire)
  assert.ok(fast.chain>slow.chain && fast.chainRate>slow.chainRate)
  assert.equal(stopped.wind+stopped.tire+stopped.chain+stopped.hub,0)
  const coast = mix({cadence:0,watts:0})
  assert.ok(coast.hub>0 && mix({speed:18,cadence:0}).hubRate>coast.hubRate)
  assert.equal(coast.chain,0)
  assert.equal(fast.hub,0)
  assert.ok(mix({cadence:undefined,watts:0}).hub>0)
  assert.ok(mix({cadence:undefined}).chain>0)
})

test('road profiles change both spectral character and texture level', () => {
  const asphalt = mix({}), chipseal = mix({surface:'chipseal'}), gravel = mix({surface:'gravel'})
  assert.ok(asphalt.grit<chipseal.grit && chipseal.grit<gravel.grit)
  assert.ok(asphalt.tireHz<chipseal.tireHz && chipseal.tireHz<gravel.tireHz)
  assert.equal(mix({surface:'gravel',speed:0}).grit,0)
})

test('short accents duck the bed within a bound and respect the ambience balance', () => {
  const normal = mix({}), ducked = mix({accent:1}), bikeOnly = soundSettings({balance:0,volume:1})
  assert.ok(ducked.wind<normal.wind && ducked.wind>=normal.wind*.6)
  assert.ok(ducked.tire<normal.tire && ducked.aspen<normal.aspen)
  assert.equal(ducked.chain,normal.chain)
  assert.equal(mix({accent:1},bikeOnly).tire,normal.tire)
  assert.equal(mix({},bikeOnly).ambience,0)
  assert.equal(mix({},soundSettings({balance:1})).bike,0)
  assert.ok(mix({},bikeOnly).master<1)
  assert.equal(mix({},soundSettings({volume:1,muted:true})).master,0)
  assert.deepEqual(soundSettings({volume:4,balance:-1,muted:'false'}),{volume:1,balance:0,muted:false})
})

test('tree species pan independently and elevation and lighting change bird activity', () => {
  const point = {x:0,z:0}, forward = {x:1,z:0}
  const crowns = [{x:0,z:10,kind:1},{x:0,z:-10,kind:0},{x:0,z:6,kind:2},{x:0,z:90,kind:1}]
  const canopy = canopySound(point,forward,crowns)
  assert.ok(canopy.aspen>0 && canopy.aspenPan>0)
  assert.ok(canopy.conifer>0 && canopy.coniferPan<0)
  assert.deepEqual(canopy,canopySound(point,forward,crowns.slice(0,2)))
  assert.ok(canopySound(point,forward,[...crowns,crowns[0]]).aspen>canopy.aspen)
  assert.ok(birdHabitat(2200,'dawn',.5).activity>birdHabitat(2200,'dusk',.5).activity)
  assert.ok(birdHabitat(2200,'dawn',.5).activity>birdHabitat(2980,'dawn',.5).activity)
  assert.ok(birdHabitat(2980,'dawn',.5).pitch>birdHabitat(2200,'dawn',.5).pitch)
})

test('the route hears its surface and nearby highways without taking cross street surfaces', () => {
  const guardsman = course(routes[0].points), sound = roadSound(guardsman)
  assert.equal(sound(guardsman.at(900),{x:0,z:1}).surface,'asphalt')
  const d = 10000, a = guardsman.at(d-5), b = guardsman.at(d+5), length = Math.hypot(b.x-a.x,b.z-a.z)
  assert.equal(sound(guardsman.at(d),{x:(b.x-a.x)/length,z:(b.z-a.z)/length}).surface,'chipseal')
  assert.equal(sound(guardsman.at(d),{x:0,z:1}).highway,undefined)

  const track = {project:(x,z) => ({x,z})}
  const road = (surface,geometry,ref) => ({kinds:['road'],tags:{surface,ref},geometry})
  const nearby = roadSound(track,[road('fine_gravel',[[0,0],[100,0]]),
    road('asphalt',[[30,-10],[30,10]],'UT 224')])
  assert.equal(nearby({x:30,z:2},{x:1,z:0}).surface,'gravel')
  assert.equal(nearby({x:30,z:2},{x:1,z:0}).highway.distance,0)
  assert.equal(nearby({x:300,z:2},{x:1,z:0}).highway,undefined)
})

test('bundled traffic geometry covers Park City sections of 224, 40 and 248', () => {
  const kamas = course(routes[2].points), sound = roadSound(kamas)
  for (const [lon,lat] of [[-111.5159,40.66905],[-111.4602,40.6736],[-111.4978,40.6652]]) {
    const {highway} = sound(kamas.project(lon,lat),{x:1,z:0})
    assert.ok(highway?.distance<15,`Missing highway near ${lon}, ${lat}`)
  }
})
