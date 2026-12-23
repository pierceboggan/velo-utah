import {routes,course,readGPX,advance,smoothReading} from './ride.js'
import {routePreview,routeRemaining} from './climb.js'
import {connect,GradeNotConfirmed} from './devices.js'
import {world} from './world.js'
import {presets,defaultLighting} from './sky.js'
import {googleKey,saveGoogleKey} from './google-maps-key.js'
import {qualitySelection} from './quality.js'
import {seasonKey,seasonSelection,seasons,weatherKey} from './seasons.js'
import {routeKeyForPoints} from './route-identity.js'
import {loadRideState,saveCheckpoint,discardCheckpoint,finishRide,readLastCompletedTrace,MAX_SAMPLES} from './ride-recording.js'
import {createCompanions} from './companions.js'
import {createGarage} from './garage-settings.js'
import {builtinLibrary,loadWorkouts,saveWorkout,deleteWorkout,workoutFromBlocks,validateBlock,workoutStatus,powerDelta} from './workout-library.js'
import {rideAudio} from './ride-audio.js'
import {soundSettings,soundSettingsKey} from './ride-audio-mix.js'

const $ = id => document.getElementById(id)
function text(id,value) {
  if ($(id).textContent !== String(value)) $(id).textContent = value
}
const feet = m => Math.round(m/.3048).toLocaleString('en-US')
const miles = m => (m/1609.344).toFixed(2)
function previewText(track) {
  const preview = routePreview(track)
  return `Route total: ${miles(preview.length)} mi, ${feet(preview.gain)} ft gain. Steepest ${preview.window} m: ${preview.steepestGrade.toFixed(1)}%.`
}
function remainingText(distance) {
  const remaining = routeRemaining(track,distance)
  text('remaining',miles(remaining.distance))
  text('gainRemaining',feet(remaining.gain))
}
function createWorld() {
  try {
    return world($('scene'),message)
  } catch (error) {
    message('Unable to start 3D. Enable hardware acceleration and WebGL 2, then reload.')
    throw error
  }
}
let graphicsLost = false, notice = ''
const draw = createWorld()
const audio = rideAudio(error => text('soundError',`Ride audio: ${error.message}`))
const companions = createCompanions({readLastCompletedTrace})
let track, ride, running = false, starting = false, project, selected, activity, latest
let selection = 0, traceAvailable = false, started = false
let workout = null, workoutStart = 0, workoutAt = workoutStatus
let profileMin = 0, profileRise = 1
if (new URLSearchParams(location.search).get('test')==='1') {
  window.__veloTest = {
    seek(distance) {
      if (!Number.isFinite(distance) || distance<0 || distance>track.length) throw Error('Invalid ride distance')
      ride.distance = distance
    },
    skyLook:draw.setSkyLook,
    stats:draw.stats,cells:draw.cellArrays,loadRideState
  }
}
let resistance, lastGrade, lastWrite = 0, controlAttempt, restoreResistance = false
let storageError = ''
let storageBusy = false
const devices = {}
const readings = {}
let trainerMode = false, waitingForPower = false
let smoothedCadence
const fresh = (key,now = performance.now()) => now-readings[key]?.at < 4000 ? readings[key].value : undefined

function waitForTrainer() {
  waitingForPower = true
  if (!storageError) message(
    !devices.trainer ? 'Trainer disconnected. Reconnect, or choose manual power in Devices.' :
    !devices.trainer.connected ? 'Reconnecting trainer. You can choose manual power in Devices.' :
    controlAttempt ? 'Setting trainer resistance. Resume when ready.' :
    'Waiting for trainer power. Pedal, then resume.'
  )
}

function message(value) {
  notice = value
  updateNotice()
}

function updateNotice() {
  const value = graphicsLost
    ? ['3D graphics interrupted. Waiting for recovery. Reload if the scene stays blank.',storageError].filter(Boolean).join(' ')
    : notice
  text('notice',value)
  $('notice').hidden = !value
}

function storageFailure(error) {
  storageError = `Ride could not be saved: ${error.message}`
  message(storageError)
}

function actions() {
  $('endRide').hidden = !activity
  $('discardRide').hidden = !activity
  $('downloadRide').hidden = !latest
  $('summaryDownload').hidden = !latest
}

function setStorageBusy(busy) {
  storageBusy = busy
  for (const id of ['endRide','discardRide','choose','workoutChoose']) $(id).disabled = busy
  $('ride').disabled = busy || graphicsLost
}

function requestPersistentStorage() {
  navigator.storage?.persist?.().catch(error => console.warn('Could not request persistent ride storage.',error))
}

async function checkpoint() {
  if (!activity) return true
  try {
    await saveCheckpoint(activity)
    storageError = ''
    return true
  } catch (error) {
    storageFailure(error)
    return false
  }
}

function sample(now = Date.now()) {
  const point = track.at(ride.distance)
  const {lon,lat} = track.unproject(point.x,point.z)
  const record = {
    timestamp:now,elapsedSeconds:ride.time,distanceMeters:ride.distance,
    latitude:lat,longitude:lon,altitude:point.y,speed:ride.speed
  }
  if (devices.trainer) {
    const power = fresh('power'), cadence = fresh('cadence')
    if (power !== undefined) record.power = power
    if (cadence !== undefined) record.cadence = cadence
  } else record.power = Number($('power').value)
  const heart = fresh('heart')
  if (devices.heart && heart !== undefined) record.heartRate = heart
  activity.samples.push(record)
}

function mark(type) {
  const timestamp = Date.now()
  sample(timestamp)
  activity.events.push({timestamp,type})
}

async function complete(completed) {
  if (!activity || storageBusy) return
  const point = track.at(ride.distance), {lon,lat} = track.unproject(point.x,point.z)
  const timestamp = Date.now()
  const finished = {...activity,completed,
    samples:[...activity.samples,{timestamp,elapsedSeconds:ride.time,distanceMeters:ride.distance,
      latitude:lat,longitude:lon,altitude:point.y,speed:ride.speed}],
    events:[...activity.events,{timestamp,type:'stop'}]}
  setStorageBusy(true)
  try {
    await finishRide(finished,completed)
    latest = finished
    activity = null
    storageError = ''
    actions()
    text('ride','Ride again')
    started = false
    companionControls(false)
    if (completed) refreshTrace()
    message(completed ? `Finished in ${formatTime(ride.time)}` : 'Ride ended. Download the FIT file when ready.')
    showSummary(finished,completed)
  } catch (error) {
    storageFailure(error)
  } finally {
    setStorageBusy(false)
  }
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
  profileMin = y
  profileRise = rise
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
  profileMarker(0)
}

function profileMarker(distance) {
  const point = track.at(distance)
  const percent = Math.max(0,Math.min(100,100*distance/track.length))
  $('profileRider').setAttribute('cx',(800*percent/100).toFixed(2))
  $('profileRider').setAttribute('cy',(44-40*(point.y-profileMin)/Math.max(profileRise,1)).toFixed(2))
  $('profile').setAttribute('aria-valuenow',percent.toFixed(1))
  text('profileLabel',`${selected.name} elevation profile, rider at ${percent.toFixed(0)} percent`)
  $('progress').setAttribute('d',`M${(800*percent/100).toFixed(2)},0v48`)
}

function showSummary(recording,completed) {
  const powers = recording.samples.map(sample => sample.power).filter(Number.isFinite)
  text('summaryKicker',completed ? 'RIDE COMPLETE' : 'RIDE SAVED')
  text('summaryTitle',recording.routeName)
  text('summaryDescription',completed ? 'A great ride. Your finish is saved on this device.' : 'Your ride is saved on this device and ready to download.')
  text('summaryTime',formatTime(ride.time))
  text('summaryDistance',miles(ride.distance))
  text('summaryGain',feet(track.at(ride.distance).gain))
  text('summaryPower',powers.length ? Math.max(...powers) : '--')
  $('summary').showModal()
}

function marker(id,d) {
  const [x,z] = project(track.at(d))
  $(id).setAttribute('cx',x)
  $(id).setAttribute('cy',z)
}

function reset() {
  ride = {distance:0,time:0,speed:0}
  workoutStart = 0
  started = false
  companions.start({})
  companionControls(false)
  text('ride','Start ride')
  if (!storageError) message('')
}

const groupRows = []
function groupHud(positions, d) {
  const list = $('peloton'), riders = positions.group
  list.hidden = riders.length === 0
  const draft = positions.draft
  $('draftStatus').hidden = !draft
  if (draft) text('draftStatus',`Drafting ${draft.id} · ${draft.gap.toFixed(1)} m · ${Math.round(draft.factor*100)}% less drag`)
  if (!riders.length) return
  const sorted = [...riders].sort((a,b) => b.distance-a.distance)
  while (groupRows.length < sorted.length) {
    const row = document.createElement('li')
    row.append(document.createElement('span'),document.createElement('span'),document.createElement('span'))
    list.append(row)
    groupRows.push(row)
  }
  sorted.forEach((rider,i) => {
    const row = groupRows[i], gap = Math.round(rider.distance-d)
    row.style.setProperty('--jersey',rider.jersey)
    row.dataset.drafting = rider.drafting
    row.children[0].textContent = rider.name
    row.children[1].textContent = `${gap > 0 ? '+' : ''}${gap} m`
    row.children[2].textContent = `${rider.watts} W`
  })
}

function companionControls(locked) {
  $('paceEnabled').disabled = locked
  $('pelotonEnabled').disabled = locked
  $('paceTarget').disabled = locked || !($('paceEnabled').checked || $('pelotonEnabled').checked)
  $('pastEnabled').disabled = locked || !traceAvailable
}

function refreshTrace() {
  const request = ++selection
  traceAvailable = false
  companionControls(started && ride.distance < track.length)
  text('pastStatus','Checking for a completed ride...')
  companions.select(track.points,track.length,selected.key).then(available => {
    if (request !== selection) return
    traceAvailable = available
    text('pastStatus',available ? 'Last completed ride available for this route.' : 'No completed ride for this route yet.')
    companionControls(started && ride.distance < track.length)
  }).catch(error => {
    if (request !== selection) return
    text('pastStatus',`Could not load past ride: ${error.message}`)
  })
}

async function chooseRoute(route,imported) {
  if (storageBusy) return
  pause()
  if (activity) {
    if (!confirm('Changing routes discards your unfinished ride. Continue?')) return
    setStorageBusy(true)
    try {
      await discardCheckpoint()
      activity = null
      storageError = ''
      actions()
    } catch (error) {
      storageFailure(error)
      return
    } finally {
      setStorageBusy(false)
    }
  }
  select(route,imported)
}

function select(route,imported) {
  reset()
  track = imported ?? course(route.points)
  selected = {name:route.name,points:track.points,key:routeKeyForPoints(track.points),imported:!!imported}
  traceAvailable = false
  $('pastEnabled').checked = false
  refreshTrace()
  text('name',route.name)
  text('source',imported ? 'GPX track' : `${route.source ?? 'BRouter'} · © OpenStreetMap contributors`)
  text('routePreview',previewText(track))
  text('remainingLabel',route.summit && !imported ? 'To summit' : 'Route distance left')
  text('gainRemainingLabel',route.summit && !imported ? 'Gain to summit' : 'Route gain left')
  remainingText(0)
  chart()
  $('routes').close()
}

for (const route of routes) {
  const button = document.createElement('button')
  const name = document.createElement('span')
  name.textContent = route.name
  const preview = document.createElement('span')
  preview.className = 'route-preview'
  preview.textContent = previewText(course(route.points))
  button.append(name,preview)
  button.onclick = () => chooseRoute(route)
  $('list').append(button)
}
$('file').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  try {
    await chooseRoute({name:file.name.replace(/\.gpx$/i,'')},readGPX(await file.text()))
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
const garageButton = $('openGarage')
try {
  const state = createGarage(localStorage)
  draw.appearance(state.draft)
  let open, loading = false
  garageButton.onclick = async () => {
    if (loading) return
    pause()
    loading = true
    try {
      if (!open) {
        const {installGarage} = await import('./garage.js')
        open = installGarage({dialog:$('garage'),state,apply:draw.appearance,
          level:() => $('scene').dataset.quality})
      }
      open()
    } catch (error) {
      message(`Garage is unavailable: ${error.message}`)
    } finally {
      loading = false
    }
  }
} catch (error) {
  garageButton.disabled = true
  message(`Garage settings are unavailable: ${error.message}`)
}
$('workoutChoose').onclick = () => {
  pause()
  text('workoutError','')
  renderLibrary()
  $('workouts').showModal()
}
function chooseWorkout(selected,evaluate) {
  if (!$('ftp').reportValidity()) return false
  workout = selected
  workoutAt = evaluate
  workoutStart = ride.time
  text('workoutName',workout.name)
  $('workoutDisplay').hidden = false
  $('workouts').close()
  return true
}
$('starter').onclick = async () => {
  if (!$('ftp').reportValidity()) return
  try {
    const {starterWorkout} = await import('./workout.js')
    if ($('workouts').open) chooseWorkout(starterWorkout,workoutStatus)
  } catch (error) {
    text('workoutError',error.message)
  }
}
$('workoutFile').onchange = async event => {
  const file = event.target.files[0]
  if (!file) return
  try {
    const [{parseWorkout},source] = await Promise.all([import('./workout.js'),file.text()])
    if ($('workouts').open) chooseWorkout(parseWorkout(source),workoutStatus)
    text('workoutError','')
  } catch (error) {
    text('workoutError',error.message)
  }
  event.target.value = ''
}
const blockFields = {
  warmup:[['duration','Seconds',300],['low','Start %FTP',50],['high','End %FTP',75]],
  cooldown:[['duration','Seconds',300],['low','Start %FTP',60],['high','End %FTP',40]],
  steady:[['duration','Seconds',600],['low','%FTP',80]],
  free:[['duration','Seconds',300]],
  intervals:[['repeat','Repeats',5],['on','On seconds',180],['onPower','On %FTP',110],['off','Off seconds',120],['offPower','Off %FTP',50]]
}
let draftBlocks = []
const blockLabel = b => b.type === 'intervals'
  ? `${b.repeat}\u00d7 ${b.on}s @ ${b.onPower}% / ${b.off}s @ ${b.offPower}%`
  : `${b.type} ${b.duration}s${b.type === 'free' ? '' : ` @ ${b.low}${b.high !== b.low ? `\u2192${b.high}` : ''}%`}`
function renderBlockFields() {
  const box = $('blockFields')
  box.replaceChildren(...blockFields[$('blockType').value].map(([key,label,value]) => {
    const l = document.createElement('label'), i = document.createElement('input')
    i.type = 'number'; i.dataset.key = key; i.value = value; l.append(label,i)
    return l
  }))
}
function renderDraft() {
  $('builderBlocks').replaceChildren(...draftBlocks.map((b,index) => {
    const li = document.createElement('li'), x = document.createElement('button')
    x.type = 'button'; x.textContent = 'Remove'; x.setAttribute('aria-label',`Remove block ${index+1}`)
    x.onclick = () => { draftBlocks.splice(index,1); renderDraft() }
    li.append(blockLabel(b),x)
    return li
  }))
}
function renderLibrary() {
  const items = [...builtinLibrary(),...loadWorkouts()]
  $('workoutLibrary').replaceChildren(...items.map(item => {
    const li = document.createElement('li'), go = document.createElement('button')
    go.type = 'button'; go.textContent = 'Start'; go.setAttribute('aria-label',`Start ${item.name}`)
    go.onclick = () => chooseWorkout(item,workoutStatus)
    const label = document.createElement('span')
    label.textContent = `${item.name} \u00b7 ${formatTime(item.total)}`
    li.append(label,go)
    if (!item.builtin) {
      const del = document.createElement('button')
      del.type = 'button'; del.textContent = 'Delete'; del.setAttribute('aria-label',`Delete ${item.name}`)
      del.onclick = () => { deleteWorkout(item.id); renderLibrary() }
      li.append(del)
    }
    return li
  }))
}
async function builderSave(start) {
  try {
    const workout = workoutFromBlocks($('builderName').value,draftBlocks)
    if (start && !$('ftp').reportValidity()) return
    const saved = saveWorkout(workout)
    text('workoutError','')
    renderLibrary()
    if (start) chooseWorkout(saved,workoutStatus)
  } catch (error) {
    text('workoutError',error.message)
  }
}
$('blockType').replaceChildren(...[['warmup','Warmup'],['steady','Steady state'],['intervals','Intervals'],['cooldown','Cooldown'],['free','Free ride']]
  .map(([v,l]) => new Option(l,v)))
$('blockType').onchange = renderBlockFields
$('blockAdd').onclick = async () => {
  const block = {type:$('blockType').value}
  for (const i of $('blockFields').querySelectorAll('input')) block[i.dataset.key] = i.valueAsNumber
  try {
    draftBlocks.push(validateBlock(block))
    text('workoutError','')
    renderDraft()
  } catch (error) {
    text('workoutError',error.message)
  }
}
$('builderSave').onclick = () => builderSave(false)
$('builderStart').onclick = () => builderSave(true)
renderBlockFields()
$('workoutClear').onclick = () => {
  workout = null
  $('workoutDisplay').hidden = true
  $('workouts').close()
}
$('summaryClose').onclick = $('summaryCloseAction').onclick = () => $('summary').close()
$('summaryDownload').onclick = () => {
  $('summary').close()
  $('downloadRide').click()
}
$('summary').addEventListener('click',event => {
  if (event.target === $('summary')) $('summary').close()
})
$('paceEnabled').onchange = $('pelotonEnabled').onchange = () => companionControls(started && ride.distance < track.length)

function clearControl() {
  resistance = null
  controlAttempt = null
  $('control').checked = false
  lastGrade = undefined
}
async function setGrade(value) {
  const send = resistance
  if (!send) return
  lastGrade = value
  lastWrite = performance.now()
  try {
    await send(value)
  } catch (error) {
    if (send === resistance) {
      if (error instanceof GradeNotConfirmed) {
        if (lastGrade === value) lastGrade = undefined
        text('error',error.message)
        if (!running && value === 0 && !storageError)
          message('Flat resistance is unconfirmed. Stop pedaling if the load feels wrong.')
        return
      }
      clearControl()
      pause()
      devices.trainer?.disconnect()
      message(`Check trainer resistance. ${error.message}`)
      text('error',error.message)
    }
  }
}
async function enableResistance(trainer) {
  const attempt = controlAttempt = Symbol()
  $('control').disabled = true
  try {
    const send = await trainer.control()
    if (controlAttempt !== attempt) return
    resistance = send
    await setGrade(0)
  } catch (error) {
    if (controlAttempt !== attempt) return
    resistance = null
    $('control').checked = false
    text('error',error.message)
    message('Could not enable resistance. Check trainer settings.')
  } finally {
    if (controlAttempt === attempt) {
      controlAttempt = null
      $('control').disabled = !trainer.connected
      if (waitingForPower && !$('error').textContent) waitForTrainer()
    }
  }
}
$('control').onchange = async () => {
  text('error','')
  if ($('control').checked) {
    await enableResistance(devices.trainer)
  } else {
    const send = resistance
    $('control').disabled = true
    await setGrade(0)
    if (send === resistance) {
      clearControl()
      $('control').disabled = !devices.trainer?.connected
    }
  }
}
function clearTrainerReadings() {
  clearControl()
  pause()
  delete readings.power
  delete readings.cadence
  $('control').disabled = true
  $('manual').hidden = false
}
for (const kind of ['trainer','heart']) {
  const button = $(kind)
  const hint = $(kind+'Text').textContent
  button.onclick = async () => {
    text('error','')
    button.disabled = true
    let device
    try {
      if (devices[kind]) {
        const paired = devices[kind]
        if (kind === 'trainer') await setGrade(0)
        paired.disconnect()
        return
      }
      device = await connect(kind, data => {
        if (device && devices[kind] !== device) return
        for (const [key,value] of Object.entries(data)) readings[key] = {value,at:performance.now()}
      }, reason => {
        if (!device || devices[kind] !== device) return
        delete devices[kind]
        if (kind === 'trainer') {
          restoreResistance = false
          clearTrainerReadings()
        } else delete readings.heart
        text(kind,'Connect')
        text(kind+'Text',hint)
        if (kind === 'trainer') {
          waitingForPower = true
          if (!storageError) message(`${reason} Reconnect, or choose manual power in Devices.`)
        } else message(reason)
      }, {
        reconnecting:() => {
          if (!device || devices.trainer !== device) return
          restoreResistance = $('control').checked
          clearTrainerReadings()
          text(kind,'Cancel reconnect')
          waitForTrainer()
        },
        reconnected:() => {
          if (devices.trainer !== device) return
          text(kind,'Disconnect')
          text('error','')
          $('manual').hidden = true
          $('control').checked = restoreResistance
          $('control').disabled = false
          if (restoreResistance) void enableResistance(device)
          restoreResistance = false
          waitForTrainer()
        }
      })
      devices[kind] = device
      text(kind,'Disconnect')
      text(kind+'Text',device.name)
      if (kind === 'trainer') {
        trainerMode = true
        $('power').closest('div').hidden = true
        $('manual').hidden = true
        $('control').disabled = false
        waitForTrainer()
      } else {
        if (waitingForPower) waitForTrainer()
        else if (!storageError) message('')
      }
    } catch (error) {
      text('error',error.message)
    } finally {
      button.disabled = false
    }
  }
}

$('manual').onclick = () => {
  if (!devices.trainer?.connected) devices.trainer?.disconnect()
  trainerMode = false
  waitingForPower = false
  $('manual').hidden = true
  $('power').closest('div').hidden = false
  if (!storageError) message('Manual power selected. Resume when ready.')
}

let screenLock, requestingScreenLock = false

async function releaseScreenLock(lock) {
  try {
    await lock.release()
  } catch (error) {
    console.warn('Could not release screen wake lock:',error)
  }
}

async function requestScreenLock() {
  if (!running || document.hidden || !navigator.wakeLock || screenLock || requestingScreenLock) return
  requestingScreenLock = true
  try {
    const lock = await navigator.wakeLock.request('screen')
    if (!running || document.hidden) {
      void releaseScreenLock(lock)
      return
    }
    if (lock.released) return
    screenLock = lock
    lock.addEventListener('release',() => {
      if (screenLock === lock) screenLock = undefined
    },{once:true})
  } catch (error) {
    console.warn('Could not request screen wake lock:',error)
  } finally {
    requestingScreenLock = false
  }
}

function pause() {
  if (!running) return
  running = false
  if (screenLock) {
    const lock = screenLock
    screenLock = undefined
    void releaseScreenLock(lock)
  }
  audio.stop()
  if (activity) {
    mark('stop')
    checkpoint()
  }
  cinema(false)
  setGrade(0)
  text('ride','Resume')
}
$('scene').addEventListener('webglcontextlost',event => {
  event.preventDefault()
  graphicsLost = true
  $('ride').disabled = true
  if (running) pause()
  else if (!starting) checkpoint()
  updateNotice()
})
$('scene').addEventListener('webglcontextrestored',() => {
  graphicsLost = false
  $('ride').disabled = storageBusy
  updateNotice()
})
function cinema(enabled) {
  document.body.classList.toggle('cinema',enabled)
  $('cinema').setAttribute('aria-label',enabled ? 'Show ride data' : 'Hide ride data')
  $('cinema').title = enabled ? 'Show ride data (H)' : 'Hide ride data (H). Space pauses or resumes.'
}
$('cinema').onclick = () => cinema(!document.body.classList.contains('cinema'))
for (const {name,label} of presets) $('lighting').add(new Option(label,name))
$('lighting').value = localStorage.getItem('velo-utah:lighting') ?? defaultLighting
$('lighting').onchange = () => draw.lighting($('lighting').value)
for (const {name,label} of seasons) $('season').add(new Option(label,name))
$('season').value = seasonSelection(localStorage.getItem(seasonKey))
$('season').onchange = () => draw.season($('season').value)
$('weather').checked = localStorage.getItem(weatherKey)==='true'
$('weather').onchange = () => draw.weather($('weather').checked)
$('quality').value = qualitySelection(localStorage.getItem('velo-utah:quality'))
$('quality').onchange = () => draw.quality($('quality').value)
let sound = soundSettings()
try {
  sound = soundSettings(JSON.parse(localStorage.getItem(soundSettingsKey)))
} catch (error) {
  text('soundError',`Could not load sound settings: ${error.message}`)
}
$('soundVolume').value = Math.round(sound.volume*100)
$('soundBalance').value = Math.round(sound.balance*100)
$('soundMute').checked = sound.muted
audio.configure(sound)
for (const id of ['soundVolume','soundBalance','soundMute']) $(id).oninput = event => {
  sound = soundSettings({volume:$('soundVolume').valueAsNumber/100,
    balance:$('soundBalance').valueAsNumber/100,muted:$('soundMute').checked})
  audio.configure(sound,event.isTrusted)
  try {
    localStorage.setItem(soundSettingsKey,JSON.stringify(sound))
  } catch (error) {
    text('soundError',`Could not save sound settings: ${error.message}`)
  }
}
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
    toggleRide(event)
  }
})
async function toggleRide(event) {
  if (storageBusy || graphicsLost) return
  if (running) return pause()
  if (activity && activity.samples.length >= MAX_SAMPLES-3) {
    message('Ride recording limit reached. End the ride to save it.')
    return
  }
  if (trainerMode && (!devices.trainer?.connected || controlAttempt || fresh('power') === undefined)) {
    waitForTrainer()
    return
  }
  if (!$('kg').checkValidity()) {
    $('settings').showModal()
    $('kg').reportValidity()
    return
  }
  if (workout && !$('ftp').checkValidity()) {
    $('workouts').showModal()
    $('ftp').reportValidity()
    return
  }
  if (!activity && (ride.distance || ride.time)) reset()
  if (!started && $('paceEnabled').checked && !$('paceTarget').checkValidity()) {
    $('settings').showModal()
    $('paceTarget').reportValidity()
    return
  }
  const newRide = !activity
  if (newRide) {
    activity = {routeKey:selected.key,routeName:selected.name,points:selected.points,imported:selected.imported,
      startedAt:Date.now(),samples:[],events:[]}
    requestPersistentStorage()
  }
  mark('start')
  if (event.isTrusted) audio.start()
  starting = true
  setStorageBusy(true)
  const saved = await checkpoint()
  starting = false
  setStorageBusy(false)
  if (!saved) {
    audio.stop()
    if (newRide) activity = null
    else {
      activity.events.pop()
      activity.samples.pop()
    }
    return
  }
  actions()
  if (graphicsLost) {
    running = true
    pause()
    return
  }
  if (!started) {
    companions.start({pace:$('paceEnabled').checked,target:$('paceTarget').valueAsNumber,
      kg:$('kg').valueAsNumber,past:$('pastEnabled').checked,peloton:$('pelotonEnabled').checked})
    companions.step(track,ride.time)
    started = true
    companionControls(true)
  }
  running = true
  void requestScreenLock()
  waitingForPower = false
  if (!storageError) message('')
  text('ride','Pause')
  if (document.hidden) pause()
}
$('ride').onclick = toggleRide
$('endRide').onclick = () => {
  pause()
  if (activity && confirm('End this ride and keep it for FIT download?')) complete(false)
}
$('discardRide').onclick = async () => {
  pause()
  if (!activity || !confirm('Discard this unfinished ride?')) return
  setStorageBusy(true)
  try {
    await discardCheckpoint()
    activity = null
    storageError = ''
    reset()
    actions()
  } catch (error) {
    storageFailure(error)
  } finally {
    setStorageBusy(false)
  }
}
$('downloadRide').onclick = async () => {
  const recording = latest
  if (!recording) return
  try {
    const {encodeRecordedRide} = await import('./fit-export.js')
    const bytes = encodeRecordedRide(recording)
    const url = URL.createObjectURL(new Blob([bytes],{type:'application/octet-stream'}))
    const link = document.createElement('a')
    link.href = url
    link.download = `${recording.routeName.replace(/[^a-z0-9_-]+/gi,'-') || 'ride'}.fit`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),1000)
  } catch (error) {
    message(`FIT download failed: ${error.message}`)
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) pause()
  else void requestScreenLock()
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
let hudLast = -Infinity
function frame(now) {
  const dt = Math.max(0,Math.min((now-last)/1000,.5))
  last = now
  const watts = trainerMode ? devices.trainer?.connected ? fresh('power',now) : undefined : Number($('power').value)
  const rawCadence = trainerMode ? fresh('cadence',now) : watts ? Math.round(52+Math.sqrt(watts)*2.4) : 0
  const cadence = rawCadence === undefined
    ? (smoothedCadence = undefined)
    : (smoothedCadence = smoothReading(smoothedCadence,rawCadence,dt))
  if (running && watts === undefined) {
    pause()
    waitForTrainer()
  }
  if (trainerMode && !running && watts === undefined && !waitingForPower) waitForTrainer()
  if (waitingForPower && !controlAttempt && watts !== undefined) {
    waitingForPower = false
    if (!storageError) message('Trainer power ready. Resume when ready.')
  }
  if (running) {
    const previousTime = ride.time
    const draft = companions.positions(ride.time,ride.distance).draft?.factor ?? 0
    advance(ride,track,watts,$('kg').valueAsNumber,dt,draft)
    companions.step(track,ride.time-previousTime)
    if (ride.distance >= track.length) {
      pause()
      ride.speed = 0
      complete(true)
    } else if (activity.samples.length >= MAX_SAMPLES-3) {
      pause()
      if (!storageError) message('Ride recording limit reached. End the ride to save it.')
    } else if (ride.time-activity.samples.at(-1).elapsedSeconds >= 5) {
      sample()
      const recording = activity
      checkpoint().then(saved => {
        if (!saved && activity === recording) pause()
      })
    }
  }
  const d = ride.distance, point = track.at(d), grade = track.grade(d)
  const positions = companions.positions(ride.time,d)
  if (!running || now-hudLast >= 100) {
    hudLast = now
    for (const [kind,label] of [['pace','Pace partner'],['past','Past ride']]) {
      const distance = positions[kind]
      $(kind+'Gap').hidden = distance === null
      if (distance !== null) {
        const gap = Math.round(distance-d)
        text(kind+'Gap',`${label}: ${Math.abs(gap)} m ${gap > 0 ? 'ahead' : gap < 0 ? 'behind' : 'alongside'}`)
      }
    }
    groupHud(positions,d)
    if (running && resistance && now-lastWrite >= 1000 && (lastGrade === undefined || Math.abs(lastGrade-grade) >= .2))
      setGrade(grade)
    text('watts',watts ?? '--')
    text('rpm',cadence === undefined ? '--' : Math.round(cadence))
    text('hr',devices.heart ? fresh('heart',now) ?? '--' : '--')
    text('speed',(ride.speed*2.23694).toFixed(1))
    text('time',formatTime(ride.time))
    profileMarker(d)
    const gradient = grade <= -1 ? 'downhill' : grade >= 8 ? 'steep' : grade >= 3 ? 'uphill' : 'flat'
    if ($('gradient').dataset.gradient !== gradient) $('gradient').dataset.gradient = gradient
    if (workout) {
      const elapsed = ride.time-workoutStart
      const step = workoutAt(workout,elapsed,$('ftp').valueAsNumber)
      text('workoutTarget',!$('ftp').checkValidity() ? 'Set FTP' : step ? step.watts === null ? 'Free ride' : `${step.watts} W` : 'Workout complete')
      text('workoutStep',step ? `${step.label} · ${formatTime(Math.ceil(step.remaining))} remaining` : '')
      $('workoutStep').classList.toggle('soon',!!step?.next && step.remaining <= 10)
      text('workoutNext',step?.next ? `Next: ${step.next.label}${step.next.watts === null ? '' : ` · ${step.next.watts} W`}` : '')
      const delta = step && powerDelta(step.watts,watts)
      text('workoutActual',delta ? `Actual ${Math.round(watts)} W (${delta.diff > 0 ? '+' : ''}${delta.diff} W)` : '')
      $('workoutActual').dataset.state = delta?.state ?? ''
      const progress = Math.min(100,100*elapsed/workout.total)
      $('workoutProgress').setAttribute('aria-valuenow',progress.toFixed(0))
      $('workoutProgress').firstElementChild.style.width=`${progress}%`
    }
    text('distance',miles(d))
    remainingText(d)
    text('gain',feet(point.gain))
    text('alt',feet(point.y)+' ft')
    text('grade',grade.toFixed(1)+'%')
    marker('location',d)
  }
  draw(track,d,{cadence,dt:running ? dt : 0,grade,watts,
    cinema:document.body.classList.contains('cinema'),companions:positions})
  if (running) audio.update(track,d,point,{speed:ride.speed,cadence,watts,lighting:$('lighting').value},draw.soundTrees)
  requestAnimationFrame(frame)
}
async function restoreRide() {
  setStorageBusy(true)
  try {
    const saved = await loadRideState()
    latest = saved.latest
    if (saved.checkpoint || latest || saved.traces.length) requestPersistentStorage()
    if (saved.checkpoint) {
      const savedRide = saved.checkpoint
      const restoredTrack = course(savedRide.points)
      const lastSample = savedRide.samples.at(-1)
      if (savedRide.routeKey !== routeKeyForPoints(savedRide.points) || !lastSample ||
          !Number.isFinite(lastSample.distanceMeters) || lastSample.distanceMeters < 0 ||
          lastSample.distanceMeters > restoredTrack.length || !Number.isFinite(lastSample.elapsedSeconds) ||
          lastSample.elapsedSeconds < 0 || !Array.isArray(savedRide.events))
        throw Error('Saved ride checkpoint is invalid.')
      const bundled = !savedRide.imported && routes.find(route => routeKeyForPoints(route.points) === savedRide.routeKey)
      select({name:savedRide.routeName,points:savedRide.points,summit:bundled?.summit,source:bundled?.source},
        savedRide.imported ? restoredTrack : undefined)
      ride = {distance:lastSample.distanceMeters,time:lastSample.elapsedSeconds,speed:0}
      activity = savedRide
      if (activity.events.at(-1)?.type === 'start') {
        activity.events.push({timestamp:lastSample.timestamp,type:'stop'})
        await checkpoint()
      }
      text('ride','Resume')
      if (!storageError) message('Ride recovered and paused. Select Resume to continue.')
    } else select(routes[0])
  } catch (error) {
    select(routes[0])
    storageFailure(error)
  }
  setStorageBusy(false)
  actions()
  last = performance.now()
  requestAnimationFrame(frame)
}
restoreRide()
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(error => message(`Offline setup failed: ${error.message}`))
}
