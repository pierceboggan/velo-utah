import * as T from 'three'
import {cells, decodeTile, tileMeters} from './lidar-grid.js'
import {forest} from './trees.js'
import {cover, terrainMaterial} from './groundcover.js'
import {tileStream} from './lidar-stream.js'
import {roadside} from './roadside.js'
import {halfRoad,roadHalfWidth,roadWear} from './road-profile.js'
import {seededRandom} from './road-surface.js'

const R = 6378137, deg = Math.PI/180
const files = new Map(Object.entries(import.meta.glob('./lidar/*.lid',{
  eager:true,import:'default',query:'?url&no-inline'
})).map(([path,url]) => [path.slice('./lidar/'.length,-4),url]))

export const hasLand = files.size>0

// Rider-centred terrain window; it fades out into the aerial-photo tiles beyond.
const step = 1.25, coverRadius = 70

async function fetchTile(url,signal) {
  const response = await fetch(url,{signal})
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return decodeTile(new Uint8Array(await new Response(stream).arrayBuffer()))
}

function asphalt(ctx,base,spread,random) {
  const {width,height} = ctx.canvas
  const image = ctx.createImageData(width,height)
  for (let i=0;i<image.data.length;i+=4) {
    const n = random(), speck = random()<.03 ? 40 : 0
    const v = base+spread*n+speck
    image.data.set([v,v,v*1.02,255],i)
  }
  ctx.putImageData(image,0,0)
}

function canvasMap(canvas) {
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  map.wrapS = T.ClampToEdgeWrapping
  map.wrapT = T.RepeatWrapping
  map.anisotropy = 16
  return map
}

function roadTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const random = seededRandom(0x42a5)
  asphalt(ctx,62,26,random)
  // Across: u 0..1 spans the pavement; along: v repeats every 24 m.
  ctx.globalAlpha = .9
  ctx.fillStyle = '#e8e2cf'
  ctx.fillRect(9,0,5,1024)
  ctx.fillRect(242,0,5,1024)
  ctx.fillStyle = '#d9a72a'
  ctx.fillRect(123,0,4,1024)
  ctx.fillRect(130,0,4,1024)
  ctx.globalAlpha = .225
  ctx.fillStyle = '#17181a'
  for (let i=0;i<80;i++) {
    ctx.beginPath()
    ctx.ellipse(40+random()*176,random()*1024,4+random()*30,1+random()*3,random()*.4-.2,0,7)
    ctx.fill()
  }
  ctx.globalAlpha = .07
  ctx.strokeStyle = '#17181a'
  ctx.lineWidth = 2
  for (const center of [48,80,176,208]) {
    ctx.beginPath()
    ctx.moveTo(center,0)
    for (let y=32;y<=1024;y+=32) ctx.lineTo(center+(random()-.5)*3,y)
    ctx.stroke()
  }
  ctx.globalAlpha = .2
  ctx.lineCap = 'round'
  for (let i=0;i<10;i++) {
    let x = 18+random()*220, y = random()*1024
    ctx.lineWidth = .5+random()*.7
    ctx.beginPath()
    ctx.moveTo(x,y)
    for (let j=0;j<7;j++) {
      x += random()*8-4
      y += 12+random()*14
      ctx.lineTo(x,y)
    }
    ctx.stroke()
  }
  return canvasMap(canvas)
}

// Old, oxidized chip-seal: lighter grey, tar-sealed cracks and patches, no paint.
function wornRoadTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  const random = seededRandom(0x42b6)
  asphalt(ctx,80,26,random)
  ctx.globalAlpha = .08
  for (let i=0;i<52;i++) {
    ctx.fillStyle = random()<.5 ? '#3a3b3d' : '#c4beb2'
    ctx.beginPath()
    ctx.ellipse(random()*256,random()*1024,10+random()*50,6+random()*30,random(),0,7)
    ctx.fill()
  }
  ctx.globalAlpha = .7
  ctx.strokeStyle = '#2b2c2e'
  ctx.lineCap = 'round'
  for (let i=0;i<24;i++) {
    let x = 20+random()*216, y = random()*1024
    ctx.lineWidth = 1+random()*1.5
    ctx.beginPath()
    ctx.moveTo(x,y)
    const across = random()<.4
    for (let j=0;j<8;j++) {
      x += across ? 8+random()*10 : random()*10-5
      y += across ? random()*8-4 : 8+random()*14
      ctx.lineTo(x,y)
    }
    ctx.stroke()
  }
  return canvasMap(canvas)
}

// Hide fragments inside (or outside) a dithered ring around the rider so two terrains hand over cleanly.
export function ringFade(material,uniforms,inside) {
  if (material.userData.ring) return
  material.userData.ring = true
  const previous = material.onBeforeCompile
  material.onBeforeCompile = (shader,renderer) => {
    previous?.call(material,shader,renderer)
    shader.uniforms.ringCenter = uniforms.ringCenter
    shader.uniforms.ringRadius = uniforms.ringRadius
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 ringWorld;')
      .replace('#include <project_vertex>',`#include <project_vertex>
        #ifdef USE_INSTANCING
          ringWorld=(modelMatrix*instanceMatrix[3]).xyz;
        #else
          ringWorld=(modelMatrix*vec4(transformed,1.)).xyz;
        #endif`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec3 ringWorld;\nuniform vec2 ringCenter;\nuniform float ringRadius;')
      .replace('void main() {',`void main() {
  {
    float fade=smoothstep(ringRadius-40.,ringRadius,distance(ringWorld.xz,ringCenter));
    float dither=fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
    if(${inside ? 'dither<fade' : 'dither>=fade'})discard;
  }`)
  }
  material.customProgramCacheKey = () => (inside?'ring-in':'ring-out')+(material.userData.cacheKey ?? '')
  material.needsUpdate = true
}

export function land(invalidate,fallback,initialQuality,onError,season) {
  if (!hasLand) return
  const group = new T.Group()
  const uniforms = {ringCenter:{value:new T.Vector2()},ringRadius:{value:0}}
  let track, center, coverage, coverageVerts, version = 0, built = -1, activeRadius = 0, quality = initialQuality, appliedQuality, job, nextJob = 0, failed = false
  const worker = new Worker(new URL('./terrain-worker.js',import.meta.url),{type:'module'})
  worker.onmessage = ({data}) => {
    if (!job || data.id!==job.id) return
    job.waiting = false
    job.result = data
    invalidate()
  }
  const workerFailed = reason => {
    if (failed) return
    console.error('Unable to prepare terrain in worker',reason)
    job?.iterator.return()
    job = undefined
    failed = true
    worker.terminate()
    onError('Terrain preparation failed. Reload to restore detailed scenery.')
    invalidate()
  }
  worker.onerror = event => workerFailed(event.message)
  worker.onmessageerror = () => workerFailed('Unable to read worker response')
  const stream = tileStream(files,fetchTile,relevant => {
    if (relevant) version++
    invalidate()
  })
  const tiles = stream.tiles

  const toMercator = (x,z) => {
    const {lon,lat} = track.unproject(x,z)
    return [R*lon*deg,R*Math.log(Math.tan(Math.PI/4+lat*deg/2))]
  }
  const toScene = (mx,my) => track.project(mx/R/deg,(2*Math.atan(Math.exp(my/R))-Math.PI/2)/deg)

  function sample(mx,my,field,source = tiles) {
    const gx = mx/tileMeters*cells, gy = my/tileMeters*cells
    const tx = Math.floor(gx/cells), ty = Math.floor(gy/cells)
    const tile = source.get(`${tx}_${ty}`)?.data
    if (!tile) return
    return tile[field][Math.min(cells-1,Math.floor(gy-ty*cells))*cells+Math.min(cells-1,Math.floor(gx-tx*cells))]
  }

  // Bilinear bare-earth height from lidar, in the same NAVD88 meters as the route and DEM.
  function groundAt(mx,my,source = tiles) {
    const gx = mx/tileMeters*cells-.5, gy = my/tileMeters*cells-.5
    const x0 = Math.floor(gx), y0 = Math.floor(gy), s = gx-x0, t = gy-y0
    const h = (dx,dy) => sample((x0+dx+.5)*tileMeters/cells,(y0+dy+.5)*tileMeters/cells,'ground',source)
    const a = h(0,0), b = h(1,0), c = h(0,1), d = h(1,1)
    if (a===undefined || b===undefined || c===undefined || d===undefined) return a ?? b ?? c ?? d
    return (a*(1-s)+b*s)*(1-t)+(c*(1-s)+d*s)*t
  }
  const ground = (x,z) => track && groundAt(...toMercator(x,z))

  let geometry = new T.BufferGeometry()
  const material = terrainMaterial(season)
  ringFade(material,uniforms,true)
  const terrain = new T.Mesh(geometry,material)
  terrain.frustumCulled = false
  terrain.receiveShadow = true
  group.add(terrain)

  const roadMaterial = new T.MeshStandardMaterial({map:roadTexture(),roughness:.92,metalness:0,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2})
  const worn = {value:wornRoadTexture()}
  roadMaterial.onBeforeCompile = shader => {
    shader.uniforms.wornMap = worn
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\nattribute float wear;\nvarying float vWear;')
      .replace('#include <uv_vertex>','#include <uv_vertex>\nvWear = wear;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>','#include <common>\nuniform sampler2D wornMap;\nvarying float vWear;')
      .replace('#include <map_fragment>',`
diffuseColor *= mix(texture2D(map,vMapUv),texture2D(wornMap,vMapUv),vWear);`)
  }
  roadMaterial.userData.cacheKey = 'road-wear'
  ringFade(roadMaterial,uniforms,true)
  let road
  const woods = forest(quality.lod,season), scatter = cover(season)
  const roadsideDetails = roadside()
  let soundTrees = []
  group.add(woods.group,scatter.group,roadsideDetails.group)

  // Distance from (x,z) to the route centreline, using a hash of nearby route segments.
  function* routeIndex(cx,cz,size) {
    const bucket = 16, grid = new Map()
    const reach = size*.75
    for (let i=0;i<track.path.length-1;i++) {
      if (i%512===0) yield
      const a = track.path[i]
      if (Math.abs(a.x-cx)>reach || Math.abs(a.z-cz)>reach) continue
      const b = track.path[i+1]
      const key = `${Math.floor(a.x/bucket)}_${Math.floor(a.z/bucket)}`
      if (!grid.has(key)) grid.set(key,[])
      grid.get(key).push(a,b)
    }
    const measure = (x,z) => {
      let best = Infinity
      const bx = Math.floor(x/bucket), bz = Math.floor(z/bucket)
      for (let dz=-1;dz<=1;dz++) for (let dx=-1;dx<=1;dx++) {
        const list = grid.get(`${bx+dx}_${bz+dz}`)
        if (!list) continue
        for (let k=0;k<list.length;k+=2) {
          const a = list[k], b = list[k+1]
          const ex = b.x-a.x, ez = b.z-a.z
          const t = Math.max(0,Math.min(1,((x-a.x)*ex+(z-a.z)*ez)/(ex*ex+ez*ez||1)))
          const gap = Math.hypot(a.x+ex*t-x,a.z+ez*t-z)
          if (gap<best) {
            best = gap
            measure.y = a.y+(b.y-a.y)*t
          }
        }
      }
      return best
    }
    return measure
  }

  function* prepare(d,center,settings,revision,course,source) {
    const {terrainSize:size,treeReach,maxTrees,coverStride} = settings
    const verts = Math.round(size/step)+1
    let positions = new Float32Array(verts*verts*3)
    const roadAttr = new Float32Array(verts*verts), cutAttr = new Float32Array(verts*verts)
    const coverage = new Uint8Array(verts*verts)
    const ox = center.x-size/2, oz = center.z-size/2
    const [mx0,my0] = toMercator(ox,oz), [mx1] = toMercator(ox+size,oz), [,my1] = toMercator(ox,oz+size)
    const sx = (mx1-mx0)/(verts-1), sy = (my1-my0)/(verts-1)
    const distance = yield* routeIndex(center.x,center.z,size)
    const mask = new Float32Array(verts*verts)
    let covered = 0
    for (let j=0;j<verts;j++) {
      for (let i=0;i<verts;i++) {
        const k = j*verts+i, x = ox+i*step, z = oz+j*step
        const mx = mx0+i*sx, my = my0+j*sy
        let h = groundAt(mx,my,source)
        if (h===undefined) h = fallback(x,z) ?? center.y
        else { covered++; coverage[k] = 1 }
        positions[3*k] = x
        positions[3*k+1] = h
        positions[3*k+2] = z
        mask[k] = sample(mx,my,'mask',source) ?? 0
        const r = distance(x,z), half = distance.y===undefined ? halfRoad : roadHalfWidth(distance.y)
        roadAttr[k] = 1-T.MathUtils.smoothstep(r,half,half+3)
        cutAttr[k] = 1-T.MathUtils.smoothstep(r,half+3,half+18)
        // Tuck the terrain under the pavement so the ribbon never z-fights with the coarser grid.
        positions[3*k+1] -= .45*(1-T.MathUtils.smoothstep(r,half+.3,half+1.5))
      }
      yield
    }
    // Transfer the grid while the worker computes normals and canopy.
    const details = yield {positions,mask,verts}
    positions = details.positions
    const canopyAttr = details.canopy, normals = details.normals

    // Pavement ribbon draped across the true lidar cross-slope.
    const ribbon = [], uv = [], wear = [], idx = []
    const across = [-1,-.5,0,.5,1]
    const first = Math.max(0,d-size*.6), last = Math.min(track.length,d+size*.6)
    let rows = 0, along = 0, previous
    for (let s=first;;s=Math.min(s+2,last)) {
      const p = track.at(s), a = track.at(Math.max(0,s-2)), b = track.at(Math.min(track.length,s+2))
      const side = new T.Vector3(a.z-b.z,0,b.x-a.x).normalize()
      if (previous) along += Math.hypot(p.x-previous.x,p.z-previous.z)
      previous = p
      const half = roadHalfWidth(p.y), worn = roadWear(p.y)
      for (const u of across) {
        const x = p.x+side.x*u*half, z = p.z+side.z*u*half
        const [mx,my] = toMercator(x,z)
        ribbon.push(x,(groundAt(mx,my,source) ?? fallback(x,z) ?? p.y)+.05,z)
        uv.push((u+1)/2,along/24)
        wear.push(worn)
      }
      if (rows) for (let i=0;i<across.length-1;i++) {
        const c = rows*across.length+i, p0 = c-across.length
        idx.push(p0,p0+1,c,p0+1,c+1,c)
      }
      rows++
      if (rows%32===0) yield
      if (s===last) break
    }
    const trees = []
    for (const {data:tile,tx,ty} of source.values()) {
      if (!tile) continue
      let examined = 0
      for (const tree of tile.trees) {
        if (++examined%256===0) yield
        const mx = tx*tileMeters+tree.x, my = ty*tileMeters+tree.y
        const p = toScene(mx,my)
        const far = Math.hypot(p.x-center.x,p.z-center.z)
        if (far>treeReach) continue
        const scale = Math.cos(Math.atan(Math.sinh(my/R)))
        // Crowns overhang the road; keep trunks off the pavement.
        if (distance(p.x,p.z)<halfRoad+1.2) continue
        trees.push({x:p.x,z:p.z,y:groundAt(mx,my,source) ?? 0,h:tree.h,r:tree.r*scale,kind:tree.kind,
          seed:(Math.round(mx*2)*7919+Math.round(my*2)*104729)|0,far})
      }
      yield
    }
    trees.sort((a,b) => a.far-b.far)

    const spots = []
    const ci = Math.round(size/2/step)
    const span = Math.ceil(coverRadius/step)
    for (let j=ci-span;j<=ci+span;j+=coverStride) {
      for (let i=ci-span;i<=ci+span;i+=coverStride) {
        const k = j*verts+i
        if ((i-ci)**2+(j-ci)**2>span*span) continue
        const ny = normals[3*k+1]
        spots.push({x:positions[3*k],y:positions[3*k+1],z:positions[3*k+2],
          nx:normals[3*k],ny,nz:normals[3*k+2],slope:Math.acos(Math.min(1,ny)),
          canopy:canopyAttr[k],road:roadAttr[k],
          seed:(Math.round(positions[3*k]/step)*73856093^Math.round(positions[3*k+2]/step)*19349663)|0})
      }
      yield
    }
    yield* scatter.build(spots)
    return {track:course,version:revision,center,d,positions,roadAttr,cutAttr,canopyAttr,coverage,verts,normals,indices:details.indices,
      ribbon,uv,wear,idx,trees:trees.slice(0,maxTrees),soundTrees:trees.filter(tree => tree.far<105),covered,settings}
  }

  function commit(next) {
    if (next.track!==track || next.version!==version) {
      return false
    }
    const nextGeometry = new T.BufferGeometry()
    nextGeometry.setIndex(new T.BufferAttribute(next.indices,1))
    for (const [name,array,size] of [
      ['position',next.positions,3],['normal',next.normals,3],['road',next.roadAttr,1],
      ['canopy',next.canopyAttr,1],['cut',next.cutAttr,1]
    ]) nextGeometry.setAttribute(name,new T.BufferAttribute(array,size))
    geometry.dispose()
    geometry = terrain.geometry = nextGeometry
    const roadGeometry = new T.BufferGeometry()
    roadGeometry.setAttribute('position',new T.Float32BufferAttribute(next.ribbon,3))
    roadGeometry.setAttribute('uv',new T.Float32BufferAttribute(next.uv,2))
    roadGeometry.setAttribute('wear',new T.Float32BufferAttribute(next.wear,1))
    roadGeometry.setIndex(next.idx)
    roadGeometry.computeVertexNormals()
    road?.geometry.dispose()
    road?.removeFromParent()
    road = new T.Mesh(roadGeometry,roadMaterial)
    road.receiveShadow = true
    group.add(road)
    woods.setLod(next.settings.lod)
    woods.set(next.trees)
    soundTrees = next.soundTrees
    center = next.center
    coverage = next.coverage
    coverageVerts = next.verts
    appliedQuality = next.settings.name
    activeRadius = next.settings.terrainSize/2-10
    roadsideDetails.update(track,next.d,center,activeRadius,ground)
    uniforms.ringCenter.value.set(center.x,center.z)
    uniforms.ringRadius.value = next.covered ? activeRadius : 0
    built = next.version
    invalidate()
    return true
  }

  function update(course,x,z,d) {
    roadsideDetails.focus(x,z)
    if (course!==track) {
      job?.iterator.return()
      job = undefined
      stream.clear()
      roadsideDetails.clear()
      soundTrees = []
      track = course
      center = undefined
      appliedQuality = undefined
      built = -1
      uniforms.ringRadius.value = 0
      version++
    }
    const [mx,my] = toMercator(x,z)
    stream.update(course,d)
    if (![...tiles.values()].some(tile => tile.data)) return
    if (job && (job.version!==version ||
      Math.hypot(job.center.x-x,job.center.z-z)>quality.terrainSize/2-60)) {
      job.iterator.return()
      job = undefined
    }
    const moved = !center || Math.hypot(center.x-x,center.z-z)>30
    if (!failed && !job && (moved || built!==version)) {
      const target = {x,z,y:groundAt(mx,my) ?? fallback(x,z)}
      // Keep a consistent set of loaded tiles throughout a multi-frame build.
      const source = new Map([...tiles].filter(([,tile]) => tile.data)
        .map(([key,{data,tx,ty}]) => [key,{data,tx,ty}]))
      job = {id:++nextJob,version,center:target,iterator:prepare(d,target,quality,version,track,source),waiting:false}
    }
    if (job && !job.waiting) {
      const deadline = performance.now()+4
      do {
        const result = job.iterator.next(job.result)
        job.result = undefined
        if (result.done) {
          job = undefined
          commit(result.value)
          break
        }
        if (result.value) {
          const {positions,mask,verts} = result.value
          job.waiting = true
          worker.postMessage({id:job.id,positions,mask,verts},[positions.buffer,mask.buffer])
          break
        }
      } while (performance.now()<deadline)
      if (job && !job.waiting) invalidate()
    }
  }

  return {group,update,ground,uniforms,
    get soundTrees() { return soundTrees },
    get busy() { return !!job },
    get appliedQuality() { return appliedQuality },
    get radius() { return activeRadius },
    setQuality(value) {
      quality = value
      version++
      job?.iterator.return()
      job = undefined
      invalidate()
    },
    covers:(x,z) => {
      if (built<0 || !center || Math.hypot(center.x-x,center.z-z)>=activeRadius-40) return false
      const size = (coverageVerts-1)*step
      const i = Math.round((x-center.x+size/2)/step), j = Math.round((z-center.z+size/2)/step)
      return coverage[j*coverageVerts+i]===1 && groundAt(...toMercator(x,z))!==undefined
    }}
}
