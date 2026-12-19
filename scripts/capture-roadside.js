// Capture public OSM roadside features along the built-in routes.
import {writeFile} from 'node:fs/promises'
import {routes,course} from '../ride.js'
import {normalizeRoadside} from '../roadside-data.js'

const endpoint = 'https://overpass-api.de/api/interpreter'
const elements = []
for (const {points} of [routes[0],routes[2]]) {
  const track = course(points), coordinates = []
  for (let d=0;d<track.length;d+=40) {
    const p = track.at(d), {lon,lat} = track.unproject(p.x,p.z)
    coordinates.push([lat,lon])
  }
  const end = track.at(track.length), {lon,lat} = track.unproject(end.x,end.z)
  coordinates.push([lat,lon])
  for (let start=0;start<coordinates.length;start+=49) {
    const line = coordinates.slice(start,start+50).flat().join(',')
    if (!line) continue
    const around = `(around:75,${line})`
    const query = `[out:json][timeout:180];(way["barrier"="guard_rail"]${around};`+
      `nw["traffic_sign"]${around};nw["highway"="traffic_sign"]${around};`+
      `way["highway"]["width"]${around};way["highway"]["lanes"]${around};`+
      `way["highway"]["surface"]${around};way["highway"]["bridge"]${around};`+
      `way["tunnel"="culvert"]${around};);out geom;`
    const response = await fetch(endpoint,{method:'POST',body:new URLSearchParams({data:query}),
      signal:AbortSignal.timeout(210000)})
    if (!response.ok) throw Error(`Overpass returned HTTP ${response.status}`)
    const result = await response.json()
    if (!Array.isArray(result.elements) || result.remark) throw Error(result.remark ?? 'Missing OSM elements')
    elements.push(...result.elements)
  }
}
const features = normalizeRoadside(elements)
await writeFile(new URL('../roadside.json',import.meta.url),JSON.stringify({source:'OpenStreetMap',features}))
console.log(`Captured ${features.length} OSM roadside features`)
