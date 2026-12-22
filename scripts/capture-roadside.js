// Capture public OSM roadside features along the built-in routes.
import {writeFile} from 'node:fs/promises'
import {routes,course} from '../ride.js'
import {mapRoadside,normalizeRoadside} from '../roadside-data.js'
import {segmentDistanceSquared} from '../roadside-placement.js'

const endpoint = 'https://api.openstreetmap.org/api/0.6/map.json'
const elements = []
const radius = 75
const boxes = new Set()
const corridors = []
// Empire Pass is a prefix of Guardsman Pass.
for (const {points} of routes.filter(route => route.name!=='Empire Pass')) {
  const track = course(points)
  // Use the unsmoothed GPS line for capture so tight bends stay in the corridor.
  const line = points.map(([lon,lat]) => track.project(lon,lat))
  corridors.push({track,line})
  for (let start=0;start<line.length-1;) {
    let end = start+1
    let {x:minX,z:minZ} = line[start], maxX = minX, maxZ = minZ
    for (;end<line.length;end++) {
      const {x,z} = line[end]
      const loX = Math.min(minX,x), hiX = Math.max(maxX,x)
      const loZ = Math.min(minZ,z), hiZ = Math.max(maxZ,z)
      if (end>start+1 && Math.max(hiX-loX,hiZ-loZ)>3500) break
      minX = loX
      maxX = hiX
      minZ = loZ
      maxZ = hiZ
    }
    const sw = track.unproject(minX-radius,maxZ+radius)
    const ne = track.unproject(maxX+radius,minZ-radius)
    boxes.add([sw.lon,sw.lat,ne.lon,ne.lat].join(','))
    start = end-1
  }
}
for (const bbox of boxes) {
  const response = await fetch(`${endpoint}?bbox=${bbox}`,{
    headers:{'User-Agent':'velo-utah-roadside/1.0'},
    signal:AbortSignal.timeout(60000)
  })
  if (!response.ok) throw Error(`OSM map API returned HTTP ${response.status} for ${bbox}`)
  elements.push(...mapRoadside(await response.json()))
}
const features = normalizeRoadside(elements).filter(({geometry}) => corridors.some(({track,line}) => {
  const points = geometry.map(([lon,lat]) => track.project(lon,lat))
  for (let i=1;i<line.length;i++) {
    const a = line[i-1], b = line[i]
    for (let j=0;j<points.length;j++) {
      const p = points[j], q = points[j-1]
      if (segmentDistanceSquared(p,a,b)<=radius**2 || q &&
          Math.min(segmentDistanceSquared(a,p,q),segmentDistanceSquared(b,p,q))<=radius**2) return true
    }
  }
  return false
}))
if (!features.length) throw Error('OSM capture returned no roadside features')
await writeFile(new URL('../roadside.json',import.meta.url),JSON.stringify({source:'OpenStreetMap',features})+'\n')
console.log(`Captured ${features.length} OSM roadside features`)
