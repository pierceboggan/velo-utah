import roadside from './roadside.json' with {type:'json'}
import highways from './ride-audio-highways.json' with {type:'json'}

const reach = 80, tile = 96
const gravel = /^(gravel|fine_gravel|unpaved|compacted|pebblestone|ground|dirt|earth|sand)$/
const roads = [...roadside.features,...Object.entries(highways).map(([ref,geometry]) =>
  ({kinds:['road'],tags:{ref},geometry}))]

function isTrafficRoad(tags) {
  if (tags.ref) return /(?:^|;)\s*(?:US\s*40|(?:UT|SR)\s*-?\s*(?:224|248))\s*(?:;|$)/i.test(tags.ref)
  // The original corridor capture omits refs. These are its US 40 and UT 248 segments.
  return tags.highway === 'motorway' || tags.highway === 'trunk' && tags.name === 'Kearns Boulevard' ||
    tags.highway === 'primary' && (!tags.name || tags.name === 'West 200 South') ||
    tags.name === 'Park Avenue' && /^(primary|trunk)$/.test(tags.highway)
}

export function roadSound(track,features = roads) {
  const buckets = new Map()
  for (const {kinds,tags,geometry} of features) {
    if (!kinds.includes('road')) continue
    const traffic = isTrafficRoad(tags)
    if (!tags.surface && !traffic) continue
    const surface = !tags.surface ? undefined : gravel.test(tags.surface) ? 'gravel'
      : tags.surface === 'chipseal' || tags.name === 'Guardsman Pass Road' ? 'chipseal' : 'asphalt'
    let a = track.project(...geometry[0])
    for (let i=1;i<geometry.length;i++) {
      const b = track.project(...geometry[i])
      const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
      if (length) {
        const segment = {a,dx:dx/length,dz:dz/length,length,surface,traffic}
        for (let x=Math.floor(Math.min(a.x,b.x)/tile);x<=Math.floor(Math.max(a.x,b.x)/tile);x++)
          for (let z=Math.floor(Math.min(a.z,b.z)/tile);z<=Math.floor(Math.max(a.z,b.z)/tile);z++) {
            const key = `${x},${z}`
            if (!buckets.has(key)) buckets.set(key,[])
            buckets.get(key).push(segment)
          }
      }
      a = b
    }
  }
  return (point,forward) => {
    let surface = 'asphalt', surfaceDistance = 11**2, highway, highwayDistance = reach**2
    for (let x=Math.floor((point.x-reach)/tile);x<=Math.floor((point.x+reach)/tile);x++)
      for (let z=Math.floor((point.z-reach)/tile);z<=Math.floor((point.z+reach)/tile);z++)
        for (const segment of buckets.get(`${x},${z}`) ?? []) {
          const {a,dx,dz,length} = segment
          const along = Math.max(0,Math.min(length,(point.x-a.x)*dx+(point.z-a.z)*dz))
          const px = a.x+along*dx, pz = a.z+along*dz, distance = (px-point.x)**2+(pz-point.z)**2
          if (segment.surface && distance<surfaceDistance && Math.abs(dx*forward.x+dz*forward.z)>.72) {
            surfaceDistance = distance
            surface = segment.surface
          }
          if (segment.traffic && distance<highwayDistance) {
            highwayDistance = distance
            highway = {x:px,z:pz,dx,dz,distance:Math.sqrt(distance)}
          }
        }
    return {surface,highway}
  }
}

export function canopySound(point,forward,crowns) {
  let conifer = 0, aspen = 0, coniferSide = 0, aspenSide = 0
  for (const {x,z,kind} of crowns) {
    if (kind !== 0 && kind !== 1) continue
    const dx = x-point.x, dz = z-point.z, distance = Math.hypot(dx,dz)
    if (distance>=65) continue
    const weight = (1-distance/65)**2
    const side = (forward.x*dz-forward.z*dx)/Math.max(1,distance)
    if (kind === 1) { aspen += weight; aspenSide += weight*side }
    else { conifer += weight; coniferSide += weight*side }
  }
  return {aspen:1-Math.exp(-aspen/8),conifer:1-Math.exp(-conifer/8),
    aspenPan:.75*aspenSide/(aspen || 1),coniferPan:.75*coniferSide/(conifer || 1)}
}
