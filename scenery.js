import * as T from 'three'
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js'
import {groundSeasonGLSL,snowGLSL} from './seasons.js'
import buildings from './buildings.json' with {type:'json'}
import {distantIndices, gridSize, sceneryRadius, tileBounds, tileElevation, tileNormals, tileSize} from './scenery-grid.js'
import {
  decodeLandscape, landscapeBounds, landscapeGrid, landscapeParent, landscapeRadius,
  projectBounds, tileDistance, tilesPerSide
} from './landscape-grid.js'
import {landscapeDetails} from './landscape-detail.js'

const assets = Object.entries(import.meta.glob(['./scenery/*.bin','./landscape/*.bin'],{
  eager:true,import:'default',query:'?url&no-inline'
})).map(([path,url]) => {
  const key = path.slice(path.lastIndexOf('/')+1,-4)
  const [i,j] = key.split('_').map(Number)
  return {i,j,key,url,outer:path.startsWith('./landscape/')}
})

const distantTriangles = distantIndices(gridSize,4)
const landscapeTriangles = distantIndices(landscapeGrid,2)
const horizonTriangles = distantIndices(landscapeGrid,4)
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

function terrainMaterial(texture,light,season) {
  const material = new T.MeshBasicMaterial({map:texture,fog:false})
  material.userData.cacheKey = 'terrain-light'
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,season,{terrainLight:light})
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec3 terrainNormal;\nvarying vec3 terrainPosition;')
      .replace('#include <begin_vertex>',`#include <begin_vertex>
        terrainNormal = normal;
        terrainPosition = (modelMatrix*vec4(transformed,1.)).xyz;`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>',`#include <common>
        varying vec3 terrainNormal;
        varying vec3 terrainPosition;
        uniform vec3 terrainLight;
        ${groundSeasonGLSL}
        ${snowGLSL}`)
      .replace('#include <map_fragment>',`#include <map_fragment>
        vec3 surfaceNormal = normalize(terrainNormal);
        float slopeLight = dot(surfaceNormal,terrainLight)-terrainLight.y;
        float cover = snowCover(terrainPosition,surfaceNormal.y);
        float shade = dot(diffuseColor.rgb,vec3(.2126,.7152,.0722));
        diffuseColor.rgb = mix(dryGround(diffuseColor.rgb),vec3(.67,.75,.83)*(.75+.25*smoothstep(.03,.25,shade)),cover);
        diffuseColor.rgb *= 1.0+clamp(slopeLight*.40,-.26,.24);`)
  }
  return material
}

function landscapeFade(material,tile,center,terrain=false) {
  const {outer,parent} = tile
  if (!outer && !parent) return
  const previous = material.onBeforeCompile
  material.userData.cacheKey = `${material.userData.cacheKey ?? ''}:${outer?'outer':'inner'}`
  material.customProgramCacheKey = () => material.userData.cacheKey
  material.onBeforeCompile = (shader,renderer) => {
    previous.call(material,shader,renderer)
    shader.uniforms.landscapeCenter = center
    shader.uniforms.landscapeReady = parent?.ready
    shader.uniforms.landscapeBounds = tile.boundsUniform
    shader.uniforms.landscapeCoverage = tile.coverage
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>','#include <common>\nvarying vec2 landscapeXZ;')
      .replace('#include <project_vertex>',`#include <project_vertex>
        #ifdef USE_INSTANCING
          landscapeXZ = (modelMatrix*instanceMatrix[3]).xz;
        #else
          landscapeXZ = (modelMatrix*vec4(transformed,1.)).xz;
        #endif`)
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>',`#include <common>
        varying vec2 landscapeXZ;
        uniform vec2 landscapeCenter;
        ${outer ? `uniform vec4 landscapeBounds;
                   uniform float landscapeCoverage[${tilesPerSide**2}];` : 'uniform float landscapeReady;'}`)
      .replace('void main() {',`void main() {
        float distanceFromRide = distance(landscapeXZ,landscapeCenter);
        float handoff = smoothstep(3350.,4400.,distanceFromRide);
        float landscapeDither = fract(52.98*fract(dot(gl_FragCoord.xy,vec2(.0671,.00584))));
        ${outer ? `
          vec2 uv = (landscapeXZ-landscapeBounds.xy)/landscapeBounds.zw;
          ivec2 cell = ivec2(clamp(floor(uv*${tilesPerSide}.),0.,${tilesPerSide-1}.));
          bool innerLoaded = landscapeCoverage[cell.y*${tilesPerSide}+cell.x]>0.;
          if (innerLoaded && landscapeDither>=handoff) discard;
        ` : terrain ? '' : 'if (landscapeReady>0. && landscapeDither<handoff) discard;'}`)
    if (terrain) shader.fragmentShader = shader.fragmentShader
      .replace('#include <dithering_fragment>',`#include <dithering_fragment>
        if (landscapeReady>0.) gl_FragColor.a = 1.-handoff;`)
  }
}

async function loadTile(tile,signal,textures,light,center,season) {
  const response = await fetch(tile.url,{signal})
  if (!response.ok) throw Error(`HTTP ${response.status}`)
  const data = await response.arrayBuffer()
  const size = tile.outer ? landscapeGrid : gridSize, count = size**2
  let heights, mask, photo
  if (tile.outer) ({heights,mask,photo} = decodeLandscape(data))
  else {
    if (data.byteLength<=2*count) throw Error('Incomplete scenery tile')
    const view = new DataView(data)
    heights = Uint16Array.from({length:count},(_,i) => view.getUint16(i*2,true))
    photo = new Uint8Array(data,2*count)
  }
  if (signal.aborted) return
  const buffer = data.slice(photo.byteOffset)
  const texture = await new Promise((resolve,reject) => textures.parse(buffer,resolve,reject))
  if (signal.aborted) {
    texture.dispose()
    return
  }
  texture.colorSpace = T.SRGBColorSpace
  texture.anisotropy = 8
  const {west,north,width,depth} = tile
  const geometry = new T.PlaneGeometry(width,depth,size-1,size-1)
  geometry.rotateX(-Math.PI/2)
  const positions = geometry.attributes.position
  for (let i=0;i<count;i++) positions.setY(i,heights[i]*.1)
  geometry.setAttribute('normal',new T.BufferAttribute(tileNormals(heights,width,depth,size),3))
  const distant = new T.BufferGeometry()
  distant.setAttribute('position',positions)
  distant.setAttribute('uv',geometry.attributes.uv)
  distant.setAttribute('normal',geometry.attributes.normal)
  distant.setIndex(tile.outer ? horizonTriangles : distantTriangles)
  if (tile.outer) geometry.setIndex(landscapeTriangles)
  const mesh = new T.Mesh(geometry,terrainMaterial(texture,light,season))
  // The coarse mesh fills the fine mesh's screen-space gaps, even where their slopes differ.
  mesh.material.stencilWrite = true
  mesh.material.stencilRef = 1
  if (tile.outer) {
    mesh.material.stencilFunc = T.NotEqualStencilFunc
    mesh.renderOrder = 10
  } else {
    mesh.material.stencilZPass = T.ReplaceStencilOp
    mesh.material.alphaToCoverage = true
    landscapeFade(mesh.material,tile,center,true)
  }
  mesh.position.set(west+width/2,0,north+depth/2)
  if (tile.footprints) {
    const building = buildingMesh(tile,heights,texture)
    landscapeFade(building.material,tile,center)
    mesh.add(building)
  }
  return {mesh,heights,mask,geometry,distant}
}

export function scenery(scene,renderer,invalidate,season) {
  const textures = new KTX2Loader().setWorkerLimit(2).detectSupport(renderer)
  const group = new T.Group()
  const light = {value:new T.Vector3(0,1,0)}
  const center = {value:new T.Vector2()}
  scene.add(group)
  let track, tiles = [], outer = new Map(), queue = [], active = 0

  function clearBatch(meshes) {
    for (const mesh of meshes ?? []) {
      mesh.removeFromParent()
      mesh.dispose()
      mesh.material.dispose()
    }
  }

  function clearDetails(tile) {
    clearBatch(tile.details)
    clearBatch(tile.dense)
    tile.details = tile.dense = undefined
  }

  function addDetails(tile) {
    const parent = tile.outer ? tile : tile.parent
    if (!tile.mesh || !parent?.mask) return
    function batch(size,dense) {
      const meshes = landscapeDetails(tile,parent,size,dense)
      for (const mesh of meshes) {
        landscapeFade(mesh.material,tile,center)
        tile.mesh.add(mesh)
      }
      return meshes
    }
    tile.details ??= batch(tile.outer ? landscapeGrid : gridSize)
    if (!tile.outer) {
      if (tile.mesh.geometry===tile.geometry) tile.dense ??= batch(gridSize,true)
      else if (tile.dense) {
        clearBatch(tile.dense)
        tile.dense = undefined
      }
    }
  }

  function selectGeometry(tile) {
    if (!tile.mesh) return
    tile.mesh.geometry = tile.distance<(tile.outer ? 7500 : detailRadius) ? tile.geometry : tile.distant
    addDetails(tile)
  }

  function release(tile) {
    tile.controller?.abort()
    tile.controller = undefined
    const {mesh} = tile
    if (!mesh) return
    clearDetails(tile)
    if (tile.outer) {
      tile.ready.value = 0
      tile.children.forEach(clearDetails)
    } else if (tile.parent) tile.parent.coverage.value[tile.index] = 0
    group.remove(mesh)
    mesh.material.map.dispose()
    tile.geometry.dispose()
    tile.distant.dispose()
    mesh.material.dispose()
    for (const obj of mesh.children) {
      obj.geometry.dispose()
      obj.material.dispose()
    }
    tile.mesh = tile.heights = tile.mask = tile.geometry = tile.distant = undefined
  }

  async function load(tile) {
    const controller = new AbortController()
    tile.controller = controller
    try {
      const result = await loadTile(tile,controller.signal,textures,light,center,season)
      if (!result) return
      Object.assign(tile,result)
      selectGeometry(tile)
      group.add(tile.mesh)
      if (tile.outer) {
        tile.ready.value = 1
        tile.children.forEach(addDetails)
      } else if (tile.parent) tile.parent.coverage.value[tile.index] = 1
      invalidate()
    } catch (error) {
      if (!controller.signal.aborted) {
        release(tile)
        tile.controller = controller
        console.warn(`Unable to load aerial scenery ${tile.url}`,error)
      }
    }
  }

  function pump() {
    while (active<4 && queue.length) {
      const tile = queue.shift()
      active++
      load(tile).finally(() => {
        active--
        pump()
      })
    }
  }

  function update(course,x,z) {
    if (course!==track) {
      tiles.forEach(release)
      outer.forEach(release)
      track = course
      outer = new Map(assets.filter(asset => asset.outer).map(({i,j,key,url}) => {
        const bounds = projectBounds(track,landscapeBounds(i,j))
        const {west,north,width,depth} = bounds
        return [key,{...bounds,url,outer:true,children:[],ready:{value:0},
          coverage:{value:new Float32Array(tilesPerSide**2)},
          boundsUniform:{value:new T.Vector4(west,north,width,depth)}}]
      }))
      tiles = assets.filter(asset => !asset.outer).map(({i,j,key,url}) => {
        const {key:parentKey,index} = landscapeParent(i,j)
        const parent = outer.get(parentKey)
        const tile = {...projectBounds(track,tileBounds(i,j)),url,footprints:buildings[key],parent,index}
        parent?.children.push(tile)
        return tile
      })
    }
    function needed(collection,radius) {
      const result = []
      for (const tile of collection) {
        tile.distance = tileDistance(tile,x,z)
        if (tile.distance>radius+500) release(tile)
        selectGeometry(tile)
        if (tile.distance<=radius && !tile.controller) result.push(tile)
      }
      return result.sort((a,b) => a.distance-b.distance)
    }
    for (const tile of needed(tiles,sceneryRadius)) load(tile)
    queue = needed(outer.values(),landscapeRadius)
    pump()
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

  return {group,update,elevation,setLight,setCenter:(x,z) => center.value.set(x,z)}
}
