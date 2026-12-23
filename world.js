import * as T from 'three'
import {parkCityTerrain} from './terrain.js'
import {scenery} from './scenery.js'
import {googleKey} from './google-maps-key.js'
import {land, ringFade} from './land.js'
import {atmosphere,defaultLighting} from './sky.js'
import {adaptiveQuality,qualities,qualitySelection} from './quality.js'
import {createRider} from './rider.js'
import {advanceCrank,advanceWheel,standingEffort} from './rider-motion.js'
import {draftStrength,groupRiders,paceFormationOffset} from './companions.js'
import {resolveSeason,seasonKey,seasonSelection,seasonUniforms,weatherFor,weatherKey} from './seasons.js'
import {snowfall} from './snowfall.js'

// Google tiles use ellipsoid heights; Park City's geoid sits about 17 m below the ellipsoid.
const geoid = -17

const {sin,cos,PI} = Math
const vec = (x,y,z) => new T.Vector3(x,y,z)
function noise(i) {
  const n = sin(i*127.1+311.7)*43758.5453
  return n-Math.floor(n)
}

function surfaceTexture(grainOnly=false) {
  const data = new Uint8Array(512*512*4)
  for (let i=0;i<data.length;i+=4) {
    const x = i/4%512, y = Math.floor(i/2048)
    const grain = grainOnly ? 140+90*noise(i)
      : 150+80*noise(i)+15*sin((x+3*sin(y*.1))*PI/32)+10*cos((y+x)*PI/16)
    data.set([grain,grain,grain,255],i)
  }
  const map = new T.DataTexture(data,512,512)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.generateMipmaps = true
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

// Paint boughs into a shared cutout texture so distant stands stay inexpensive.
function spruceTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 1024
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#654734'
  ctx.fillRect(249,200,14,824)
  ctx.lineCap = 'round'
  for (let i=0;i<280;i++) {
    const t = 1-i/280
    const y = 15+690*t
    const end = (i%2?1:-1)*(7+Math.pow(t,.75)*215)*(.35+.65*noise(i))
    const drop = Math.abs(end)*(.25+.44*noise(-i))
    const color = ['#17251d','#253729','#38472b','#4c582f'][i%4]
    ctx.strokeStyle = color
    ctx.lineWidth = 3+7*t
    ctx.beginPath()
    ctx.moveTo(256,y)
    ctx.quadraticCurveTo(256+end*.65,y+drop,256+end,y+drop*.8)
    ctx.stroke()
    for (let j=0;j<50;j++) {
      const u = j/50
      const x = 256+end*u
      const h = y+drop*u*(2-1.2*u)
      const size = (5+30*t)*(1-u*.6)
      ctx.strokeStyle = j%5 ? color : '#77854c'
      ctx.lineWidth = 2+size*.17
      ctx.beginPath()
      ctx.moveTo(x,h)
      ctx.lineTo(x+Math.sign(end)*size*noise(i+j),h+size*(noise(i*50+j)*2.4-1.3))
      ctx.stroke()
    }
  }
  const map = new T.CanvasTexture(canvas)
  map.colorSpace = T.SRGBColorSpace
  return map
}

const asphalt = surfaceTexture()
const aerialAsphalt = surfaceTexture(true)
const foliage = spruceTexture()

function fernTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 256
  const ctx = canvas.getContext('2d')
  for (let i=0;i<14;i++) {
    const dx = (i%2?1:-1)*(38+202*noise(i))
    const h = (239-Math.abs(dx)*.5)*(.58+.42*noise(i+20))
    const point = t => [255+dx*t,256-h*t*(2.55-1.55*t)]
    const tint = 21+noise(i+100)*18
    for (let j=0;j<22;j++) {
      const t = j/22
      const [x,y] = point(t)
      const [nx,ny] = point(t+1/22)
      ctx.save()
      ctx.translate(x,y)
      ctx.rotate(Math.atan2(ny-y,nx-x))
      ctx.fillStyle = `hsl(${70+noise(i)*16} 47% ${tint*(.32+.85*t)}%)`
      ctx.fillRect(0,-1,Math.hypot(nx-x,ny-y)+1,2)
      const size = 21*Math.sin(PI*t)**.65
      for (const side of [-1,1]) {
        ctx.beginPath()
        ctx.moveTo(0,0)
        ctx.quadraticCurveTo(1,side*size*.75,13,side*size)
        ctx.quadraticCurveTo(6,side*size*.55,3,0)
        ctx.fill()
      }
      ctx.restore()
    }
  }
  const texture = new T.CanvasTexture(canvas)
  texture.colorSpace = T.SRGBColorSpace
  return texture
}
const ferns = fernTexture()

function plants(texture) {
  const vertices = [], uv = [], colors = []
  function add(p,h,width,seed) {
    const shade = .65+noise(seed)*.65
    for (let i=0;i<3;i++) {
      const angle = seed+i*PI/3
      const x = cos(angle)*width, z = sin(angle)*width
      for (const [u,v] of [[0,0],[1,0],[0,1],[1,0],[1,1],[0,1]]) {
        vertices.push(p.x+(u*2-1)*x,p.y+v*h,p.z+(u*2-1)*z)
        uv.push(u,v)
        colors.push(shade,shade,shade)
      }
    }
  }
  function mesh() {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    const obj = new T.Mesh(geometry,new T.MeshBasicMaterial({
      map:texture,vertexColors:true,side:T.DoubleSide,alphaTest:.37
    }))
    obj.castShadow = true
    return obj
  }
  return {add,mesh}
}

// Batch the faceted landscape into one draw call per section.
function landscape() {
  const vertices = [], colors = [], uv = []
  const tint = new T.Color()
  function triangle(a,b,c,color) {
    tint.set(color)
    for (const p of [a,b,c]) {
      vertices.push(p.x,p.y,p.z)
      colors.push(tint.r,tint.g,tint.b)
      uv.push(p.x/9,p.z/9)
    }
  }
  function strip(a,b,c,d,color) {
    triangle(a,b,c,color)
    triangle(c,b,d,color)
  }
  function cone(base,r,h,color,segments=7) {
    const top = base.clone().add(vec(0,h,0))
    const edge = i => base.clone().add(vec(r*cos(i*2*PI/segments),0,r*sin(i*2*PI/segments)))
    for (let i=0;i<segments;i++) triangle(edge(i),top,edge(i+1),color)
  }
  function mesh(ground=false) {
    const geometry = new T.BufferGeometry()
    geometry.setAttribute('position',new T.Float32BufferAttribute(vertices,3))
    geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
    geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
    geometry.computeVertexNormals()
    const mesh = new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide,map:ground?asphalt:null}))
    mesh.receiveShadow = ground
    return mesh
  }
  return {strip,cone,mesh}
}

function mountains(track,center) {
  const land = landscape()
  const elevation = parkCityTerrain(track)
  // Project the highest visible terrain angle onto the distant scenery ring.
  // Ignore nearby samples: the grid spacing is about 1 km.
  const skyline = Array.from({length:240},(_,i) => {
    const angle = i*PI/120
    let slope = -Infinity
    let coverage = 0
    for (let r=1000;r<=7500;r+=200) {
      const y = elevation(center.x+sin(angle)*r,center.z+cos(angle)*r)
      if (y === undefined) continue
      coverage += 200
      slope = Math.max(slope,(y-center.y)/r)
    }
    return {slope:Math.max(-.12,slope),blend:T.MathUtils.smoothstep(coverage,0,1200)}
  })
  for (let layer=0;layer<3;layer++) {
    let previous
    for (let i=0;i<=240;i++) {
      const angle = i*PI/120
      const n = noise(i%240+layer*81)
      const radius = 430+layer*190
      const {slope,blend} = skyline[i%240]
      const background = 57+layer*56+sin(angle*7+layer*3)*28+sin(angle*16)*11+n*24
      const height = T.MathUtils.lerp(background,radius*slope-(2-layer)*22,blend)
      const point = (r,y) => vec(sin(angle)*r,y,cos(angle)*r)
      const row = [point(radius-200,-160),point(radius-55,height-36-n*26),point(radius,height)]
      if (previous) {
        land.strip(previous[0],row[0],previous[1],row[1],['#3e7063','#496376','#638197'][layer])
        land.strip(previous[1],row[1],previous[2],row[2],height>166?'#fffaf2':['#527867','#68798a','#88939c'][layer])
      }
      previous = row
    }
  }
  return land.mesh()
}

function roadside(track,start) {
  const land = landscape()
  const trees = plants(foliage), shrubs = plants(ferns)
  const crowns = []
  let previous
  for (let d=start;d<=start+48;d+=3) {
    const center = track.at(d), before = track.at(d-4), after = track.at(d+4)
    const meadow = 1-T.MathUtils.smoothstep(center.y,1960,2140)
    const right = vec(before.z-after.z,0,after.x-before.x).normalize()
    const point = (offset,h=0) => vec(center.x,center.y+h,center.z).addScaledVector(right,offset)
    const row = [-4.5,-3.85,-3.74,-.12,-.03,.03,.12,3.74,3.85,4.5].map(x => point(x))
    if (previous) {
      const paint = ['#696c70','#fff8de','#515761','#ffbd47','#515761','#ffbd47','#515761','#fff8de','#696c70']
      paint.forEach((color,i) => land.strip(previous[i],previous[i+1],row[i],row[i+1],color))
    }
    for (const side of [-1,1]) {
      const seed = d+side*31
      const slope = side*(.23+.16*sin(d/80))*(1-.85*meadow)
      const ground = [point(side*4.5),point(side*5.2,-.05),point(side*11,slope*5),
        point(side*23,slope*16+noise(seed)*2),point(side*65,-14+noise(seed)*6),point(side*150,-70)]
      row[side<0?'left':'right'] = ground
      if (!previous) continue
      const back = previous[side<0?'left':'right']
      const palette = meadow>.5 ? ['#bda889','#beb270','#cabc70','#a19b5d','#959461']
        : ['#95816c',noise(seed)>.5?'#626034':'#6a633b','#584f34','#454731','#394732']
      palette.forEach((c,i) => land.strip(back[i],back[i+1],ground[i],ground[i+1],c))
      if (side === -1 && slope < -.23) {
        land.strip(previous[0].clone().add(vec(0,.55,0)),row[0].clone().add(vec(0,.55,0)),
          previous[0].clone().add(vec(0,.77,0)),row[0].clone().add(vec(0,.77,0)),'#b5bbc0')
        land.strip(point(-4.6),point(-4.45),point(-4.6,.74),point(-4.45,.74),'#655f55')
      }
      for (let j=0;j<4;j++) {
        const n = noise(seed+j*53)
        const x = 7+j*4+n*3
        const y = (x-6)*slope
        const density = (.35+.2*sin(d/43)+.16*cos(d/19))*(1-.95*meadow)
        if (noise(seed*7+j) < density) {
          const h = 9+noise(seed*13+j)*17
          const tree = point(side*x,y-.7)
          trees.add(tree,h,h*.235,seed+j)
          crowns.push({x:tree.x,z:tree.z,kind:0})
          land.cone(point(side*x,y-1),h*.018,h*.83,'#493327',9)
          land.cone(point(side*x,y-.55),h*.034,2.2,'#473428',9)
        }
      }
      if (noise(seed)<.32) land.cone(point(side*6.4,-.18),.8,.4+noise(seed*4),'#706657',5)
      for (let j=0;j<12-10*meadow;j++) {
        const x = 5.45+noise(seed*51+j)*5.2
        const base = point(side*x,(x-5.2)*slope*.86-.14)
        base.addScaledVector(vec(right.z,0,-right.x),noise(seed-j)*3)
        const size = .45+noise(seed*j)*.95
        shrubs.add(base,size,size,seed+j)
      }
      if (d%48===0) {
        const post = (lo,hi,color) => land.strip(point(side*4.85,lo),point(side*4.96,lo),
          point(side*4.85,hi),point(side*4.96,hi),color)
        post(-.1,.78,'#fcf5df')
        post(.78,.9,'#ff681c')
        post(.9,.94,'#fcf5df')
      }
    }
    previous = row
  }
  const mesh = land.mesh(true)
  mesh.userData.crowns = crowns
  mesh.add(trees.mesh(),shrubs.mesh())
  return mesh
}

function pavement(track,start,elevation,crisp=false) {
  const end = Math.min(start+48,track.length+6), first = Math.max(start,-6)
  if (first>=end) return
  const positions = [], uv = [], colors = [], indices = []
  const offsets = [-5,-3.6,-1.8,0,1.8,3.6,5]
  for (let d=first;;d=Math.min(d+2,end)) {
    const point = track.at(d), a = track.at(d-2), b = track.at(d+2)
    const side = vec(a.z-b.z,0,b.x-a.x).normalize()
    const middle = crisp ? elevation(point.x,point.z,point.y) : undefined
    const row = offsets.map(offset => {
      const x = point.x+side.x*offset, z = point.z+side.z*offset
      return {x,z,y:crisp ? middle : elevation(x,z)}
    })
    if (row.some(p => p.y===undefined)) return
    for (const {x,y,z} of row) {
      positions.push(x,y+(crisp?.06:.17),z)
      uv.push(x/4,z/4)
    }
    const fade = T.MathUtils.smoothstep(Math.min(d,track.length-d),-6,0)
    for (const offset of offsets) {
      if (crisp) colors.push(1.3,1.3,1.3,Math.abs(offset)>4 ? 0 : .9*fade)
      else colors.push(.17,.18,.19,Math.abs(offset)>4 ? 0 : .76*fade)
    }
    const base = positions.length/3-offsets.length
    for (let i=0;base>0 && i<offsets.length-1;i++) {
      const curr = base+i, prev = curr-offsets.length
      indices.push(prev,curr,prev+1,prev+1,curr,curr+1)
    }
    if (d===end) break
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,4))
  geometry.setIndex(indices)
  // Photoreal roads keep Google's paint and gain fine asphalt grain through multiply blending.
  if (crisp) return new T.Mesh(geometry,new T.MeshBasicMaterial({
    map:aerialAsphalt,vertexColors:true,transparent:true,premultipliedAlpha:true,depthWrite:false,
    side:T.DoubleSide,fog:false,blending:T.CustomBlending,blendSrc:T.DstColorFactor,
    blendDst:T.OneMinusSrcAlphaFactor,polygonOffset:true,polygonOffsetFactor:-4,polygonOffsetUnits:-4
  }))
  return new T.Mesh(geometry,new T.MeshBasicMaterial({
    map:aerialAsphalt,vertexColors:true,transparent:true,depthWrite:false,side:T.DoubleSide,fog:false
  }))
}

function companion(jersey,paint,opacity = 1) {
  const rider = createRider({opacity})
  rider.appearance({
    frame:'aero',paint,wheels:'deep',tape:'#172733',jersey,
    bib:'#172733',pattern:'stripe',helmet:'#e9eef2',skin:'medium',
    socks:jersey,shoes:'#27303b'
  })
  return rider
}

export function world(canvas,onError) {
  const renderer = new T.WebGLRenderer({canvas,antialias:true})
  let selected = qualitySelection(localStorage.getItem('velo-utah:quality'))
  let adaptive = adaptiveQuality(), level = selected === 'auto' ? adaptive.level : selected
  canvas.dataset.quality = level
  renderer.setPixelRatio(Math.min(devicePixelRatio,qualities[level].pixelRatio))
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(50,1,.05,1400)
  const sky = atmosphere(renderer,scene)
  sky.quality(qualities[level])
  if (new URLSearchParams(location.search).get('test')==='1') sky.sun.shadow.mapSize.set(256,256)
  sky.set(localStorage.getItem('velo-utah:lighting') ?? defaultLighting)
  const seasonal = seasonUniforms()
  let season = resolveSeason(localStorage.getItem(seasonKey)), weather = localStorage.getItem(weatherKey)==='true'
  seasonal.set(season)
  sky.setSeason(season,weather)
  const snow = snowfall()
  const rider = createRider()
  rider.quality(qualities[level])
  const pace = companion('#14a9db','#08799f')
  const past = companion('#b260e0','#743d9c',.52)
  pace.quality(qualities[level])
  past.quality(qualities[level])
  const pack = groupRiders.map(({jersey,paint}) => {
    const cyclist = companion(jersey,paint)
    cyclist.quality(qualities[level])
    cyclist.body.visible = false
    return cyclist
  })
  const labelLayer = document.createElement('div')
  labelLayer.className = 'rider-labels'
  const labels = groupRiders.map(({jersey}) => {
    const label = document.createElement('div')
    label.style.setProperty('--jersey',jersey)
    label.className = 'rider-label'
    label.hidden = true
    labelLayer.append(label)
    return label
  })
  document.body.append(labelLayer)
  const draftMaterial = new T.MeshBasicMaterial({
    color:'#74e4f3',transparent:true,opacity:0,depthWrite:false
  })
  const draftWake = new T.Group()
  for (const x of [-.14,0,.14]) {
    const stream = new T.Mesh(new T.CylinderGeometry(.008,.034,1,6,1,true),draftMaterial)
    stream.position.x = x
    draftWake.add(stream)
  }
  scene.add(rider.body,pace.body,past.body,...pack.map(cyclist => cyclist.body),draftWake,snow.points)
  const fallback = new T.Group()
  const roads = new T.Group()
  scene.add(fallback,roads)
  const chunks = new Map()
  let current, peaks, lastDistance, lastCinema, lastPace, lastPast, lastGroup, redraw = true, mode, skyLook
  let phase = .75, roll = 0, stand = 0, look = 0, effort = 0
  const photos = scenery(scene,renderer,() => { redraw = true },seasonal.uniforms)
  const terrain = land(() => { redraw = true },(x,z) => photos.elevation(x,z),qualities[level],onError,seasonal.uniforms)
  if (terrain) scene.add(terrain.group)
  let previousFrame, warmUntil = performance.now()+5000
  function applyQuality(name) {
    if (level === name) return
    level = name
    canvas.dataset.quality = level
    const config = qualities[level]
    renderer.setPixelRatio(Math.min(devicePixelRatio,config.pixelRatio))
    sky.quality(config)
    rider.quality(config)
    pace.quality(config)
    past.quality(config)
    for (const cyclist of pack) cyclist.quality(config)
    terrain?.setQuality(config)
    adaptive.reset()
    previousFrame = undefined
    warmUntil = performance.now()+5000
    redraw = true
  }
  let real
  const key = googleKey()
  if (key) import('./photoreal.js').then(({photoreal}) => {
    real = photoreal(key,camera,renderer,() => { redraw = true })
    scene.add(real.group)
    redraw = true
  }).catch(error => onError(`Photorealistic scenery is unavailable: ${error.message}`))
  const credits = document.getElementById('credits')
  function resize() {
    camera.aspect = canvas.clientWidth/canvas.clientHeight
    camera.updateProjectionMatrix()
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false)
    lastDistance = undefined
  }
  new ResizeObserver(resize).observe(canvas)
  // Three.js resets its GPU caches first. The next draw reuploads the scene and fills the render targets.
  canvas.addEventListener('webglcontextrestored',resize)
  function draw(track,d,{cadence,dt,grade,watts,cinema,companions}) {
    if (renderer.getContext().isContextLost()) return
    const now = performance.now()
    if (selected === 'auto' && dt && !document.hidden && !terrain?.busy && now >= warmUntil) {
      if (previousFrame !== undefined) applyQuality(adaptive.sample(now-previousFrame))
      previousFrame = now
    } else {
      previousFrame = undefined
      if (!dt || document.hidden) { adaptive.reset(); warmUntil = now+5000 }
    }
    const groupKey = companions.group.reduce((sum,rider) => sum+rider.distance,companions.group.length)
    const targetStand = standingEffort(cadence,grade,watts)
    if (!redraw && current === track && d === lastDistance && lastCinema === cinema &&
      companions.pace === lastPace && companions.past === lastPast && groupKey === lastGroup &&
      (!dt || (!cadence && stand < .001 && effort < .001))) return
    redraw = false
    const refreshSkyline = current !== track || Math.floor(lastDistance/48) !== Math.floor(d/48)
    const traveled = current === track && Number.isFinite(lastDistance) ? Math.max(0,d-lastDistance) : 0
    lastDistance = d
    lastCinema = cinema
    lastPace = companions.pace
    lastPast = companions.past
    lastGroup = groupKey
    const start = Math.floor(d/48)*48
    const point = track.at(d)
    photos.setCenter(point.x,point.z)
    if (refreshSkyline) photos.update(track,point.x,point.z)
    if (terrain) {
      terrain.update(track,point.x,point.z,d)
      if (terrain.appliedQuality) canvas.dataset.terrainQuality = terrain.appliedQuality
      else delete canvas.dataset.terrainQuality
      // Aerial tiles stay as the far landscape and dissolve where the lidar terrain takes over.
      photos.group.traverse(obj => obj.material && ringFade(obj.material,terrain.uniforms,false))
    }
    const authored = terrain?.covers(point.x,point.z)
    if (terrain) terrain.uniforms.ringRadius.value = authored ? terrain.radius : 0
    // Probe from just above the GPS road height so overhanging canopy is not mistaken for pavement.
    const probe = (x,z,y) => real.ground(x,z,y+geoid+8) ?? real.ground(x,z)
    if (real && !authored) real.place(track,point.x,point.z)
    const roadY = real && !authored && !real.failed ? probe(point.x,point.z,point.y) : undefined
    const next = authored ? 'authored' : roadY!==undefined ? 'photoreal'
      : photos.elevation(point.x,point.z)!==undefined ? 'aerial' : 'procedural'
    const aerial = next==='aerial', live = next==='photoreal'
    photos.group.visible = aerial || authored
    roads.visible = aerial
    fallback.visible = next==='procedural'
    if (real) real.group.visible = live
    if (terrain) terrain.group.visible = authored
    if (next !== mode) {
      canvas.dataset.scenery = next
      camera.near = live ? 1 : authored ? .1 : .05
      camera.far = live ? 20000 : aerial || authored ? 16500 : 1400
      camera.updateProjectionMatrix()
    }
    for (const [key,mesh] of chunks) {
      if (next!==mode || current !== track || key < start-48 || key > start+432) {
        mesh.removeFromParent()
        mesh.traverse(obj => {
          obj.geometry.dispose()
          obj.material.dispose()
        })
        chunks.delete(key)
      }
    }
    current = track
    // Rebuild the road overlay whenever finer tiles finish so it hugs the refined surface.
    if (live && real.settled()) for (const [key,mesh] of chunks) {
      mesh.removeFromParent()
      mesh.geometry.dispose()
      mesh.material.dispose()
      chunks.delete(key)
    }
    const proceduralAhead = next==='procedural' ? qualities[level].proceduralAhead : 432
    for (let key=start-48;!authored && key<=start+(live?192:aerial?432:proceduralAhead);key+=48) {
      if (chunks.has(key)) continue
      const mesh = live ? pavement(track,key,probe,true)
        : aerial ? pavement(track,key,photos.elevation) : roadside(track,key)
      if (!mesh) continue
      chunks.set(key,mesh)
      if (live) scene.add(mesh)
      else if (aerial) roads.add(mesh)
      else fallback.add(mesh)
    }
    const position = distance => {
      const {x,y,z} = track.at(Math.max(0,Math.min(track.length,distance)))
      if (authored) return vec(x,terrain.ground(x,z) ?? photos.elevation(x,z) ?? y,z)
      return vec(x,aerial ? photos.elevation(x,z) ?? photos.elevation(point.x,point.z) : live ? y+roadY-point.y : y,z)
    }
    const forward = position(d+3).sub(position(d-3)).normalize()
    const right = forward.clone().cross(vec(0,1,0)).normalize()
    const center = position(d).addScaledVector(right,1.75)
    if (aerial) center.y = (photos.elevation(center.x,center.z) ?? center.y)+.2
    if (live) center.y = (probe(center.x,center.z,point.y) ?? roadY)+.05
    if (authored) center.y = (terrain.ground(center.x,center.z) ?? center.y)+.05
    phase = advanceCrank(phase,cadence,dt)
    roll = advanceWheel(roll,traveled)
    const blend = 1-Math.exp(-7*dt)
    stand += (targetStand-stand)*blend
    effort += (Number(cadence > 0)-effort)*blend
    look = (look+dt*1.3)%(2*PI)
    const ahead = position(d+12).sub(position(d+3)).normalize()
    rider.pose(phase,-roll,stand,look,ahead.dot(right),effort,grade)
    rider.body.position.copy(center)
    rider.body.rotation.set(Math.asin(forward.y),Math.atan2(-forward.x,-forward.z),0,'YXZ')
    const riders = [[pace,companions.pace,1.55],[past,companions.past,-1.1],
      ...pack.map((cyclist,i) => [cyclist,companions.group[i]?.distance,companions.group[i]?.lane])]
    const projected = vec(0,0,0), riderLabels = []
    riders.forEach(([cyclist,distance,defaultOffset],index) => {
      cyclist.body.visible = distance != null
      const label = labels[index-2]
      if (label) label.hidden = distance == null
      if (distance == null) return
      const direction = position(distance+3).sub(position(distance-3)).normalize()
      const side = direction.clone().cross(vec(0,1,0)).normalize()
      const offset = cyclist === pace ? paceFormationOffset(distance-d) : defaultOffset
      const location = position(distance).addScaledVector(side,offset)
      const routePoint = track.at(distance)
      if (aerial) location.y = (photos.elevation(location.x,location.z) ?? location.y)+.2
      if (live) location.y = (probe(location.x,location.z,routePoint.y) ?? location.y)+.05
      if (authored) location.y = (terrain.ground(location.x,location.z) ?? location.y)+.05
      const turn = position(distance+12).sub(position(distance+3)).normalize().dot(side)
      cyclist.pose(phase,-advanceWheel(0,distance),0,look,turn,effort,track.grade(distance))
      cyclist.body.position.copy(location)
      cyclist.body.rotation.set(Math.asin(direction.y),Math.atan2(-direction.x,-direction.z),0,'YXZ')
      if (label) {
        const info = companions.group[index-2]
        projected.copy(location)
        projected.y += 2.1
        riderLabels.push([label,projected.clone(),`${info.name} · ${info.watts} W`,distance-d])
      }
    })
    const draftInfo = companions.draft
    const draft = draftInfo?.strength ?? 0
    draftWake.visible = draft > 0
    canvas.dataset.drafting = draft > 0 ? 'active' : 'inactive'
    if (draft > 0) {
      const leader = draftInfo.id === 'Pace partner' ? pace.body
        : pack[groupRiders.findIndex(rider => rider.name === draftInfo.id)].body
      const flow = center.clone().sub(leader.position)
      const length = flow.length()
      draftWake.position.copy(leader.position).lerp(center,.5)
      draftWake.position.y += .78
      draftWake.quaternion.setFromUnitVectors(vec(0,1,0),flow.normalize())
      draftWake.scale.y = length
      draftMaterial.opacity = .38*draft
    }
    // Photoreal mode sits higher and further back: Google's capture is sharpest from above.
    camera.position.copy(center).addScaledVector(forward,live?(cinema?-7:-8.5):cinema?-4.7:-5.9)
      .addScaledVector(right,cinema?-.2:-.78)
    camera.position.y += live?(cinema?3:3.3):cinema?1.92:2.04
    if (aerial) camera.position.y = Math.max(camera.position.y,
      (photos.elevation(camera.position.x,camera.position.z) ?? center.y)+1.4)
    if (authored) camera.position.y = Math.max(camera.position.y,
      (terrain.ground(camera.position.x,camera.position.z) ?? center.y)+1.4)
    if (live) camera.position.y = Math.max(camera.position.y,
      (real.ground(camera.position.x,camera.position.z,camera.position.y+2) ?? center.y)+1.4)
    const target = center.clone().addScaledVector(forward,live?14:6).addScaledVector(right,cinema?.2:.38)
    target.y += live?.6:cinema?.91:.14
    camera.lookAt(target)
    if (skyLook) {
      // test hook: aim at the sun (yaw ignored) or offset the ride view, to frame the sky
      if (skyLook.sun) camera.lookAt(camera.position.clone().add(sky.sun.position.clone().sub(sky.sun.target.position)))
      else camera.rotateY(skyLook.yaw)
      camera.rotateX(skyLook.pitch)
    }
    camera.updateMatrixWorld()
    // Nearest riders claim label space first so crowded packs stay readable.
    const placed = []
    for (const [label,spot,words,gap] of riderLabels.sort((a,b) => Math.abs(a[3])-Math.abs(b[3]))) {
      spot.project(camera)
      const x = Math.round((spot.x+1)/2*canvas.clientWidth), y = Math.round((1-spot.y)/2*canvas.clientHeight)
      label.hidden = spot.z > 1 || x < 0 || x > canvas.clientWidth || gap < -8 || gap > 40 ||
        placed.some(([px,py]) => Math.abs(px-x) < 84 && Math.abs(py-y) < 18)
      if (label.hidden) continue
      placed.push([x,y])
      if (label.textContent !== words) label.textContent = words
      label.style.transform = `translate(${x}px,${y}px) translate(-50%,-100%)`
    }
    sky.follow(camera,center)
    photos.setLight(sky.sun)
    if (next==='procedural' && (refreshSkyline || mode!=='procedural')) {
      if (peaks) {
        fallback.remove(peaks)
        peaks.geometry.dispose()
        peaks.material.dispose()
      }
      peaks = mountains(track,center)
      fallback.add(peaks)
    }
    if (next==='procedural') peaks.position.copy(center)
    mode = next
    if (real) {
      real.update()
      const text = live ? real.credits() : ''
      if (credits && credits.textContent!==text) credits.textContent = text
    }
    const conditions = weatherFor(season,weather,sky.preset)
    snow.update(now,point.y,season,conditions==='snow',qualities[level],renderer.getPixelRatio())
    sky.render(camera)
    canvas.dataset.season = season.name
  }
  draw.soundTrees = () => {
    if (mode === 'authored') return terrain.soundTrees
    if (mode !== 'procedural') return []
    const chunk = Math.floor(lastDistance/48)*48
    return [chunk-48,chunk,chunk+48,chunk+96].flatMap(key => chunks.get(key)?.userData.crowns ?? [])
  }
  draw.setSkyLook = look => { skyLook = look; redraw = true }
  draw.lighting = name => {
    sky.set(name)
    localStorage.setItem('velo-utah:lighting',name)
    redraw = true
  }
  draw.stats = () => ({
    ...renderer.info.memory,programs:renderer.info.programs.length,frame:renderer.info.render.frame,
    drawCalls:renderer.info.render.calls,triangles:renderer.info.render.triangles,
    lighting:sky.preset,contextLost:renderer.getContext().isContextLost()
  })
  draw.cellArrays = () => terrain?.group.getObjectByName('groundcover').children
    .filter(mesh => mesh.geometry?.attributes.aCell).map(mesh => mesh.geometry.attributes.aCell.array) ?? []
  draw.appearance = settings => {
    rider.appearance(settings)
    redraw = true
  }
  draw.season = value => {
    const choice = seasonSelection(value)
    season = resolveSeason(choice)
    seasonal.set(season)
    sky.setSeason(season,weather)
    localStorage.setItem(seasonKey,choice)
    redraw = true
  }
  draw.weather = enabled => {
    weather = enabled
    sky.setSeason(season,weather)
    localStorage.setItem(weatherKey,String(enabled))
    redraw = true
  }
  draw.quality = name => {
    selected = qualitySelection(name)
    localStorage.setItem('velo-utah:quality',selected)
    adaptive = adaptiveQuality()
    if (selected === 'auto') applyQuality(adaptive.level)
    else applyQuality(selected)
    adaptive.reset()
    previousFrame = undefined
    warmUntil = performance.now()+5000
  }
  return draw
}
