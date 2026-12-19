import {routes,course,readGPX,advance} from './ride.js'
import {connect} from './devices.js'
import {world} from './world.js'
import {presets} from './sky.js'
import {googleKey,saveGoogleKey} from './photoreal.js'
import {createCompanions} from './companions.js'

const $ = id => document.getElementById(id)
function text(id,value) {
  if ($(id).textContent !== String(value)) $(id).textContent = value
}
const feet = m => Math.round(m/.3048).toLocaleString('en-US')
const miles = m => (m/1609.344).toFixed(2)
function createWorld() {
  try {
    return world($('scene'))
  } catch (error) {
    message('Unable to start 3D. Enable hardware acceleration and WebGL 2, then reload.')
    throw error
  }
}
const draw = createWorld()
// Recording integration supplies readLastCompletedTrace here and selected.key to select().
const traceSource = {}
const companions = createCompanions(traceSource)
const traceSourceAvailable = !!traceSource.readLastCompletedTrace
let track, ride, running = false, project
let selection = 0, traceAvailable = false, started = false
let resistance, lastGrade, lastWrite = 0, writing = false
const devices = {}
const readings = {}

function message(value) {
  text('notice',value)
  $('notice').hidden = !value
}

function chart() {
  const bounds = key => {
    let low = Infinity, high = -Infinity
    for (const point of track.path) {
      low = Math.min(low,point[key])
      high = Math.max(high,point[key])
    }
    return [low,high-low]
  }
  const [x,width] = bounds('x'), [z,height] = bounds('z'), [y,rise] = bounds('y')
  const scale = Math.min(216/width,116/height)
  project = p => [120+(p.x-x-width/2)*scale,70+(p.z-z-height/2)*scale]
  const line = [], profile = []
  for (let i=0;i<=800;i++) {
    const p = track.at(track.length*i/800)
    line.push(project(p).map(v => v.toFixed(2)).join(','))
    profile.push(`${i},${(44-40*(p.y-y)/Math.max(rise,1)).toFixed(2)}`)
  }
  $('line').setAttribute('d','M'+line.join(' L'))
  $('elevation').setAttribute('d',`M0,50 L${profile.join(' L')} L800,50Z`)
  marker('finish',track.length)
}

function marker(id,d) {
  const [x,z] = project(track.at(d))
  $(id).setAttribute('cx',x)
  $(id).setAttribute('cy',z)
}

function reset() {
  ride = {distance:0,time:0,speed:0}
  started = false
  companions.start({})
  companionControls(false)
  text('ride','Start ride')
  message('')
}

function companionControls(locked) {
  $('paceEnabled').disabled = locked
  $('paceTarget').disabled = locked || !$('paceEnabled').checked
  $('pastEnabled').disabled = locked || !traceAvailable
}

function select(route, imported) {
  pause()
  track = imported ?? course(route.points)
  traceAvailable = false
  $('pastEnabled').checked = false
  reset()
  const selected = ++selection
  text('pastStatus',traceSourceAvailable ? 'Checking for a completed ride...' : 'Past rides will be available when recording is connected.')
  companions.select(track.points,track.length).then(available => {
    if (selected !== selection) return
    traceAvailable = available
    text('pastStatus',available ? 'Last completed ride available for this route.' :
      traceSourceAvailable ? 'No completed ride for this route yet.' : 'Past rides will be available when recording is connected.')
    companionControls(started && ride.distance < track.length)
  }).catch(error => {
    if (selected !== selection) return
    text('pastStatus',`Could not load past ride: ${error.message}`)
  })
  text('name',route.name)
  text('source',imported ? 'GPX track' : 'BRouter · © OpenStreetMap contributors')
  chart()
  $('routes').close()
}

for (const route of routes) {
  const button = document.createElement('button')
  button.textContent = route.name
  const length = document.createElement('span')
  length.textContent = `${miles(course(route.points).length)} mi`
  button.append(length)
  button.onclick = () => select(route)
  $('list').append(button)
}
$('file').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  try {
    select({name:file.name.replace(/\.gpx$/i,'')},readGPX(await file.text()))
  } catch (error) {
    text('fileError',error.message)
  }
  event.target.value = ''
}
$('choose').onclick = () => {
  pause()
  text('fileError','')
  $('routes').showModal()
}
$('devices').onclick = () => {
  pause()
  text('error','')
  $('settings').showModal()
}
$('paceEnabled').onchange = () => companionControls(started && ride.distance < track.length)

function clearControl() {
  resistance = null
  $('control').checked = false
  lastGrade = undefined
}
async function setGrade(value) {
  const send = resistance
  if (!send) return
  writing = true
  lastGrade = value
  lastWrite = performance.now()
  try {
    await send(value)
  } catch (error) {
    if (send === resistance) {
      clearControl()
      pause()
      devices.trainer?.disconnect()
      message(`Check trainer resistance. ${error.message}`)
      text('error',error.message)
    }
  } finally {
    writing = false
  }
}
$('control').onchange = async () => {
  const trainer = devices.trainer
  $('control').disabled = true
  try {
    if ($('control').checked) {
      const send = await trainer.control()
      if (devices.trainer !== trainer) return
      resistance = send
      await setGrade(0)
    } else {
      await setGrade(0)
      clearControl()
    }
  } catch (error) {
    clearControl()
    text('error',error.message)
    message('Could not enable resistance. Check trainer settings.')
  } finally {
    $('control').disabled = !devices.trainer
  }
}
for (const kind of ['trainer','heart']) {
  const button = $(kind)
  const hint = $(kind+'Text').textContent
  button.onclick = async () => {
    text('error','')
    if (devices[kind]) {
      if (kind === 'trainer') await setGrade(0)
      devices[kind]?.disconnect()
      return
    }
    button.disabled = true
    let device
    try {
      device = await connect(kind, data => {
        for (const [key,value] of Object.entries(data)) readings[key] = {value,at:performance.now()}
      }, reason => {
        if (!device || devices[kind] !== device) return
        delete devices[kind]
        if (kind === 'trainer') {
          clearControl()
          pause()
          delete readings.power
          delete readings.cadence
          $('control').disabled = true
          $('power').closest('div').hidden = false
        } else delete readings.heart
        text(kind,'Connect')
        text(kind+'Text',hint)
        message(reason)
      })
      devices[kind] = device
      text(kind,'Disconnect')
      text(kind+'Text',device.name)
      if (kind === 'trainer') {
        $('power').closest('div').hidden = true
        $('control').disabled = false
      }
      message('')
    } catch (error) {
      text('error',error.message)
    } finally {
      button.disabled = false
    }
  }
}

function pause() {
  if (!running) return
  running = false
  cinema(false)
  setGrade(0)
  text('ride','Resume')
}
function cinema(enabled) {
  document.body.classList.toggle('cinema',enabled)
  $('cinema').setAttribute('aria-label',enabled ? 'Show ride data' : 'Hide ride data')
  $('cinema').title = enabled ? 'Show ride data (H)' : 'Hide ride data (H). Space pauses or resumes.'
}
$('cinema').onclick = () => cinema(!document.body.classList.contains('cinema'))
for (const {name,label} of presets) $('lighting').add(new Option(label,name))
$('lighting').value = localStorage.getItem('velo-utah:lighting') ?? 'golden'
$('lighting').onchange = () => draw.lighting($('lighting').value)
$('mapsKey').value = googleKey()
$('mapsKey').onchange = () => {
  saveGoogleKey($('mapsKey').value.trim())
  location.reload()
}
document.addEventListener('keydown',event => {
  if (event.repeat || event.altKey || event.ctrlKey || event.metaKey || document.querySelector('dialog[open]')) return
  if (event.key.toLowerCase() === 'h') $('cinema').click()
  if (event.key === 'Escape') cinema(false)
  if (event.code === 'Space' && (document.body.classList.contains('cinema') || event.target === document.body)) {
    event.preventDefault()
    $('ride').click()
  }
})
$('ride').onclick = () => {
  if (running) return pause()
  if (!$('kg').checkValidity()) {
    $('settings').showModal()
    $('kg').reportValidity()
    return
  }
  if (ride.distance >= track.length) reset()
  if (!started) {
    if ($('paceEnabled').checked && !$('paceTarget').checkValidity()) {
      $('settings').showModal()
      $('paceTarget').reportValidity()
      return
    }
    companions.start({pace:$('paceEnabled').checked,target:$('paceTarget').valueAsNumber,
      kg:$('kg').valueAsNumber,past:$('pastEnabled').checked})
    started = true
    companionControls(true)
  }
  running = true
  message('')
  text('ride','Pause')
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause()
})
window.addEventListener('pagehide', () => {
  pause()
  for (const device of Object.values(devices)) device.disconnect()
})

function formatTime(seconds) {
  const parts = [Math.floor(seconds/60)%60,Math.floor(seconds)%60]
  if (seconds >= 3600) parts.unshift(Math.floor(seconds/3600))
  return parts.map(n => String(n).padStart(2,'0')).join(':')
}
let last = performance.now()
function frame(now) {
  const dt = Math.max(0,Math.min((now-last)/1000,.5))
  last = now
  const fresh = key => now-readings[key]?.at < 4000 ? readings[key].value : undefined
  const watts = devices.trainer ? fresh('power') : Number($('power').value)
  const cadence = devices.trainer ? fresh('cadence') : watts ? Math.round(52+Math.sqrt(watts)*2.4) : 0
  if (running && watts === undefined) {
    pause()
    message('Waiting for trainer power. Pedal, then resume.')
  }
  if (running) {
    const previousTime = ride.time
    advance(ride,track,watts,$('kg').valueAsNumber,dt)
    companions.step(track,ride.time-previousTime)
    if (ride.distance >= track.length) {
      pause()
      ride.speed = 0
      text('ride','Ride again')
      message(`Finished in ${formatTime(ride.time)}`)
      companionControls(false)
    }
  }
  const d = ride.distance, point = track.at(d), grade = track.grade(d)
  const positions = companions.positions(ride.time)
  for (const [kind,label] of [['pace','Pace partner'],['past','Past ride']]) {
    const distance = positions[kind]
    $(kind+'Gap').hidden = distance === null
    if (distance !== null) {
      const gap = Math.round(distance-d)
      text(kind+'Gap',`${label}: ${Math.abs(gap)} m ${gap > 0 ? 'ahead' : gap < 0 ? 'behind' : 'alongside'}`)
    }
  }
  if (running && resistance && !writing && now-lastWrite >= 1000 && Math.abs(lastGrade-grade) >= .2)
    setGrade(grade)
  text('watts',watts ?? '--')
  text('rpm',cadence === undefined ? '--' : Math.round(cadence))
  text('hr',devices.heart ? fresh('heart') ?? '--' : '--')
  text('speed',(ride.speed*2.23694).toFixed(1))
  text('time',formatTime(ride.time))
  text('distance',miles(d))
  text('remaining',miles(track.length-d))
  text('gain',feet(point.gain))
  text('alt',feet(point.y)+' ft')
  text('grade',grade.toFixed(1)+'%')
  marker('location',d)
  $('progress').setAttribute('d',`M${800*d/track.length},0v48`)
  draw(track,d,cadence ?? (watts ? 80 : 0),running ? dt : 0,document.body.classList.contains('cinema'),positions)
  requestAnimationFrame(frame)
}
select(routes[0])
requestAnimationFrame(frame)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => message(`Offline setup failed: ${error.message}`))
}
