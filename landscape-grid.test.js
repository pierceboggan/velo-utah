import assert from 'node:assert/strict'
import {readFileSync,readdirSync} from 'node:fs'
import {test} from 'node:test'
import {course,routes} from './ride.js'
import {
  decodeLandscape, detailAt, detailGrid, landscapeBounds, landscapeCoverage, landscapeGrid,
  landscapeHeader, landscapeParent, landscapeRadius, projectBounds, tileDistance
} from './landscape-grid.js'
import {distantIndices, tileBounds} from './scenery-grid.js'

test('outer coverage reaches 15 km along each route and stays within the offline budget', () => {
  const directory = new URL('./landscape/',import.meta.url)
  const files = readdirSync(directory).filter(name => name.endsWith('.bin'))
  const keys = new Set(files.map(name => name.slice(0,-4))), expected = new Set()
  for (const route of routes) {
    const track = course(route.points)
    for (const key of landscapeCoverage(track)) expected.add(key)
    const bounds = [...keys].map(key => projectBounds(track,landscapeBounds(...key.split('_').map(Number))))
    for (let d=0;d<=track.length;d+=1300) {
      const {x,z} = track.at(d)
      for (let i=0;i<36;i++) {
        const theta = i*Math.PI/18
        assert.ok(bounds.some(tile =>
          tileDistance(tile,x+landscapeRadius*Math.cos(theta),z+landscapeRadius*Math.sin(theta))===0),
        `${route.name} at ${d} m, bearing ${10*i} degrees`)
      }
    }
  }
  assert.deepEqual(keys,expected)
  const tiles = new Map()
  let bytes = 0, tree = false, bare = false
  for (const file of files) {
    const data = Uint8Array.from(readFileSync(new URL(file,directory)))
    bytes += data.length
    const {heights,mask} = decodeLandscape(data.buffer)
    assert.ok(heights.every(height => height>10000 && height<45000),file)
    tree ||= mask.some(value => value===0b01010101)
    bare ||= mask.some(value => value===0b10101010)
    tiles.set(file.slice(0,-4),heights)
  }
  assert.ok(bytes<=50*1024**2,`${bytes} bytes`)
  assert.ok(tree && bare)
  const g = landscapeGrid
  for (const [key,heights] of tiles) {
    const [x,z] = key.split('_').map(Number)
    const east = tiles.get(`${x+1}_${z}`), south = tiles.get(`${x}_${z-1}`)
    for (let i=0;i<g;i++) {
      if (east) assert.equal(heights[i*g+g-1],east[i*g],`${key} east seam at ${i}`)
      if (south) assert.equal(heights[(g-1)*g+i],south[i],`${key} south seam at ${i}`)
    }
  }
})

test('inner tiles map into the same outer mask from northwest to southeast', () => {
  const track = course(routes[0].points)
  for (let j=2028;j<2032;j++) for (let i=-5584;i<-5580;i++) {
    const {key,index} = landscapeParent(i,j)
    const parent = projectBounds(track,landscapeBounds(...key.split('_').map(Number)))
    const child = projectBounds(track,tileBounds(i,j))
    const col = Math.floor((child.west+child.width/2-parent.west)/parent.width*4)
    const row = Math.floor((child.north+child.depth/2-parent.north)/parent.depth*4)
    assert.equal(index,row*4+col)
  }
})

test('the outer LODs preserve every perimeter edge and cover the full tile', () => {
  const size = landscapeGrid, end = size-1, edges = new Map()
  for (const stride of [2,4]) {
    edges.clear()
    const indices = distantIndices(size,stride)
    let area = 0
    for (let i=0;i<indices.length;i+=3) {
      const [a,b,c] = indices.slice(i,i+3)
      const xy = index => [index%size,Math.floor(index/size)]
      const [ax,ay] = xy(a), [bx,by] = xy(b), [cx,cy] = xy(c)
      const twice = (cx-ax)*(by-ay)-(bx-ax)*(cy-ay)
      assert.ok(twice>0)
      area += twice/2
      for (const [p,q] of [[a,b],[b,c],[c,a]]) {
        const key = `${Math.min(p,q)}:${Math.max(p,q)}`
        edges.set(key,(edges.get(key) ?? 0)+1)
      }
    }
    assert.equal(area,end**2)
    assert.equal([...edges.values()].filter(n => n===1).length,end*4)
    for (let i=0;i<end;i++) {
      assert.equal(edges.get(`${i}:${i+1}`),1)
      assert.equal(edges.get(`${end*size+i}:${end*size+i+1}`),1)
      assert.equal(edges.get(`${i*size}:${(i+1)*size}`),1)
      assert.equal(edges.get(`${i*size+end}:${(i+1)*size+end}`),1)
    }
  }
})

test('packed detail samples read in raster order and reject a truncated tile', () => {
  const bytes = new Uint8Array(landscapeHeader+3)
  bytes.set([255,216,255],landscapeHeader)
  bytes[landscapeGrid**2*2] = 0b00100100
  const {mask} = decodeLandscape(bytes.buffer)
  assert.equal(detailAt(mask,0,0),0)
  assert.equal(detailAt(mask,1/detailGrid,0),1)
  assert.equal(detailAt(mask,2/detailGrid,0),2)
  assert.equal(detailAt(mask,1,1),0)
  assert.throws(() => decodeLandscape(bytes.slice(0,-3).buffer),/Incomplete landscape/)
})
