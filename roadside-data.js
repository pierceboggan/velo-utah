// Normalize Overpass output while retaining OSM identifiers and relevant tags.
export function normalizeRoadside(elements) {
  const found = new Map()
  for (const element of elements) {
    const {type,id,tags = {}} = element
    const geometry = type === 'node' ? [[element.lon,element.lat]]
      : (element.geometry ?? []).map(point => [point.lon,point.lat])
    if (!Number.isSafeInteger(id) || !geometry.length ||
        geometry.some(point => !point.every(Number.isFinite))) {
      throw Error(`Invalid OSM geometry for ${type}/${id}`)
    }
    const kinds = []
    if (tags.barrier === 'guard_rail') kinds.push('guardrail')
    if (tags.traffic_sign || tags.highway === 'traffic_sign') kinds.push('sign')
    if (tags.highway && ['width','lanes','surface','bridge','tunnel'].some(key => tags[key])) kinds.push('road')
    if (tags.tunnel === 'culvert') kinds.push('culvert')
    if (!kinds.length) continue
    const keep = Object.fromEntries(Object.entries(tags).filter(([key]) =>
      ['barrier','traffic_sign','highway','width','lanes','surface','bridge','tunnel','waterway','name','direction'].includes(key)))
    found.set(`${type}/${id}`,{type,id,kinds,tags:keep,geometry})
  }
  return [...found.values()].sort((a,b) => a.type.localeCompare(b.type) || a.id-b.id)
}
