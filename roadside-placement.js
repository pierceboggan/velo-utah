export const segmentDistanceSquared = (p,a,b) => {
  const dx = b.x-a.x, dz = b.z-a.z
  const t = Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz || 1)))
  return (p.x-a.x-t*dx)**2+(p.z-a.z-t*dz)**2
}

export function mappedRoadside(features,track,center,radius,ground) {
  const rails = [], signs = []
  for (const feature of features) {
    if (!feature.kinds.includes('guardrail') && !feature.kinds.includes('sign')) continue
    const points = feature.geometry.map(([lon,lat]) => track.project(lon,lat))
    if (feature.kinds.includes('guardrail')) {
      for (let i=1;i<points.length;i++) {
        const a = points[i-1], b = points[i], length = Math.hypot(b.x-a.x,b.z-a.z)
        const count = Math.ceil(length/4)
        for (let j=0;j<count;j++) {
          const p = t => ({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t})
          const start = p(j/count), end = p((j+1)/count)
          if (segmentDistanceSquared(center,start,end)>radius**2) continue
          const y0 = ground(start.x,start.z), y1 = ground(end.x,end.z)
          if (y0!==undefined && y1!==undefined) rails.push({a:{...start,y:y0},b:{...end,y:y1},mapped:true})
        }
      }
    }
    if (feature.kinds.includes('sign') && points.length) {
      const p = points[0], y = ground(p.x,p.z)
      if (y!==undefined && Math.hypot(p.x-center.x,p.z-center.z)<=radius)
        signs.push({...p,y,tags:feature.tags})
    }
  }
  return {rails,signs}
}

export function inferredRoadside(track,d,radius,ground,mappedRails) {
  const rails = [], poles = []
  const position = (distance,side,offset) => {
    const p = track.at(distance), a = track.at(Math.max(0,distance-2)), b = track.at(Math.min(track.length,distance+2))
    const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
    if (!length) return
    const x = p.x-dz/length*side*offset, z = p.z+dx/length*side*offset
    const y = ground(x,z)
    return y===undefined ? undefined : {x,y,z}
  }
  const low = Math.max(0,d-radius), high = Math.min(track.length,d+radius)
  for (let s=Math.ceil(low/30)*30;s<=high;s+=30) for (const side of [-1,1]) {
    const p = position(s,side,4.5)
    if (p) poles.push(p)
  }
  for (const side of [-1,1]) for (let s=Math.ceil(low/4)*4;s+4<=high;s+=4) {
    if (s<4 || s+8>track.length) continue
    const sample = t => {
      const near = position(t,side,4.5), far = position(t,side,10)
      return near && far && near.y-far.y>=2.5 ? near : undefined
    }
    const a = sample(s), b = sample(s+4), before = sample(s-4), after = sample(s+8)
    if (!a || !b || !before || !after) continue
    const midpoint = {x:(a.x+b.x)/2,z:(a.z+b.z)/2}
    if (mappedRails.some(rail => segmentDistanceSquared(midpoint,rail.a,rail.b)<4**2)) continue
    rails.push({a,b,mapped:false})
  }
  return {rails,poles}
}
