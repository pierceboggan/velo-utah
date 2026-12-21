import {strict as assert} from 'node:assert'
import {test} from 'node:test'
import {addReturn,classifyCrown,crownFeatures,crownProfile,intensityRange} from './scripts/lidar-crowns.js'

const crown = {h:14,r:2.65,radius:3.5,roundness:.77,elevation:2700,southSlope:0}

function profile(tapered) {
  const p = crownProfile()
  for (const [x,y] of [[1,1],[-1,1],[-1,-1],[1,-1]]) {
    for (let i=0;i<8;i++) {
      addReturn(p,x*2,y*2,7,crown.h,crown.radius,1,tapered ? 2 : 1,130)
      addReturn(p,x*(tapered ? .6 : 2),y*(tapered ? .6 : 2),12,crown.h,crown.radius,1,1,160)
      if (tapered) addReturn(p,x*2,y*2,5,crown.h,crown.radius,2,2,120)
    }
  }
  return p
}

test('crown profiles distinguish taper and penetration even at the same CHM roundness', () => {
  const spire = crownFeatures(profile(true),[100,200])
  const rounded = crownFeatures(profile(false),[100,200])
  assert.equal(spire.coverage,1)
  assert.equal(rounded.coverage,1)
  assert.ok(spire.taper>rounded.taper)
  assert.ok(spire.secondaryShare>rounded.secondaryShare)
  assert.equal(classifyCrown(crown,spire),0)
  assert.equal(classifyCrown(crown,rounded),1)
})

test('sparse crowns use exposure and elevation without a hard scrub height cutoff', () => {
  const p = crownProfile()
  addReturn(p,1,1,7,crown.h,crown.radius,1,1,52)
  addReturn(p,1,1,22,crown.h,crown.radius,1,1,52)
  assert.equal(p.count,1)
  const f = crownFeatures(p,[50,100])
  assert.equal(f.coverage,0)
  assert.equal(classifyCrown({...crown,h:5.2,elevation:2250,southSlope:.45},f),2)
  assert.equal(classifyCrown({...crown,h:5.2,elevation:3030,southSlope:-.4},f),0)
  assert.equal(classifyCrown({...crown,elevation:2550,roundness:.9},f),1)
})

test('normalizes first-return intensity against the flight and handles a flat range', () => {
  const a = crownProfile(), b = crownProfile(), hist = new Uint32Array(512)
  hist[5] = 2
  hist[100] = 12
  hist[200] = 84
  hist[511] = 2
  const range = intensityRange(hist)
  assert.deepEqual(range,[100,200])
  for (const intensity of [130,160]) {
    addReturn(a,1,1,7,crown.h,crown.radius,1,2,intensity)
    addReturn(b,1,1,7,crown.h,crown.radius,1,2,2*intensity+50)
  }
  addReturn(a,1,1,6,crown.h,crown.radius,2,2,511)
  const af = crownFeatures(a,range), bf = crownFeatures(b,[250,450])
  assert.equal(af.intensityMean,bf.intensityMean)
  assert.equal(af.intensitySpread,bf.intensitySpread)
  assert.equal(crownFeatures(a,[100,100]).intensityMean,null)
})
