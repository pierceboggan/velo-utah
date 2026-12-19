// Capture lidar ground, canopy and individual trees along every built-in route.
// Usage: node scripts/capture-lidar.js
import {mkdir, rm, writeFile} from 'node:fs/promises'
import {gzipSync} from 'node:zlib'
import {routes, course} from '../ride.js'
import {cells, corridor, encodeTile, tileMeters} from '../lidar-grid.js'
import {dataset, mercator} from './lidar-ept.js'

// The 2023 Forest Service flight classifies vegetation; the 2018 statewide flights fill gaps.
const sources = ['NV_USFSR4_2_D23','USGS_LPC_UT_FEMAHQ_B2_QL1_2018_LAS_2019','USGS_LPC_UT_Central_QL1_B1_2018_LAS_2019']
const depth = 12
const output = new URL('../lidar/',import.meta.url)

const wanted = new Map()
for (const {points} of routes) {
  const track = course(points)
  const [lon0,lat0] = points[0]
  for (let d=0;d<=track.length;d+=8) {
    const {x,z} = track.at(d)
    const lon = lon0+x/(111195*Math.cos(lat0*Math.PI/180)), lat = lat0-z/111195
    const [mx,my] = mercator(lon,lat)
    const pad = corridor/Math.cos(lat*Math.PI/180)
    for (let tx=Math.floor((mx-pad)/tileMeters);tx<=Math.floor((mx+pad)/tileMeters);tx++)
      for (let ty=Math.floor((my-pad)/tileMeters);ty<=Math.floor((my+pad)/tileMeters);ty++)
        wanted.set(`${tx}_${ty}`,[tx,ty])
  }
}
console.log(`${wanted.size} tiles`)

const n = cells*cells
const tiles = new Map()
for (const [key,[tx,ty]] of wanted) tiles.set(key,{tx,ty,source:-1,
  groundSum:new Float32Array(n),groundCount:new Uint16Array(n),
  top:new Float32Array(n).fill(-Infinity),any:new Float32Array(n).fill(-Infinity)})

async function pool(items,limit,work) {
  let next = 0, done = 0
  await Promise.all(Array.from({length:limit},async () => {
    while (next<items.length) {
      const item = items[next++]
      await work(item)
      if (++done%100===0) console.log(`  ${done}/${items.length}`)
    }
  }))
}

for (const [index,name] of sources.entries()) {
  const pending = [...tiles.values()].filter(tile => tile.source===-1)
  if (!pending.length) break
  const ds = await dataset(name)
  const keys = new Set()
  for (const {tx,ty} of pending) {
    for (const key of await ds.nodes([tx*tileMeters,ty*tileMeters,(tx+1)*tileMeters,(ty+1)*tileMeters],depth)) keys.add(key)
  }
  console.log(`${name}: ${keys.size} nodes for ${pending.length} tiles`)
  const vegetation = new Set([3,4,5])
  await pool([...keys],8,async key => {
    const p = await ds.points(key)
    for (let i=0;i<p.length;i+=6) {
      const x = p[i], y = p[i+1], z = p[i+2], cls = p[i+3]
      if (cls===7 || cls===18 || cls===9) continue
      const tx = Math.floor(x/tileMeters), ty = Math.floor(y/tileMeters)
      const tile = tiles.get(`${tx}_${ty}`)
      if (!tile || tile.source!==-1 && tile.source!==index) continue
      const cx = Math.min(cells-1,Math.floor((x-tx*tileMeters)/tileMeters*cells))
      const cy = Math.min(cells-1,Math.floor((y-ty*tileMeters)/tileMeters*cells))
      const c = cy*cells+cx
      tile.touched = index
      if (cls===2) {
        tile.groundSum[c] += z
        tile.groundCount[c]++
      } else if (vegetation.has(cls)) tile.top[c] = Math.max(tile.top[c],z)
      if (cls!==2 && cls!==6) tile.any[c] = Math.max(tile.any[c],z)
    }
  })
  for (const tile of pending) if (tile.touched===index && tile.groundCount.some(Boolean)) {
    tile.source = index
    // Older flights leave vegetation unclassified; treat raised unclassified returns as canopy.
    if (index>0) tile.top = tile.any
  }
}

// Fill ground gaps (under dense canopy, water, buildings) by diffusing across the whole corridor.
const ground = new Map()
for (const [key,tile] of tiles) {
  if (tile.source===-1) continue
  const g = new Float32Array(n).fill(NaN)
  for (let c=0;c<n;c++) if (tile.groundCount[c]) g[c] = tile.groundSum[c]/tile.groundCount[c]
  ground.set(key,g)
}
const at = (map,gx,gy) => {
  const tx = Math.floor(gx/cells), ty = Math.floor(gy/cells)
  const g = map.get(`${tx}_${ty}`)
  return g ? g[(gy-ty*cells)*cells+gx-tx*cells] : NaN
}
for (let pass=0;pass<64;pass++) {
  let missing = 0
  for (const [key,g] of ground) {
    const [tx,ty] = key.split('_').map(Number)
    const fill = []
    for (let c=0;c<n;c++) {
      if (!Number.isNaN(g[c])) continue
      const gx = tx*cells+c%cells, gy = ty*cells+Math.floor(c/cells)
      let sum = 0, count = 0
      for (const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) {
        const v = at(ground,gx+dx,gy+dy)
        if (!Number.isNaN(v)) { sum += v; count++ }
      }
      if (count) fill.push(c,sum/count)
      else missing++
    }
    for (let i=0;i<fill.length;i+=2) g[fill[i]] = fill[i+1]
  }
  if (!missing) break
}

// Canopy height model, lightly smoothed so each crown has a single peak.
const canopy = new Map()
for (const [key,tile] of tiles) {
  const g = ground.get(key)
  if (!g) continue
  const h = new Float32Array(n)
  for (let c=0;c<n;c++) h[c] = Number.isFinite(tile.top[c]) && !Number.isNaN(g[c]) ? Math.max(0,tile.top[c]-g[c]) : 0
  canopy.set(key,h)
}
const smooth = new Map()
for (const [key,h] of canopy) {
  const [tx,ty] = key.split('_').map(Number)
  const s = new Float32Array(n)
  for (let c=0;c<n;c++) {
    const gx = tx*cells+c%cells, gy = ty*cells+Math.floor(c/cells)
    let sum = 0, weight = 0
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const v = at(canopy,gx+dx,gy+dy)
      if (Number.isNaN(v)) continue
      const w = dx||dy ? (dx&&dy ? 1 : 2) : 4
      sum += v*w
      weight += w
    }
    s[c] = sum/weight
  }
  smooth.set(key,s)
}

const meter = cells/tileMeters
await rm(output,{recursive:true,force:true})
await mkdir(output,{recursive:true})
let treeCount = 0, bytes = 0, written = 0
const kinds = [0,0,0]
for (const [key,tile] of tiles) {
  const g = ground.get(key), h = smooth.get(key)
  if (!g || g.some(Number.isNaN)) continue
  const [tx,ty] = key.split('_').map(Number)
  const scale = Math.cos(Math.atan(Math.sinh((ty+.5)*tileMeters/6378137)))
  const local = (gx,gy) => at(smooth,gx,gy)
  const trees = []
  for (let c=0;c<n;c++) {
    const top = h[c]
    if (top<2.5) continue
    const gx = tx*cells+c%cells, gy = ty*cells+Math.floor(c/cells)
    // Variable window: taller trees have wider crowns, so require a wider local maximum.
    const radius = Math.max(1,Math.round((.6+.05*top)/scale*meter))
    let peak = true
    for (let dy=-radius;dy<=radius && peak;dy++) for (let dx=-radius;dx<=radius;dx++) {
      if (!dx && !dy || dx*dx+dy*dy>radius*radius) continue
      const v = local(gx+dx,gy+dy)
      if (v>top || v===top && (dy<0 || dy===0 && dx<0)) { peak = false; break }
    }
    if (!peak) continue
    let reach = 0, halfway = 0
    for (let a=0;a<8;a++) {
      const ux = Math.cos(a*Math.PI/4), uy = Math.sin(a*Math.PI/4)
      let last = top, step = 1
      for (;step<=12/scale*meter;step++) {
        const v = local(Math.round(gx+ux*step),Math.round(gy+uy*step))
        if (!(v>top*.45) || v>last+.6) break
        last = v
      }
      reach += step*scale/meter
      halfway += local(Math.round(gx+ux*step/2),Math.round(gy+uy*step/2))/top
    }
    const r = Math.min(8,Math.max(.6,reach/8))
    // Spires fall off quickly from the leader; rounded aspen and oak crowns stay full.
    const kind = top<5.5 ? 2 : halfway/8<.8 ? 0 : 1
    kinds[kind]++
    trees.push({x:(c%cells+.5)/meter,y:(Math.floor(c/cells)+.5)/meter,h:top,r,kind})
  }
  const mask = new Uint8Array(n)
  for (let c=0;c<n;c++) {
    if (h[c]<1.5) continue
    const cx = c%cells, cy = Math.floor(c/cells)
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const x = cx+dx, y = cy+dy
      if (x>=0 && y>=0 && x<cells && y<cells) mask[y*cells+x] = 1
    }
  }
  const data = gzipSync(encodeTile(g,mask,trees),{level:9})
  await writeFile(new URL(`${key}.lid`,output),data)
  treeCount += trees.length
  bytes += data.length
  written++
}
console.log(`${written} tiles, ${treeCount} trees (conifer ${kinds[0]}, aspen ${kinds[1]}, scrub ${kinds[2]}), ${(bytes/2**20).toFixed(1)} MiB`)
const missing = [...tiles.values()].filter(tile => tile.source===-1).length
if (missing) console.log(`${missing} tiles had no lidar coverage`)
