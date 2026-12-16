import * as T from 'three'
import {parkCityTerrain} from './terrain.js'

const {sin,cos,PI} = Math
const vec = (x,y,z) => new T.Vector3(x,y,z)
function noise(i) {
  const n = sin(i*127.1+311.7)*43758.5453
  return n-Math.floor(n)
}

function surfaceTexture() {
  const data = new Uint8Array(512*512*4)
  for (let i=0;i<data.length;i+=4) {
    const x = i/4%512, y = Math.floor(i/2048)
    const grain = 150+80*noise(i)+15*sin((x+3*sin(y*.1))*PI/32)+10*cos((y+x)*PI/16)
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
          trees.add(point(side*x,y-.7),h,h*.235,seed+j)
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
  mesh.add(trees.mesh(),shrubs.mesh())
  return mesh
}

function cyclist() {
  const body = new T.Group()
  const black = '#151d2c', jersey = '#ef572a', skin = '#bf7851'
  function part(geometry,color,position) {
    const obj = new T.Mesh(geometry,new T.MeshStandardMaterial({color,roughness:.78}))
    obj.position.copy(position)
    body.add(obj)
    return obj
  }
  function oval(p,x,y,z,color) {
    const obj = part(new T.SphereGeometry(1,16,12),color,p)
    obj.scale.set(x,y,z)
    return obj
  }
  function align(obj,a,b) {
    obj.position.lerpVectors(a,b,.5)
    obj.scale.y = a.distanceTo(b)
    obj.quaternion.setFromUnitVectors(vec(0,1,0),b.clone().sub(a).normalize())
  }
  function bar(a,b,r,color,r2=r) {
    const obj = part(new T.CylinderGeometry(r2,r,1,10),color,a)
    align(obj,a,b)
    return obj
  }
  const axle = vec(0,.34,.52), hub = vec(0,.34,-.52), crank = vec(0,.29,.1)
  const saddle = vec(0,.99,.2), stem = vec(0,.93,-.41)
  for (const p of [axle,hub]) {
    for (const [r,t,c] of [[.32,.022,black],[.29,.009,'#aab6c2']])
      part(new T.TorusGeometry(r,t,8,48),c,p).rotation.y = PI/2
    for (let i=0;i<10;i++) bar(p,p.clone().add(vec(0,.29*sin(i*PI/5),.29*cos(i*PI/5))),.002,'#9ba3aa')
  }
  for (const [a,b] of [[axle,crank],[axle,saddle],[saddle,crank],[stem,hub],[crank,stem],[saddle,stem]])
    bar(a,b,.021,'#202a36')
  bar(vec(-.23,.93,-.42),vec(.23,.93,-.42),.02,black)
  oval(saddle,.105,.04,.15,black)
  oval(vec(0,.94,.33),.034,.022,.025,'#ff1811')
  oval(vec(0,1.08,.16),.191,.147,.18,black)
  bar(vec(0,1.1,.16),vec(0,1.43,-.23),.157,jersey,.214)
  bar(vec(0,1.13,.124),vec(0,1.16,.09),.168,'#ffb63c',.173)
  oval(vec(0,1.55,-.32),.116,.145,.125,skin)
  oval(vec(0,1.66,-.32),.15,.126,.188,black)
  for (const x of [-.072,0,.072]) oval(vec(x,1.702,-.293),.018,.082,.151,'#38404a')
  for (const x of [-.065,.065])
    bar(vec(x,1.14,.29),vec(x,1.26,.19),.005,'#a73516')
  const pedals = [-1,1].map(side => {
    const x = side*.109
    const shoulder = vec(side*.175,1.4,-.2), elbow = vec(side*.268,1.14,-.24)
    bar(shoulder,elbow,.085,jersey,.06)
    oval(shoulder,.085,.085,.085,jersey)
    bar(elbow,vec(side*.22,.94,-.44),.056,skin,.035)
    oval(vec(side*.22,.94,-.44),.05,.05,.07,black)
    const hip = vec(x,1.06,.16)
    const thigh = bar(hip,crank,.1,black,.069), calf = bar(hip,crank,.064,skin,.036)
    const sock = bar(hip,crank,.043,black), arm = bar(crank,hip,.014,black)
    const shoe = oval(crank,.056,.052,.132,black)
    return phase => {
      const foot = vec(x,.34+side*.167*cos(phase),.1-side*.167*sin(phase))
      const mid = hip.clone().lerp(foot,.5)
      const bend = Math.sqrt(Math.max(0,.46**2-hip.distanceToSquared(mid)))
      const knee = mid.add(vec(0,hip.z-foot.z,foot.y-hip.y).normalize().multiplyScalar(bend))
      align(thigh,hip,knee)
      align(calf,knee,foot)
      align(sock,foot,foot.clone().lerp(knee,.34))
      align(arm,vec(x,.29,.1),foot)
      shoe.position.copy(foot)
    }
  })
  body.children.forEach(part => part.castShadow = true)
  return {body,pedals}
}

// Sample scene depth toward the sun to scatter light through canopy gaps.
function atmosphere(renderer) {
  const target = new T.WebGLRenderTarget(1,1,{depthTexture:new T.DepthTexture(1,1),samples:2})
  const screen = new T.Scene()
  const ortho = new T.OrthographicCamera(-1,1,1,-1,0,1)
  const light = vec(0,0,0)
  const material = new T.ShaderMaterial({
    uniforms:{image:{value:target.texture},depth:{value:target.depthTexture},light:{value:light}},
    vertexShader:`varying vec2 coords; void main(){coords=uv;gl_Position=vec4(position.xy,0.,1.);}`,
    fragmentShader:`
      varying vec2 coords;
      uniform sampler2D image,depth;
      uniform vec3 light;
      float distanceAt(vec2 p){
        return .05/(1.-texture2D(depth,p).r*(1.-.05/1400.));
      }
      void main(){
        vec3 color=texture2D(image,coords).rgb;
        float dist=distanceAt(coords);
        vec2 delta=light.xy-coords;
        float glow=light.z*exp(-length(delta*vec2(1.55,1.)) * 2.7);
        float rays=0.;
        if(glow>.012){
          float jitter=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));
          for(int i=0;i<18;i++){
            vec2 uv=coords+delta*((float(i)+jitter)*.039);
            rays+=smoothstep(14.,95.,distanceAt(uv))/18.;
          }
        }
        float mist=1.-exp(-max(0.,dist-4.)*(.0028+.018*glow));
        color=mix(color,mix(vec3(.67,.73,.75),vec3(1.,.81,.58),light.z),mist*.87);
        color+=vec3(1.,.75,.45)*glow*(.1+1.12*rays);
        color*=1.-.72*dot(coords-.5,coords-.5);
        gl_FragColor=vec4(color,1.);
        #include <colorspace_fragment>
      }`
  })
  screen.add(new T.Mesh(new T.PlaneGeometry(2,2),material))
  return (scene,camera,sun) => {
    const dir = sun.position.clone().sub(sun.target.position).normalize()
    const facing = camera.getWorldDirection(vec(0,0,0)).dot(dir)
    light.copy(camera.position).add(dir).project(camera).multiplyScalar(.5).addScalar(.5)
    light.z = T.MathUtils.smoothstep(facing,.45,.94)
    target.setSize(renderer.domElement.width,renderer.domElement.height)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(null)
    renderer.render(screen,ortho)
  }
}

export function world(canvas) {
  const renderer = new T.WebGLRenderer({canvas,antialias:true})
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = T.PCFShadowMap
  renderer.setPixelRatio(Math.min(devicePixelRatio,1.6))
  const render = atmosphere(renderer)
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(50,1,.05,1400)
  scene.background = new T.Color('#8ccff6')
  scene.fog = new T.Fog('#d4ebf6',85,1120)
  const sky = new T.Mesh(new T.SphereGeometry(1200,48,32),new T.ShaderMaterial({
    side:T.BackSide,
    vertexShader:`varying vec3 ray; void main(){ray=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,
    fragmentShader:`varying vec3 ray; void main(){
      vec3 dir=normalize(ray);
      vec3 color=mix(vec3(.96,.94,.89),vec3(.15,.45,.81),smoothstep(.0,.53,dir.y));
      float sun=distance(dir,normalize(vec3(-.055,.45,1.)));
      vec2 p=dir.xz/max(.06,dir.y);
      float clouds=sin(p.x*3.+cos(p.y*3.))+cos(p.y*4.+sin(p.x*2.))+.35*sin(10.*p.x+5.*p.y);
      color=mix(color,vec3(1.),smoothstep(.8,2.1,clouds)*.65*smoothstep(.1,.35,dir.y));
      gl_FragColor=vec4(mix(color,vec3(1.,.96,.79),.42*exp(-sun*6.)+.56*(1.-smoothstep(.045,.05,sun))),1.);
    }`
  }))
  const sun = new T.DirectionalLight('#ffe6b7',4.7)
  sun.castShadow = true
  sun.shadow.mapSize.set(2048,2048)
  Object.assign(sun.shadow.camera,{left:-27,right:27,top:27,bottom:-27,near:1,far:125})
  sun.shadow.camera.updateProjectionMatrix()
  sun.shadow.normalBias = .025
  sun.shadow.bias = -.00015
  const rider = cyclist()
  scene.add(sun,sun.target,new T.HemisphereLight('#e6f4ff','#e6c199',1.15),sky,rider.body)
  const chunks = new Map()
  let current, peaks, phase = 0, lastDistance, lastCinema
  new ResizeObserver(() => {
    camera.aspect = canvas.clientWidth/canvas.clientHeight
    camera.updateProjectionMatrix()
    renderer.setSize(canvas.clientWidth,canvas.clientHeight,false)
    lastDistance = undefined
  }).observe(canvas)
  return (track,d,cadence,dt,cinema) => {
    if (current === track && d === lastDistance && lastCinema === cinema && (!dt || !cadence)) return
    const refreshSkyline = current !== track || Math.floor(lastDistance/48) !== Math.floor(d/48)
    lastDistance = d
    lastCinema = cinema
    const start = Math.floor(d/48)*48
    for (const [key,mesh] of chunks) {
      if (current !== track || key < start-48 || key > start+432) {
        scene.remove(mesh)
        mesh.traverse(obj => {
          obj.geometry.dispose()
          obj.material.dispose()
        })
        chunks.delete(key)
      }
    }
    current = track
    for (let key=start-48;key<=start+432;key+=48) {
      if (chunks.has(key)) continue
      const mesh = roadside(track,key)
      chunks.set(key,mesh)
      scene.add(mesh)
    }
    const position = distance => {
      const {x,y,z} = track.at(distance)
      return vec(x,y,z)
    }
    const forward = position(d+3).sub(position(d-3)).normalize()
    const right = forward.clone().cross(vec(0,1,0)).normalize()
    const center = position(d).addScaledVector(right,1.75)
    sun.target.position.copy(center).addScaledVector(forward,12)
    sun.position.copy(sun.target.position).add(vec(-2.75,22.5,50))
    phase += dt*cadence*PI/30
    rider.pedals.forEach(move => move(phase))
    rider.body.position.copy(center)
    rider.body.rotation.set(Math.asin(forward.y),Math.atan2(-forward.x,-forward.z),.018*sin(phase),'YXZ')
    camera.position.copy(center).addScaledVector(forward,cinema?-4.7:-5.9).addScaledVector(right,cinema?-.2:-.78)
    camera.position.y += cinema?1.92:2.04
    const target = center.clone().addScaledVector(forward,6).addScaledVector(right,cinema?.2:.38)
    target.y += cinema?.91:.14
    camera.lookAt(target)
    sky.position.copy(camera.position)
    if (refreshSkyline) {
      if (peaks) {
        scene.remove(peaks)
        peaks.geometry.dispose()
        peaks.material.dispose()
      }
      peaks = mountains(track,center)
      scene.add(peaks)
    }
    peaks.position.copy(center)
    render(scene,camera,sun)
  }
}
