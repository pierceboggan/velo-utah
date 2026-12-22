import * as T from 'three'
import {cells, decodeTile, tileMeters} from './lidar-grid.js'
import {forest} from './trees.js'
import {cover, terrainMaterial} from './groundcover.js'
import {roadside} from './roadside.js'
import {halfRoad,roadHalfWidth,roadWear} from './road-profile.js'

const R = 6378137, deg = Math.PI/180
const files = new Map(Object.entries(import.meta.glob('./lidar/*.lid',{
  eager:true,import:'default',query:'?url&no-inline'
})).map(([path,url]) => [path.slice('./lidar/'.length,-4),url]))

export const hasLand = files.size>0

// Rider-centred terrain window; it fades out into the aerial-photo tiles beyond.
const size = 420, step = 1.25, verts = Math.round(size/step)+1
export const landRadius = size/2-10
const coverRadius = 70, treeReach = 210, maxTrees = 5000

function asphalt(ctx,base,spread) {
  const image = ctx.createImageData(256,512)
  for (let i=0;i<image.data.length;i+=4) {
    const n = Math.random(), speck = Math.random()<.03 ? 40 : 0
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

async function fetchTile(url,signal) {
  const response = await fetch(url,{signal})
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  return decodeTile(new Uint8Array(await new Response(stream).arrayBuffer()))
}

function roadTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  asphalt(ctx,62,26)
  // Across: u 0..1 spans the full pavement; along: v repeats every 12 m.
  ctx.globalAlpha = .9
  ctx.fillStyle = '#e8e2cf'
  ctx.fillRect(9,0,5,512)
  ctx.fillRect(242,0,5,512)
  ctx.fillStyle = '#d9a72a'
  ctx.fillRect(123,0,4,512)
  ctx.fillRect(130,0,4,512)
  ctx.globalAlpha = .225
  ctx.fillStyle = '#17181a'
  for (let i=0;i<40;i++) {
    ctx.beginPath()
    ctx.ellipse(40+Math.random()*176,Math.random()*512,4+Math.random()*30,1+Math.random()*3,Math.random()*.4-.2,0,7)
    ctx.fill()
  }
  return canvasMap(canvas)
}

// Old, oxidized chip-seal: lighter grey, tar-sealed cracks and patches, no paint.
function wornRoadTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 512
  const ctx = canvas.getContext('2d')
  asphalt(ctx,80,26)
  ctx.globalAlpha = .08
  for (let i=0;i<26;i++) {
    ctx.fillStyle = Math.random()<.5 ? '#3a3b3d' : '#c4beb2'
    ctx.beginPath()
    ctx.ellipse(Math.random()*256,Math.random()*512,10+Math.random()*50,6+Math.random()*30,Math.random(),0,7)
    ctx.fill()
  }
  ctx.globalAlpha = .7
  ctx.strokeStyle = '#2b2c2e'
  ctx.lineCap = 'round'
  for (let i=0;i<12;i++) {
    let x = 20+Math.random()*216, y = Math.random()*512
    ctx.lineWidth = 1+Math.random()*1.5
    ctx.beginPath()
    ctx.moveTo(x,y)
    const across = Math.random()<.4
    for (let j=0;j<8;j++) {
      x += across ? 8+Math.random()*10 : Math.random()*10-5
      y += across ? Math.random()*8-4 : 8+Math.random()*14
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

export function land(invalidate,fallback) {
  if (!hasLand) return
  const group = new T.Group()
  const tiles = new Map()
  const uniforms = {ringCenter:{value:new T.Vector2()},ringRadius:{value:0}}
  let track, center, version = 0, built = -1

  const toMercator = (x,z) => {
    const {lon,lat} = track.unproject(x,z)
    return [R*lon*deg,R*Math.log(Math.tan(Math.PI/4+lat*deg/2))]
  }
  const toScene = (mx,my) => track.project(mx/R/deg,(2*Math.atan(Math.exp(my/R))-Math.PI/2)/deg)

  function sample(mx,my,field) {
    const gx = mx/tileMeters*cells, gy = my/tileMeters*cells
    const tx = Math.floor(gx/cells), ty = Math.floor(gy/cells)
    const tile = tiles.get(`${tx}_${ty}`)?.data
    if (!tile) return
    return tile[field][Math.min(cells-1,Math.floor(gy-ty*cells))*cells+Math.min(cells-1,Math.floor(gx-tx*cells))]
  }

  // Bilinear bare-earth height from lidar, in the same NAVD88 meters as the route and DEM.
  function groundAt(mx,my) {
    const gx = mx/tileMeters*cells-.5, gy = my/tileMeters*cells-.5
    const x0 = Math.floor(gx), y0 = Math.floor(gy), s = gx-x0, t = gy-y0
    const h = (dx,dy) => sample((x0+dx+.5)*tileMeters/cells,(y0+dy+.5)*tileMeters/cells,'ground')
    const a = h(0,0), b = h(1,0), c = h(0,1), d = h(1,1)
    if (a===undefined || b===undefined || c===undefined || d===undefined) return a ?? b ?? c ?? d
    return (a*(1-s)+b*s)*(1-t)+(c*(1-s)+d*s)*t
  }
  const ground = (x,z) => track && groundAt(...toMercator(x,z))

  const geometry = new T.BufferGeometry()
  const positions = new Float32Array(verts*verts*3)
  const roadAttr = new Float32Array(verts*verts), canopyAttr = new Float32Array(verts*verts)
  const cutAttr = new Float32Array(verts*verts)
  const indices = []
  for (let j=0;j<verts-1;j++) for (let i=0;i<verts-1;i++) {
    const a = j*verts+i, b = a+1, c = a+verts, d = c+1
    indices.push(a,c,b,b,c,d)
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  geometry.setAttribute('road',new T.BufferAttribute(roadAttr,1))
  geometry.setAttribute('canopy',new T.BufferAttribute(canopyAttr,1))
  geometry.setAttribute('cut',new T.BufferAttribute(cutAttr,1))
  const material = terrainMaterial()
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
  const woods = forest(), scatter = cover()
  const roadsideDetails = roadside()
  group.add(woods.group,scatter.group,roadsideDetails.group)

  // Distance from (x,z) to the route centreline, using a hash of nearby route segments.
  function routeIndex(cx,cz) {
    const bucket = 16, grid = new Map()
    const reach = size*.75
    for (let i=0;i<track.path.length-1;i++) {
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
          const d = Math.hypot(a.x+ex*t-x,a.z+ez*t-z)
          if (d<best) {
            best = d
            measure.y = a.y+(b.y-a.y)*t
          }
        }
      }
      return best
    }
    return measure
  }

  function rebuild(d) {
    const ox = center.x-size/2, oz = center.z-size/2
    const [mx0,my0] = toMercator(ox,oz), [mx1] = toMercator(ox+size,oz), [,my1] = toMercator(ox,oz+size)
    const sx = (mx1-mx0)/(verts-1), sy = (my1-my0)/(verts-1)
    const distance = routeIndex(center.x,center.z)
    const mask = new Float32Array(verts*verts)
    let covered = 0
    for (let j=0;j<verts;j++) for (let i=0;i<verts;i++) {
      const k = j*verts+i, x = ox+i*step, z = oz+j*step
      const mx = mx0+i*sx, my = my0+j*sy
      let h = groundAt(mx,my)
      if (h===undefined) h = fallback(x,z) ?? center.y
      else covered++
      positions[3*k] = x
      positions[3*k+1] = h
      positions[3*k+2] = z
      mask[k] = sample(mx,my,'mask') ?? 0
      const r = distance(x,z), half = distance.y===undefined ? halfRoad : roadHalfWidth(distance.y)
      roadAttr[k] = 1-T.MathUtils.smoothstep(r,half,half+3)
      cutAttr[k] = 1-T.MathUtils.smoothstep(r,half+3,half+18)
      // Tuck the terrain under the pavement so the ribbon never z-fights with the coarser grid.
      positions[3*k+1] -= .45*(1-T.MathUtils.smoothstep(r,half+.3,half+1.5))
    }
    // Spread the vegetation mask so ground under and beside crowns reads as forest floor.
    for (let j=0;j<verts;j++) for (let i=0;i<verts;i++) {
      let sum = 0, n = 0
      for (let dj=-2;dj<=2;dj++) for (let di=-2;di<=2;di++) {
        const jj = j+dj, ii = i+di
        if (jj<0 || ii<0 || jj>=verts || ii>=verts) continue
        sum += mask[jj*verts+ii]
        n++
      }
      canopyAttr[j*verts+i] = Math.min(1,1.6*sum/n)
    }
    geometry.attributes.position.needsUpdate = true
    geometry.attributes.road.needsUpdate = true
    geometry.attributes.canopy.needsUpdate = true
    geometry.attributes.cut.needsUpdate = true
    geometry.computeVertexNormals()
    uniforms.ringCenter.value.set(center.x,center.z)
    uniforms.ringRadius.value = covered ? landRadius : 0

    // Pavement ribbon draped across the true lidar cross-slope.
    road?.geometry.dispose()
    road?.removeFromParent()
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
        ribbon.push(x,(ground(x,z) ?? fallback(x,z) ?? p.y)+.05,z)
        uv.push((u+1)/2,along/12)
        wear.push(worn)
      }
      if (rows) for (let i=0;i<across.length-1;i++) {
        const c = rows*across.length+i, p0 = c-across.length
        idx.push(p0,p0+1,c,p0+1,c+1,c)
      }
      rows++
      if (s===last) break
    }
    const roadGeometry = new T.BufferGeometry()
    roadGeometry.setAttribute('position',new T.Float32BufferAttribute(ribbon,3))
    roadGeometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    roadGeometry.setAttribute('wear',new T.Float32BufferAttribute(wear,1))
    roadGeometry.setIndex(idx)
    roadGeometry.computeVertexNormals()
    road = new T.Mesh(roadGeometry,roadMaterial)
    road.receiveShadow = true
    group.add(road)

    const trees = []
    for (const {data:tile,tx,ty} of tiles.values()) {
      if (!tile) continue
      for (const tree of tile.trees) {
        const mx = tx*tileMeters+tree.x, my = ty*tileMeters+tree.y
        const p = toScene(mx,my)
        const far = Math.hypot(p.x-center.x,p.z-center.z)
        if (far>treeReach) continue
        const scale = Math.cos(Math.atan(Math.sinh(my/R)))
        // Crowns overhang the road; keep trunks off the pavement.
        if (distance(p.x,p.z)<halfRoad+1.2) continue
        trees.push({x:p.x,z:p.z,y:groundAt(mx,my) ?? 0,h:tree.h,r:tree.r*scale,kind:tree.kind,
          seed:(Math.round(mx*2)*7919+Math.round(my*2)*104729)|0,far})
      }
    }
    trees.sort((a,b) => a.far-b.far)
    woods.set(trees.slice(0,maxTrees))

    const spots = []
    const normals = geometry.attributes.normal
    const ci = Math.round(size/2/step)
    const span = Math.ceil(coverRadius/step)
    for (let j=ci-span;j<=ci+span;j++) for (let i=ci-span;i<=ci+span;i++) {
      const k = j*verts+i
      if ((i-ci)**2+(j-ci)**2>span*span) continue
      const ny = normals.getY(k)
      spots.push({x:positions[3*k],y:positions[3*k+1],z:positions[3*k+2],
        nx:normals.getX(k),ny,nz:normals.getZ(k),slope:Math.acos(Math.min(1,ny)),
        canopy:canopyAttr[k],road:roadAttr[k],
        seed:(Math.round(positions[3*k]/step)*73856093^Math.round(positions[3*k+2]/step)*19349663)|0})
    }
    scatter.set(spots)
    roadsideDetails.update(track,d,center,landRadius,ground)
    built = version
    invalidate()
  }

  function update(course,x,z,d) {
    if (course!==track) {
      for (const tile of tiles.values()) tile.controller?.abort()
      tiles.clear()
      roadsideDetails.clear()
      track = course
      center = undefined
      version++
    }
    const [mx,my] = toMercator(x,z)
    const pad = size*.9
    for (let tx=Math.floor((mx-pad)/tileMeters);tx<=Math.floor((mx+pad)/tileMeters);tx++)
      for (let ty=Math.floor((my-pad)/tileMeters);ty<=Math.floor((my+pad)/tileMeters);ty++) {
        const key = `${tx}_${ty}`, url = files.get(key)
        if (!url || tiles.has(key)) continue
        const tile = {tx,ty,controller:new AbortController()}
        tiles.set(key,tile)
        fetchTile(url,tile.controller.signal).then(result => {
          tile.data = result
          tile.controller = undefined
          version++
          invalidate()
        }).catch(error => {
          if (!tile.controller?.signal.aborted) console.warn(`Unable to load lidar ${key}`,error)
        })
      }
    for (const [key,tile] of tiles) {
      if (Math.max(Math.abs((tile.tx+.5)*tileMeters-mx),Math.abs((tile.ty+.5)*tileMeters-my))>pad*1.6) {
        tile.controller?.abort()
        tiles.delete(key)
      }
    }
    if (![...tiles.values()].some(tile => tile.data)) return
    const moved = !center || Math.hypot(center.x-x,center.z-z)>30
    // Rebuild when the rider moves on, or when tiles arrive (at most once every few frames).
    if (moved || built!==version && performance.now()-(update.last ?? 0)>400) {
      center = {x,z,y:groundAt(mx,my) ?? fallback(x,z)}
      update.last = performance.now()
      rebuild(d)
    }
  }

  return {group,update,ground,uniforms,
    covers:(x,z) => track!==undefined && groundAt(...toMercator(x,z))!==undefined}
}
