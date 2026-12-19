import * as T from 'three'
import {TilesRenderer, WGS84_ELLIPSOID} from '3d-tiles-renderer'
import {GLTFExtensionsPlugin, GoogleCloudAuthPlugin, TileCompressionPlugin, TilesFadePlugin} from '3d-tiles-renderer/plugins'
import {DRACOLoader} from 'three/addons/loaders/DRACOLoader.js'

const keyName = 'velo-utah:google-maps-key'
const deg = Math.PI/180

export function googleKey() {
  return localStorage.getItem(keyName) || import.meta.env.VITE_GOOGLE_MAPS_API_KEY || ''
}

export function saveGoogleKey(value) {
  if (value) localStorage.setItem(keyName,value)
  else localStorage.removeItem(keyName)
}

// Google Photorealistic 3D Tiles: the textured mesh behind Google Earth's 3D view.
export function photoreal(camera,renderer,invalidate,patch) {
  const key = googleKey()
  if (!key) return
  const tiles = new TilesRenderer()
  tiles.registerPlugin(new GoogleCloudAuthPlugin({apiToken:key,autoRefreshToken:true}))
  const draco = new DRACOLoader().setDecoderPath(`${import.meta.env.BASE_URL}draco/`)
  tiles.registerPlugin(new GLTFExtensionsPlugin({dracoLoader:draco}))
  tiles.registerPlugin(new TileCompressionPlugin())
  tiles.registerPlugin(new TilesFadePlugin())
  // Sharper than Google's default of 20; lower values flood the parse queue and never settle.
  tiles.errorTarget = 12
  tiles.parseQueue.maxJobs = 6
  tiles.lruCache.minSize = 900
  tiles.lruCache.maxSize = 4000
  tiles.setCamera(camera)
  const group = tiles.group
  group.matrixAutoUpdate = false
  let failed = false, fresh = false, anchor
  const anisotropy = renderer.capabilities.getMaxAnisotropy()
  tiles.addEventListener('needs-update',invalidate)
  tiles.addEventListener('needs-render',invalidate)
  tiles.addEventListener('load-model',({scene}) => {
    scene.traverse(obj => {
      if (!obj.material) return
      obj.material.fog = false
      patch?.(obj.material)
      // Sharpens the road and slopes, which are always seen at a grazing angle.
      if (obj.material.map) obj.material.map.anisotropy = anisotropy
    })
    invalidate()
  })
  tiles.addEventListener('tiles-load-end',() => { fresh = true })
  tiles.addEventListener('load-error',({error,url}) => {
    console.warn('Photorealistic tile failed',url,error)
    if (!tiles.root) failed = true
    invalidate()
  })

  // Re-anchor the local east/up/south frame under the rider so nearby geometry stays exact.
  function place(track,x,z) {
    if (anchor && anchor.track===track && Math.hypot(anchor.x-x,anchor.z-z)<150) return
    const {lon,lat} = track.unproject(x,z)
    const enu = WGS84_ELLIPSOID.getEastNorthUpFrame(lat*deg,lon*deg,0,new T.Matrix4())
    group.matrix.makeTranslation(x,0,z)
      .multiply(new T.Matrix4().makeRotationX(-Math.PI/2))
      .multiply(enu.invert())
    group.matrixWorldNeedsUpdate = true
    group.updateMatrixWorld(true)
    anchor = {track,x,z}
  }

  const ray = new T.Raycaster(), down = new T.Vector3(0,-1,0)
  ray.firstHitOnly = true
  function ground(x,z,above=9000) {
    ray.set(new T.Vector3(x,above,z),down)
    ray.far = above+600
    return ray.intersectObject(group,true)[0]?.point.y
  }

  function update() {
    tiles.setResolutionFromRenderer(camera,renderer)
    camera.updateMatrixWorld()
    tiles.update()
  }

  function credits() {
    return tiles.getAttributions().filter(item => item.type==='string').map(item => item.value).join(' · ')
  }

  function settled() {
    const value = fresh
    fresh = false
    return value
  }

  return {group,place,ground,update,credits,settled,get failed() { return failed }}
}
