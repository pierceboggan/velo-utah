import * as T from 'three'
import buildings from './buildings.json' with {type:'json'}
import {gridSize, sceneryRadius, tileBounds, tileElevation, tileNormals, tileSize} from './scenery-grid.js'

const assets = Object.entries(import.meta.glob('./scenery/*.bin',{
  eager:true,import:'default',query:'?url&no-inline'
})).map(([path,url]) => {
  const key = path.slice('./scenery/'.length,-4)
  const [i,j] = key.split('_').map(Number)
  return {bounds:tileBounds(i,j),url,footprints:buildings[key]}
})

function distantIndices() {
  const end = gridSize-1, indices = []
  for (let z=0;z<end;z+=4) for (let x=0;x<end;x+=4) {
    const r = Math.min(end,x+4), b = Math.min(end,z+4)
    const nw = z*gridSize+x, ne = z*gridSize+r, sw = b*gridSize+x, se = b*gridSize+r
    if (x>0 && z>0 && r<end && b<end) {
      indices.push(nw,sw,ne,ne,sw,se)
      continue
    }
    // Keep every sample on tile borders so near and distant tiles meet.
    const perimeter = [nw]
    if (x===0) for (let row=z+1;row<b;row++) perimeter.push(row*gridSize)
    perimeter.push(sw)
    if (b===end) for (let col=x+1;col<r;col++) perimeter.push(b*gridSize+col)
    perimeter.push(se)
    if (r===end) for (let row=b-1;row>z;row--) perimeter.push(row*gridSize+r)
    perimeter.push(ne)
    if (z===0) for (let col=r-1;col>x;col--) perimeter.push(col)
    const center = Math.floor((z+b)/2)*gridSize+Math.floor((x+r)/2)
    for (let i=0;i<perimeter.length;i++) indices.push(center,perimeter[i],perimeter[(i+1)%perimeter.length])
  }
  return indices
}

const distantTriangles = distantIndices()
const detailRadius = 500

function buildingMesh(tile,heights,texture) {
  const positions = [], uv = [], colors = []
  for (const ring of tile.footprints) {
    const outline = [], ground = []
    for (let i=0;i<ring.length;i+=2) {
      const u = ring[i]/(tileSize*1e6), v = ring[i+1]/(tileSize*1e6)
      const h = tileElevation(heights,T.MathUtils.clamp(u,0,1),T.MathUtils.clamp(v,0,1))
      const point = new T.Vector2((u-.5)*tile.width,(v-.5)*tile.depth)
      if (outline.at(-1)?.equals(point)) continue
      outline.push(point)
      ground.push(h)
    }
    if (outline.length<3) continue
    const area = Math.abs(T.ShapeUtils.area(outline))
    if (area<10) continue
    const base = Math.min(...ground)-.4
    // Footprints locate walls; the source has no measured roof heights.
    const roof = Math.max(...ground)+T.MathUtils.clamp(2+Math.sqrt(area)*.13,3,13)
    const emit = ({x,y:z},height,shade,sample) => {
      positions.push(x,height,z)
      uv.push(.5+sample.x/tile.width,.5-sample.y/tile.depth)
      colors.push(shade,shade,shade)
    }
    for (const face of T.ShapeUtils.triangulateShape(outline,[])) {
      for (const i of face) emit(outline[i],roof,1,outline[i])
    }
    for (let i=0;i<outline.length;i++) {
      const a = outline[i], b = outline[(i+1)%outline.length]
      const sample = a.clone().lerp(b,.5)
      const shade = .5+.25*Math.abs(b.x-a.x)/Math.max(.01,a.distanceTo(b))
      for (const [vertex,height] of [[a,base],[b,base],[a,roof],[a,roof],[b,base],[b,roof]])
        emit(vertex,height,shade,sample)
    }
  }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3))
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uv,2))
  geometry.setAttribute('color',new T.Float32BufferAttribute(colors,3))
  return new T.Mesh(geometry,new T.MeshBasicMaterial({map:texture,vertexColors:true,side:T.DoubleSide,fog:false}))
}

function terrainMaterial(texture,light) {
  const material = new T.MeshBasicMaterial({map:texture,fog:false})
  material.userData.cacheKey = 'terrain-light'
  material.onBeforeCompile = shader => {
    shader.uniforms.terrainLight = light
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 terrainNormal;')
      .replace('#include <begin_vertex>','#include <begin_vertex>\nterrainNormal = normal;')
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>','#include <common>\nvarying vec3 terrainNormal;\nuniform vec3 terrainLight;')
      .replace('#include <map_fragment>',`#include <map_fragment>
        float slopeLight = dot(normalize(terrainNormal),terrainLight)-terrainLight.y;
        diffuseColor.rgb *= 1.0+clamp(slopeLight*.28,-.2,.2);`)
  }
  return material
}

async function loadTile(tile,signal,light) {
  const response = await fetch(tile.url,{signal})
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const data = await response.arrayBuffer()
  const count = gridSize**2
  if (data.byteLength<=2*count) throw Error('Incomplete scenery tile')
  const heights = new Uint16Array(count), view = new DataView(data)
  for (let i=0;i<count;i++) heights[i] = view.getUint16(2*i,true)
  const image = await createImageBitmap(new Blob([data.slice(2*count)],{type:'image/jpeg'}),{
    imageOrientation:'flipY'
  })
  if (signal.aborted) {
    image.close()
    return
  }
  const texture = new T.Texture(image)
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 8
  texture.needsUpdate = true
  const {west,north,width,depth} = tile
  const geometry = new T.PlaneGeometry(width,depth,gridSize-1,gridSize-1)
  geometry.rotateX(-Math.PI/2)
  const positions = geometry.attributes.position
  for (let i=0;i<count;i++) positions.setY(i,heights[i]*.1)
  geometry.setAttribute('normal',new T.BufferAttribute(tileNormals(heights,width,depth),3))
  const distant = new T.BufferGeometry()
  distant.setAttribute('position',positions)
  distant.setAttribute('uv',geometry.attributes.uv)
  distant.setAttribute('normal',geometry.attributes.normal)
  distant.setIndex(distantTriangles)
  const mesh = new T.Mesh(tile.distance<detailRadius ? geometry : distant,terrainMaterial(texture,light))
  mesh.position.set(west+width/2,0,north+depth/2)
  if (tile.footprints) mesh.add(buildingMesh(tile,heights,texture))
  return {mesh,heights,geometry,distant}
}

export function scenery(scene,invalidate) {
  const group = new T.Group()
  const light = {value:new T.Vector3(0,1,0)}
  scene.add(group)
  let track, tiles = []

  function release(tile) {
    tile.controller?.abort()
    tile.controller = undefined
    const {mesh} = tile
    if (!mesh) return
    group.remove(mesh)
    mesh.material.map.dispose()
    mesh.material.map.image.close()
    tile.geometry.dispose()
    tile.distant.dispose()
    mesh.material.dispose()
    for (const obj of mesh.children) {
      obj.geometry.dispose()
      obj.material.dispose()
    }
    tile.mesh = tile.heights = tile.geometry = tile.distant = undefined
  }

  function update(course,x,z) {
    if (course!==track) {
      tiles.forEach(release)
      track = course
      tiles = assets.map(({bounds:[w,s,e,n],url,footprints}) => {
        const nw = track.project(w,n), se = track.project(e,s)
        return {url,footprints,west:nw.x,north:nw.z,width:se.x-nw.x,depth:se.z-nw.z}
      })
    }
    const needed = []
    for (const tile of tiles) {
      const {west,north,width,depth} = tile
      const distance = Math.hypot(Math.max(west-x,0,x-west-width),Math.max(north-z,0,z-north-depth))
      tile.distance = distance
      if (distance>sceneryRadius+500) release(tile)
      if (tile.mesh) tile.mesh.geometry = distance<detailRadius ? tile.geometry : tile.distant
      if (distance<=sceneryRadius && !tile.controller) needed.push({tile,distance})
    }
    needed.sort((a,b) => a.distance-b.distance)
    for (const {tile} of needed) {
      const controller = new AbortController()
      tile.controller = controller
      loadTile(tile,controller.signal,light).then(result => {
        if (!result) return
        Object.assign(tile,result)
        group.add(tile.mesh)
        invalidate()
      }).catch(error => {
        if (!controller.signal.aborted) console.warn(`Unable to load aerial scenery ${tile.url}`,error)
      })
    }
  }

  function elevation(x,z) {
    for (const {west,north,width,depth,heights} of tiles) {
      if (!heights) continue
      const u = (x-west)/width, v = (z-north)/depth
      if (u>=0 && u<=1 && v>=0 && v<=1) return tileElevation(heights,u,v)
    }
  }

  function setLight(sun) {
    light.value.subVectors(sun.position,sun.target.position).normalize()
  }

  return {group,update,elevation,setLight}
}
