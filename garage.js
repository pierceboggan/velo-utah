import * as T from 'three'
import {createGarage} from './garage-settings.js'
import {advanceCrank,advanceWheel} from './rider-motion.js'
import {createRider} from './rider.js'
import {qualities} from './quality.js'

function createPreview(canvas) {
  const renderer = new T.WebGLRenderer({canvas,antialias:true})
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(33,1,.1,20)
  scene.background = new T.Color('#172b3b')
  const rider = createRider()
  scene.add(rider.body,new T.HemisphereLight('#e4f1ff','#5b6270',2.1))
  const key = new T.DirectionalLight('#fff0dd',2.7)
  key.position.set(3,5,-3)
  const fill = new T.DirectionalLight('#98caff',1.8)
  fill.position.set(-2,3,3)
  scene.add(key,fill)
  const floor = new T.Mesh(new T.CircleGeometry(1.05,64),
    new T.MeshStandardMaterial({color:'#233a4d',roughness:.92}))
  floor.rotation.x = -Math.PI/2
  floor.position.y = -.006
  scene.add(floor)
  camera.position.set(3.0,1.34,-1.34)
  camera.lookAt(0,.81,.016)
  let width, height, phase = .75, roll = 0, previous
  let request
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  function render(now) {
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!w || !h) return
    if (w !== width || h !== height) {
      width = w
      height = h
      camera.aspect = w/h
      camera.fov = Math.max(33,33/camera.aspect)
      camera.updateProjectionMatrix()
      renderer.setSize(w,h,false)
    }
    if (previous !== undefined && now-previous < 30) return
    const dt = previous !== undefined && !motion.matches ? Math.min((now-previous)/1000,.08) : 0
    previous = now
    phase = advanceCrank(phase,50,dt)
    roll = advanceWheel(roll,2.4*dt)
    rider.pose(phase,-roll,0,phase,0,motion.matches ? 0 : .6)
    renderer.render(scene,camera)
  }
  function frame(now) {
    render(now)
    request = requestAnimationFrame(frame)
  }
  return {
    start(level) {
      const config = qualities[level]
      rider.quality(config)
      renderer.setPixelRatio(Math.min(devicePixelRatio,config.pixelRatio))
      previous = undefined
      frame(performance.now())
    },
    appearance:style => rider.appearance(style),
    stop() { cancelAnimationFrame(request) }
  }
}

export function installGarage({dialog,button,pause,apply,level,onError}) {
  const form = dialog.querySelector('form')
  const notice = form.querySelector('[role=alert]')
  const canvas = dialog.querySelector('canvas')
  const reset = form.querySelector('[type=reset]')
  let state, preview
  try {
    state = createGarage(localStorage)
    apply(state.draft)
  } catch (error) {
    button.disabled = true
    onError(`Garage settings are unavailable: ${error.message}`)
    return
  }
  const fields = Object.keys(state.draft).map(name => form.elements.namedItem(name))
  function sync() {
    const style = state.draft
    for (const field of fields) field.value = style[field.name]
    preview?.appearance(style)
  }
  button.onclick = () => {
    if (dialog.open) return
    pause()
    state.cancel()
    notice.textContent = ''
    dialog.showModal()
    try {
      preview ??= createPreview(canvas)
      sync()
      preview.start(level())
    } catch (error) {
      sync()
      notice.textContent = `The 3D preview is unavailable: ${error.message}`
    }
  }
  form.oninput = () => {
    state.edit(Object.fromEntries(fields.map(field => [field.name,field.value])))
    preview?.appearance(state.draft)
  }
  reset.onclick = event => {
    event.preventDefault()
    state.reset()
    sync()
  }
  form.querySelector('[data-cancel]').onclick = () => dialog.close()
  form.onsubmit = event => {
    event.preventDefault()
    try {
      state.save()
    } catch (error) {
      notice.textContent = `Garage settings could not be saved: ${error.message}`
      return
    }
    apply(state.draft)
    dialog.close()
  }
  dialog.onclose = () => {
    preview?.stop()
    state.cancel()
  }
}
