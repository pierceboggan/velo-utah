import assert from 'node:assert/strict'
import {readdirSync} from 'node:fs'
import {test} from 'node:test'
import {tileMeters} from './lidar-grid.js'
import {course, routes} from './ride.js'
import {mercator} from './scripts/lidar-ept.js'
import {utm12ToGeographic} from './scripts/lidar-kamas.js'

test('Kamas source coordinates match the USGS Block 2 index', () => {
  const [lon,lat] = utm12ToGeographic(437000,4487404.92)
  // Southwest corner of 12TVK3787 in the published VPC.
  assert.ok(Math.abs(lon+111.74388784733674)<1e-7)
  assert.ok(Math.abs(lat-40.53499438720345)<1e-7)
})

test('bundled lidar tiles cover at least 99% of the Kamas Loop centerline', () => {
  const files = new Set(readdirSync(new URL('./lidar/',import.meta.url)))
  const {points} = routes.find(({name}) => name==='Kamas Loop')
  const track = course(points), [lon0,lat0] = points[0]
  let samples = 0, covered = 0
  for (let d=0;d<=track.length;d+=8) {
    const {x,z} = track.at(d)
    const [mx,my] = mercator(lon0+x/(111195*Math.cos(lat0*Math.PI/180)),lat0-z/111195)
    samples++
    if (files.has(`${Math.floor(mx/tileMeters)}_${Math.floor(my/tileMeters)}.lid`)) covered++
  }
  assert.ok(covered/samples>=.99,`${covered}/${samples} centerline samples covered`)
})
