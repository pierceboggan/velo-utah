import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {test} from 'node:test'
import {KHR_DF_TRANSFER_SRGB, read} from 'three/addons/libs/ktx-parse.module.js'
import {landscapeHeader} from './landscape-grid.js'
import {routes} from './ride.js'
import {gridSize, tileBounds, tileElevation, tileKey, tileNormals, tileSize} from './scenery-grid.js'

test('bundled inner and outer aerial photos have complete sRGB mip chains', () => {
  for (const [layer,offset] of [['scenery',2*gridSize**2],['landscape',landscapeHeader]]) {
    const directory = new URL(`./${layer}/`,import.meta.url)
    for (const name of readdirSync(directory).filter(name => name.endsWith('.bin'))) {
      const tile = `${layer}/${name}`
      const photo = read(readFileSync(new URL(name,directory)).subarray(offset))
      assert.deepEqual([photo.pixelWidth,photo.pixelHeight],[1024,1024],tile)
      assert.equal(photo.dataFormatDescriptor[0].transferFunction,KHR_DF_TRANSFER_SRGB,tile)
      assert.equal(photo.levels.length,11,tile)
      assert.ok(photo.levels.every(level => level.levelData.length>0),tile)
    }
  }
})

test('terrain normals follow measured slopes, including tile edges', () => {
  const heights = Uint16Array.from({length:gridSize**2},(_,i) =>
    10000+10*(i%gridSize)+20*Math.floor(i/gridSize))
  const normals = tileNormals(heights,gridSize-1,gridSize-1)
  const length = Math.sqrt(6)
  for (const i of [0,gridSize+1,gridSize**2-1]) {
    assert.ok(Math.abs(normals[3*i]+1/length)<1e-6)
    assert.ok(Math.abs(normals[3*i+1]-1/length)<1e-6)
    assert.ok(Math.abs(normals[3*i+2]+2/length)<1e-6)
  }
})

test('terrain sampling follows the rendered triangles and includes tile edges', () => {
  const heights = new Uint16Array(gridSize**2)
  heights[0] = 100
  heights[1] = 200
  heights[gridSize] = 300
  heights[gridSize+1] = 800
  heights[heights.length-1] = 1000
  const cell = 1/(gridSize-1)
  assert.equal(tileElevation(heights,.25*cell,.25*cell),17.5)
  assert.equal(tileElevation(heights,.75*cell,.75*cell),52.5)
  assert.equal(tileElevation(heights,1,1),100)
})

test('bundled route coordinates have aerial tiles with plausible road elevations', () => {
  const tiles = new Map(), count = gridSize**2
  for (const {name,points} of routes) for (const [lon,lat,altitude] of points) {
    const i = Math.floor(lon/tileSize), j = Math.floor(lat/tileSize), key = tileKey(i,j)
    if (!tiles.has(key)) {
      const file = readFileSync(new URL(`./scenery/${key}.bin`,import.meta.url))
      tiles.set(key,Uint16Array.from({length:count},(_,index) => file.readUInt16LE(index*2)))
    }
    const [west,,,north] = tileBounds(i,j)
    const elevation = tileElevation(tiles.get(key),(lon-west)/tileSize,(north-lat)/tileSize)
    assert.ok(Math.abs(elevation-altitude)<65,`${name} at ${lon}, ${lat}: ${elevation} vs ${altitude}`)
  }
})
