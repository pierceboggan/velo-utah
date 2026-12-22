// Capture lidar ground, canopy and individual trees along every built-in route.
// Usage: node scripts/capture-lidar.js
import {mkdir,mkdtemp,readdir,rename,rm,writeFile} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve,sep} from 'node:path'
import {gzipSync} from 'node:zlib'
import {routes, course} from '../ride.js'
import {cells, corridor, encodeTile, tileMeters} from '../lidar-grid.js'
import {dataset,mercator,pointStride} from './lidar-ept.js'
import {kamasDataset,kamasWorkunit} from './lidar-kamas.js'
import {addReturn,classifyCrown,crownFeatures,crownProfile,intensityRange} from './lidar-crowns.js'

// Keep the Forest Service crown profiles and original terrain before filling remaining gaps.
const sources = ['NV_USFSR4_2_D23','USGS_LPC_UT_FEMAHQ_B2_QL1_2018_LAS_2019','USGS_LPC_UT_Central_QL1_B1_2018_LAS_2019',kamasWorkunit]
const depth = 12
const output = new URL('../lidar/',import.meta.url)
const exportPath = process.env.LIDAR_OUTPUT
const kamasOnly = process.argv.includes('--kamas-only')
if (kamasOnly && !exportPath) throw Error('--kamas-only requires LIDAR_OUTPUT for staging')
const existing = kamasOnly ? new Set(await readdir(output)) : new Set()
let classifiedFlight

const wanted = new Map()
for (const {name,points} of routes) {
  if (kamasOnly && name!=='Kamas Loop') continue
  const track = course(points)
  const [lon0,lat0] = points[0]
  for (let d=0;d<=track.length;d+=8) {
    const {x,z} = track.at(d)
    const lon = lon0+x/(111195*Math.cos(lat0*Math.PI/180)), lat = lat0-z/111195
    const [mx,my] = mercator(lon,lat)
    const pad = corridor/Math.cos(lat*Math.PI/180)
    for (let tx=Math.floor((mx-pad)/tileMeters);tx<=Math.floor((mx+pad)/tileMeters);tx++)
      for (let ty=Math.floor((my-pad)/tileMeters);ty<=Math.floor((my+pad)/tileMeters);ty++)
        if (!existing.has(`${tx}_${ty}.lid`)) wanted.set(`${tx}_${ty}`,[tx,ty])
  }
}
console.log(`${wanted.size} tiles`)

const n = cells*cells
const tiles = new Map()
for (const [key,[tx,ty]] of wanted) tiles.set(key,{tx,ty,source:-1})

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
  const native = name===kamasWorkunit
  if (kamasOnly && !native) continue
  const pending = [...tiles.values()].filter(tile => tile.source===-1)
  if (!pending.length) break
  const ds = native ? await kamasDataset() : await dataset(name,process.env.LIDAR_CACHE)
  const keys = new Set()
  for (const {tx,ty} of pending) {
    for (const key of await ds.nodes([tx*tileMeters,ty*tileMeters,(tx+1)*tileMeters,(ty+1)*tileMeters],depth)) keys.add(key)
  }
  console.log(`${name}: ${keys.size} nodes for ${pending.length} tiles`)
  const nodes = [...keys]
  if (index===0) classifiedFlight = {name,ds,nodes}
  for (const tile of pending) Object.assign(tile,{
    groundSum:new Float64Array(n),groundCount:new Uint16Array(n),
    top:new Float32Array(n).fill(-Infinity)
  })
  function accept(x,y,z,cls) {
    if (cls===7 || cls===18 || cls===9) return
    const tx = Math.floor(x/tileMeters), ty = Math.floor(y/tileMeters)
    const tile = tiles.get(`${tx}_${ty}`)
    if (!tile || tile.source!==-1) return
    const cx = Math.min(cells-1,Math.floor((x-tx*tileMeters)/tileMeters*cells))
    const cy = Math.min(cells-1,Math.floor((y-ty*tileMeters)/tileMeters*cells))
    const c = cy*cells+cx
    if (cls===2) {
      tile.groundSum[c] += Math.round(z*1000)
      tile.groundCount[c]++
    } else if (index>0 ? cls!==6 : vegetation(cls)) tile.top[c] = Math.max(tile.top[c],z)
  }
  await pool(nodes,native ? 3 : 8,async key => {
    if (native) return ds.points(key,accept)
    const p = await ds.points(key)
    for (let i=0;i<p.length;i+=pointStride) accept(p[i],p[i+1],p[i+2],p[i+3])
  })
  for (const tile of pending) if (tile.groundCount.some(Boolean)) tile.source = index
}

function vegetation(cls) {
  return cls>=3 && cls<=5
}

// Fill ground gaps (under dense canopy, water, buildings) by diffusing across the whole corridor.
const ground = new Map()
for (const [key,tile] of tiles) {
  if (tile.source!==-1) {
    const g = new Float32Array(n).fill(NaN)
    for (let c=0;c<n;c++) if (tile.groundCount[c]) g[c] = tile.groundSum[c]/(1000*tile.groundCount[c])
    ground.set(key,g)
  } else delete tile.top
  delete tile.groundSum
  delete tile.groundCount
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
  delete tile.top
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
const block = 8
const crowns = new Map()
for (const [key,tile] of tiles) {
  const g = ground.get(key), h = smooth.get(key)
  if (!g || g.some(Number.isNaN)) continue
  const [tx,ty] = key.split('_').map(Number)
  const scale = Math.cos(Math.atan(Math.sinh((ty+.5)*tileMeters/6378137)))
  const local = (gx,gy) => at(smooth,gx,gy)
  tile.trees = []
  for (let c=0;c<n;c++) {
    const top = h[c]
    if (top<2.5) continue
    const gx = tx*cells+c%cells, gy = ty*cells+Math.floor(c/cells)
    // Variable window: taller trees have wider crowns, so require a wider local maximum.
    const peakRadius = Math.max(1,Math.round((.6+.05*top)/scale*meter))
    let peak = true
    for (let dy=-peakRadius;dy<=peakRadius && peak;dy++) for (let dx=-peakRadius;dx<=peakRadius;dx++) {
      if (!dx && !dy || dx*dx+dy*dy>peakRadius*peakRadius) continue
      const v = local(gx+dx,gy+dy)
      if (v>top || v===top && (dy<0 || dy===0 && dx<0)) { peak = false; break }
    }
    if (!peak) continue
    let reach = 0, halfway = 0, rays = 0
    for (let a=0;a<8;a++) {
      const ux = Math.cos(a*Math.PI/4), uy = Math.sin(a*Math.PI/4)
      let last = top, step = 1
      for (;step<=12/scale*meter;step++) {
        const v = local(Math.round(gx+ux*step),Math.round(gy+uy*step))
        if (!(v>top*.45) || v>last+.6) break
        last = v
      }
      reach += step*scale/meter
      const mid = local(Math.round(gx+ux*step/2),Math.round(gy+uy*step/2))
      if (Number.isFinite(mid)) { halfway += mid/top; rays++ }
    }
    const r = Math.min(8,Math.max(.6,reach/8))
    const x = (c%cells+.5)/meter, y = (Math.floor(c/cells)+.5)/meter
    // Keep the existing render groups for flights without classified vegetation.
    if (tile.source>0) {
      tile.trees.push({x,y,h:top,r,kind:top<5.5 ? 2 : rays===8 && halfway/8<.8 ? 0 : 1})
      continue
    }
    const south = at(ground,gx,gy-4), north = at(ground,gx,gy+4)
    const southSlope = (north-south)*meter/(8*scale)
    const mx = tx*tileMeters+x, my = ty*tileMeters+y, radius = r/scale
    // Smoothed peak heights are kept for rendering. Use the raw apex for return heights.
    let apex = top
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      const height = at(canopy,gx+dx,gy+dy)
      if (height>apex) apex = height
    }
    const tree = {x,y,mx,my,h:top,apex,r,radius,roundness:rays ? halfway/rays : .76,
      elevation:g[c],southSlope:Number.isFinite(southSlope) ? southSlope : 0,
      profile:crownProfile()}
    tile.trees.push(tree)
    for (let bx=Math.floor((mx-radius)/block);bx<=Math.floor((mx+radius)/block);bx++) {
      for (let by=Math.floor((my-radius)/block);by<=Math.floor((my+radius)/block);by++) {
        const key = `${bx}_${by}`
        if (!crowns.has(key)) crowns.set(key,[])
        crowns.get(key).push(tree)
      }
    }
  }
}
canopy.clear()

const hist = new Uint32Array(65536)
const {name,ds,nodes} = classifiedFlight ?? {nodes:[]}
if (classifiedFlight) console.log(`${name}: profiling crowns from ${nodes.length} nodes`)
await pool(nodes,8,async key => {
  const p = await ds.points(key)
  for (let i=0;i<p.length;i+=pointStride) {
    if (!vegetation(p[i+3])) continue
    const x = p[i], y = p[i+1]
    const nearby = crowns.get(`${Math.floor(x/block)}_${Math.floor(y/block)}`)
    if (!nearby) continue
    const gx = Math.floor(x*meter), gy = Math.floor(y*meter)
    const height = p[i+2]-at(ground,gx,gy)
    if (!(height>=.5)) continue
    let closest, best = 1
    for (const tree of nearby) {
      if (height<.2*tree.apex || height>1.3*tree.apex) continue
      const d = ((x-tree.mx)**2+(y-tree.my)**2)/tree.radius**2
      if (d>=best) continue
      best = d
      closest = tree
    }
    if (!closest) continue
    const number = p[i+4], intensity = p[i+6]
    if (number===1) hist[intensity]++
    addReturn(closest.profile,x-closest.mx,y-closest.my,height,closest.apex,closest.radius,number,p[i+5],intensity)
  }
})
const range = intensityRange(hist)
if (classifiedFlight) console.log(`${name}: crown first-return intensity p10–p90 ${range.join('–')}`)
const stage = exportPath ? pathToFileURL(resolve(exportPath)+sep) :
  pathToFileURL((await mkdtemp(new URL('../.lidar-capture-',import.meta.url)))+sep)
if (exportPath) await mkdir(stage)
let treeCount = 0, bytes = 0, written = 0, sparse = 0
const kinds = [0,0,0], staged = new Set()
const intensity = Array.from({length:3},() => [0,0,0])
for (const [key,tile] of tiles) {
  const g = ground.get(key), h = smooth.get(key), trees = tile.trees
  if (!trees) continue
  for (const tree of trees) {
    if (tree.profile) {
      const features = crownFeatures(tree.profile,range)
      if (features.coverage<.5) sparse++
      tree.kind = classifyCrown(tree,features)
      if (features.coverage>=.5 && features.intensityMean!==null) {
        const stats = intensity[tree.kind]
        stats[0]++
        stats[1] += features.intensityMean
        stats[2] += features.intensitySpread
      }
    }
    kinds[tree.kind]++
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
  await writeFile(new URL(`${key}.lid`,stage),data)
  staged.add(`${key}.lid`)
  treeCount += trees.length
  bytes += data.length
  written++
}
if (!written || !treeCount) throw Error(`Empty capture; existing lidar retained (${fileURLToPath(stage)})`)
if (!exportPath) {
  const previous = await readdir(output,{withFileTypes:true})
  const extra = previous.find(entry => !entry.isFile() || !/^-?\d+_-?\d+\.lid$/.test(entry.name))
  if (extra) throw Error(`Unexpected entry in lidar: ${extra.name}; review ${fileURLToPath(stage)}`)
  const missingPrevious = previous.filter(({name}) => !staged.has(name))
  if (missingPrevious.length) throw Error(`Capture would lose ${missingPrevious.length} existing tiles; review ${fileURLToPath(stage)}`)
  const backup = new URL(`${fileURLToPath(stage).slice(0,-1).split(sep).at(-1)}-backup/`,new URL('../',output))
  await rename(output,backup)
  try { await rename(stage,output) }
  catch (error) {
    await rename(backup,output)
    throw error
  }
  await rm(backup,{recursive:true})
}
console.log(`${written} tiles, ${treeCount} trees (conifer ${kinds[0]}, aspen ${kinds[1]}, scrub ${kinds[2]}), ${(bytes/2**20).toFixed(1)} MiB; ${sparse} sparse 2023 crowns`)
if (classifiedFlight) console.log(`${name}: normalized intensity mean/spread by kind (n, mean, spread):`,
  intensity.map(([n,mean,spread]) => n ? [n,+(mean/n).toFixed(3),+(spread/n).toFixed(3)] : null))
const missing = [...tiles.values()].filter(tile => tile.source===-1).length
if (missing) console.log(`${missing} tiles had no lidar coverage`)
