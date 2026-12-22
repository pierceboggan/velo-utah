import test from 'node:test'
import assert from 'node:assert/strict'
import {course,routes} from './ride.js'
import {gradeWindow,routePreview,routeRemaining} from './climb.js'

test('previews use full 100 m windows and sampled cumulative gain', () => {
  for (const rise of [100,0,-100]) {
    const track = course([[0,0,200],[0,.01,200+rise]])
    const preview = routePreview(track)
    assert.equal(preview.window,100)
    assert.equal(preview.length,track.length)
    assert.equal(preview.gain,track.gain)
    assert.ok(Math.abs(preview.steepestGrade-Math.max(0,100*rise/track.length))<1e-10)
  }
})

test('sustained grade includes shifted windows and excludes short spikes', () => {
  const track = course([[0,0,100],[0,.002,100],[0,.0022,110],[0,.004,110]])
  const preview = routePreview(track)
  assert.ok(Math.abs(preview.steepestGrade-10)<1e-8)
  assert.ok(track.grade(track.length*.525)>preview.steepestGrade)
  let denseMaximum = 0
  for (let d=0;d<=track.length-gradeWindow;d+=.1)
    denseMaximum = Math.max(denseMaximum,100*(track.at(d+gradeWindow).y-track.at(d).y)/gradeWindow)
  assert.ok(Math.abs(preview.steepestGrade-denseMaximum)<.001)
})

test('steepest windows can start at the route start or end at its finish', () => {
  for (const points of [
    [[0,0,100],[0,.0009,120],[0,.003,120]],
    [[0,0,100],[0,.0021,100],[0,.003,120]],
    [[0,0,100],[0,.00091,110]]
  ]) {
    const track = course(points)
    const preview = routePreview(track)
    const startGrade = track.at(100).y-track.at(0).y
    const finishGrade = track.at(track.length).y-track.at(track.length-100).y
    assert.ok(Math.abs(preview.steepestGrade-Math.max(startGrade,finishGrade))<1e-8)
    assert.equal(preview.window,100)
  }
})

test('remaining gain includes climbs after a descent and clamps completed progress', () => {
  const track = course([[0,0,200],[0,.002,100],[0,.004,150]])
  assert.deepEqual(routeRemaining(track,-50),{distance:track.length,gain:track.gain})
  const halfway = routeRemaining(track,track.length/2)
  assert.ok(halfway.gain>40)
  assert.ok(track.at(track.length).y<track.at(0).y)
  let previous = routeRemaining(track,0)
  for (let i=1;i<=100;i++) {
    const next = routeRemaining(track,i === 100 ? track.length : track.length*i/100)
    assert.ok(next.distance<=previous.distance)
    assert.ok(next.gain<=previous.gain)
    previous = next
  }
  assert.deepEqual(previous,{distance:0,gain:0})
  assert.deepEqual(routeRemaining(track,track.length+50),previous)
})

test('only bundled pass endpoints have summit metadata', () => {
  for (const route of routes) {
    assert.equal(Boolean(route.summit),['Guardsman Pass','Empire Pass'].includes(route.name))
    const track = course(route.points)
    const preview = routePreview(track)
    assert.ok(preview.gain>0)
    assert.ok(preview.steepestGrade>0)
    assert.deepEqual(routeRemaining(track,0),{distance:preview.length,gain:preview.gain})
    assert.deepEqual(routeRemaining(track,track.length),{distance:0,gain:0})
  }
})
