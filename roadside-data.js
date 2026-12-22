function classify({type,tags = {}}) {
  const kinds = []
  if (type === 'way' && tags.barrier === 'guard_rail') kinds.push('guardrail')
  if (tags.traffic_sign || tags.highway === 'traffic_sign') kinds.push('sign')
  if (type === 'way' && tags.highway && ['width','lanes','surface','bridge','tunnel','culvert','ref'].some(key => tags[key]))
    kinds.push('road')
  if (type === 'way' && (tags.tunnel === 'culvert' || tags.culvert && tags.culvert !== 'no')) kinds.push('culvert')
  if (type === 'way' && ['chair_lift','gondola','mixed_lift','cable_car'].includes(tags.aerialway)) kinds.push('aerialway')
  if (type === 'way' && ['line','minor_line'].includes(tags.power) || type === 'node' && tags.power === 'pole')
    kinds.push('power')
  return kinds
}

export function mapRoadside(result) {
  if (!['0.6',0.6].includes(result?.version) ||
      !Array.isArray(result.elements) || result.error || result.remark)
    throw Error('Incomplete OSM map response')
  const nodes = new Map(result.elements.filter(({type}) => type === 'node').map(node => [node.id,node]))
  return result.elements.filter(element =>
    ['node','way'].includes(element.type) && classify(element).length).map(element => {
    if (element.type === 'node') return element
    if (!Array.isArray(element.nodes) || element.nodes.length<2)
      throw Error(`Missing OSM geometry for way/${element.id}`)
    const geometry = element.nodes.map(id => {
      const node = nodes.get(id)
      if (!node) throw Error(`Missing OSM node/${id} for way/${element.id}`)
      return node
    })
    return {...element,geometry}
  })
}

// Keep OSM identifiers and relevant tags, deduplicating overlapping capture boxes.
export function normalizeRoadside(elements) {
  const found = new Map()
  for (const element of elements) {
    const {type,id,tags = {}} = element
    const kinds = classify(element)
    if (!kinds.length) continue
    const geometry = type === 'node' ? [[element.lon,element.lat]]
      : (element.geometry ?? []).map(point => [point.lon,point.lat])
    if (!Number.isSafeInteger(id) || geometry.length<(type === 'way' ? 2 : 1) ||
        geometry.some(point => !point.every(Number.isFinite))) {
      throw Error(`Invalid OSM geometry for ${type}/${id}`)
    }
    const keep = Object.fromEntries(Object.entries(tags).filter(([key]) =>
      ['barrier','traffic_sign','highway','width','lanes','surface','bridge','tunnel','culvert','waterway','name','ref','direction',
        'aerialway','power'].includes(key)))
    found.set(`${type}/${id}`,{type,id,kinds,tags:keep,geometry})
  }
  return [...found.values()].sort((a,b) => a.type.localeCompare(b.type) || a.id-b.id)
}
