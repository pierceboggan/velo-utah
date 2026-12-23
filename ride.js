import guardsman from './guardsman.json' with {type:'json'}
import kamas from './kamas.json' with {type:'json'}
import parkCity from './park-city.json' with {type:'json'}

const empire = guardsman.slice(0,287)
export const routes = [
  {name:'Guardsman Pass', points:guardsman, summit:true},
  {name:'Empire Pass', points:empire, summit:true},
  {name:'Kamas Loop', points:kamas},
  {name:'Park City Town Loop', points:parkCity, source:'USGS 3DEP'}
]

export function readGPX(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml')
  const segments = xml.querySelectorAll('trkseg')
  if (xml.querySelector('parsererror') || segments.length > 1)
    throw Error('Choose a valid GPX with one continuous track.')
  const number = value => value?.trim() ? Number(value) : NaN
  return course([...xml.querySelectorAll(segments.length ? 'trkpt' : 'rtept')].map(point =>
    [number(point.getAttribute('lon')), number(point.getAttribute('lat')), number(point.querySelector('ele')?.textContent)]))
}

export function course(points) {
  if (!points?.length) throw Error('No route points found.')
  const [west,north] = points[0]
  const longitudeScale = 111195*Math.cos(north*Math.PI/180)
  const project = (lon,lat) => ({x:(lon-west)*longitudeScale,z:(north-lat)*111195})
  const unproject = (x,z) => ({lon:west+x/longitudeScale,lat:north-z/111195})
  const raw = []
  let length = 0
  for (const [lon,lat,y] of points) {
    if (![lon,lat,y].every(Number.isFinite) || Math.abs(lat)>90 || Math.abs(lon)>180 || y < -500 || y > 9000)
      throw Error('Every GPS point needs coordinates and elevation in meters.')
    const last = raw.at(-1)
    const {x,z} = project(lon,lat)
    if (last) {
      // Use each segment's latitude for distance, keeping a fixed origin for rendering.
      const east = (lon-last.lon)*111195*Math.cos((lat+last.lat)*Math.PI/360)
      const delta = Math.hypot(east,z-last.z)
      if (delta < .1) continue
      length += delta
    }
    raw.push({x,y,z,lon,lat,d:length})
  }
  if (length < 100 || length > 500000) throw Error('Choose a route between 100 m and 500 km.')
  const count = Math.ceil(length/4)
  const step = length/count
  let segment = 1
  const samples = Array.from({length:count+1}, (_,i) => {
    const d = i*step
    while (segment < raw.length-1 && raw[segment].d < d) segment++
    const a = raw[segment-1], b = raw[segment]
    const t = (d-a.d)/(b.d-a.d)
    return {x:a.x+t*(b.x-a.x), y:a.y+t*(b.y-a.y), z:a.z+t*(b.z-a.z)}
  })
  // Smooth GPS noise symmetrically, preserving the endpoints.
  function mean(i,key,radius) {
    const r = Math.min(radius,i,count-i)
    let sum = 0
    for (let k=i-r;k<=i+r;k++) sum += samples[k][key]
    return sum/(2*r+1)
  }
  let gain = 0, previous = samples[0].y
  const path = samples.map((_,i) => {
    const y = mean(i,'y',8)
    gain += Math.max(0,y-previous)
    previous = y
    return {x:mean(i,'x',3),z:mean(i,'z',3),y,gain}
  })
  function at(d) {
    const index = Math.max(0,Math.min(count-1,Math.floor(d/step)))
    const a = path[index], b = path[index+1], t = d/step-index
    return {x:a.x+t*(b.x-a.x),y:a.y+t*(b.y-a.y),z:a.z+t*(b.z-a.z),gain:a.gain+t*(b.gain-a.gain)}
  }
  function grade(d) {
    const start = Math.max(0,d-16), end = Math.min(length,d+16)
    return 100*(at(end).y-at(start).y)/(end-start)
  }
  return {length,gain,path,at,grade,project,unproject,points}
}

export function draftFactor(distanceAhead) {
  if (!Number.isFinite(distanceAhead) || distanceAhead <= 0 || distanceAhead >= 30) return 0
  const proximity = 1-distanceAhead/30
  return .3*proximity*proximity*(3-2*proximity)
}

export function advance(ride, track, watts, kg, seconds, drafting = 0) {
  const draft = Number.isFinite(drafting) ? Math.max(0,Math.min(.3,drafting)) : 0
  while (seconds > 0 && ride.distance < track.length) {
    const dt = Math.min(.05,seconds)
    const slope = Math.atan(track.grade(ride.distance)/100)
    const mass = kg+9
    const density = 1.225*Math.exp(-track.at(ride.distance).y/8500)
    const drag = .5*density*.32*(1-draft)*ride.speed**2
    const load = mass*9.81*(Math.sin(slope)+.004*Math.cos(slope))
    const drive = .97*watts/Math.max(1,ride.speed)
    const speed = Math.max(0,ride.speed+dt*(drive-load-drag)/mass)
    ride.distance = Math.min(track.length,ride.distance+dt*(speed+ride.speed)/2)
    ride.speed = speed
    ride.time += dt
    seconds -= dt
  }
}

export function smoothReading(previous, value, seconds, response = .45) {
  if (!Number.isFinite(value)) return undefined
  if (!Number.isFinite(previous) || !Number.isFinite(seconds) || seconds <= 0) return value
  const tau = Number.isFinite(response) && response > 0 ? response : .45
  const alpha = 1-Math.exp(-seconds/tau)
  return previous+(value-previous)*alpha
}
