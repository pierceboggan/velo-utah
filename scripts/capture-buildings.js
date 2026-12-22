import {writeFile} from 'node:fs/promises'
import {routes, course} from '../ride.js'
import {tileBounds, tileKey, tileSize} from '../scenery-grid.js'

const service = 'https://services1.arcgis.com/99lidPhWCzftIe9K/ArcGIS/rest/services/Buildings/FeatureServer/0/query'
const tiles = new Map(), corridors = []
// Empire Pass is a prefix of Guardsman Pass.
for (const {points} of routes.filter(route => route.name!=='Empire Pass')) {
  const track = course(points), [lon,lat] = points[0]
  const scale = track.project(lon+1,lat).x
  const corridor = []
  for (let d=0;d<track.length+40;d+=40) {
    const {x,z} = track.at(Math.min(d,track.length))
    corridor.push([x,z])
    for (const xOffset of [-250,250]) for (const zOffset of [-250,250]) {
      const i = Math.floor((lon+(x+xOffset)/scale)/tileSize)
      const j = Math.floor((lat-(z+zOffset)/111195)/tileSize)
      tiles.set(tileKey(i,j),tileBounds(i,j))
    }
  }
  corridors.push({track,corridor})
}

const structures = {}
for (const bounds of tiles.values()) {
  for (let offset=0;;) {
    const query = new URLSearchParams({
      where:'1=1',geometry:bounds.join(','),geometryType:'esriGeometryEnvelope',
      inSR:'4326',outSR:'4326',outFields:'OBJECTID',orderByFields:'OBJECTID',
      geometryPrecision:'6',resultOffset:String(offset),resultRecordCount:'1000',f:'geojson'
    })
    const response = await fetch(`${service}?${query}`,{signal:AbortSignal.timeout(60000)})
    if (!response.ok) throw Error(`Footprint service returned HTTP ${response.status}`)
    const {features,error} = await response.json()
    if (!features) throw Error(error?.message ?? 'Missing building features')
    for (const {geometry,properties:{OBJECTID:id}} of features) {
      if (!geometry || id in structures) continue
      const polygons = geometry.type==='Polygon' ? [geometry.coordinates] : geometry.coordinates
      const rings = polygons.map(([ring]) => ring)
      const [[lon,lat]] = rings[0]
      if (!corridors.some(({track,corridor}) => {
        const {x,z} = track.project(lon,lat)
        return corridor.some(([rx,rz]) => (x-rx)**2+(z-rz)**2<220**2)
      })) continue
      structures[id] = rings
    }
    if (features.length<1000) break
    offset += features.length
  }
}
const result = {}
for (const rings of Object.values(structures)) for (const ring of rings) {
  const vertices = ring.slice(0,-1)
  if (vertices.length<3) continue
  const [lon,lat] = vertices[0]
  const i = Math.floor(lon/tileSize), j = Math.floor(lat/tileSize), key = tileKey(i,j)
  const [west,,,north] = tileBounds(i,j)
  const footprints = result[key] ??= []
  footprints.push(vertices.flatMap(([x,y]) =>
    [Math.round((x-west)*1e6),Math.round((north-y)*1e6)]))
}
await writeFile(new URL('../buildings.json',import.meta.url),JSON.stringify(result))
console.log(`${Object.values(result).flat().length} building footprints captured`)
