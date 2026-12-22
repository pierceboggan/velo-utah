import {roadHalfWidth} from './road-profile.js'

export const segmentDistanceSquared = (p,a,b) => {
  const dx = b.x-a.x, dz = b.z-a.z
  const t = Math.max(0,Math.min(1,((p.x-a.x)*dx+(p.z-a.z)*dz)/(dx*dx+dz*dz || 1)))
  return (p.x-a.x-t*dx)**2+(p.z-a.z-t*dz)**2
}

// Signed heading change per metre; negative turns right, positive turns left.
export function turnRate(track,s,span=12) {
  const a = track.at(Math.max(0,s-span)), p = track.at(s), b = track.at(Math.min(track.length,s+span))
  const heading = (u,v) => Math.atan2(v.x-u.x,v.z-u.z)
  const turn = heading(p,b)-heading(a,p)
  return ((turn+3*Math.PI)%(2*Math.PI)-Math.PI)/span
}
const tightCurve = 1/45, chevronLimit = 2650, rockfallFrom = 2890

export function mappedRoadside(features,track,center,radius,ground) {
  const rails = [], signs = [], lines = [], poles = []
  const reach = radius+150
  const placed = (lon,lat) => {
    const p = track.project(lon,lat)
    return {...p,y:ground(p.x,p.z)}
  }
  for (const feature of features) {
    const {kinds} = feature
    if (feature.type === 'way' && (kinds.includes('aerialway') || kinds.includes('power'))) {
      const points = feature.geometry.map(([lon,lat]) => placed(lon,lat))
      if (points.some(p => Math.hypot(p.x-center.x,p.z-center.z)<=reach))
        lines.push({kind:kinds.includes('aerialway') ? 'aerialway' : 'power',points})
      continue
    }
    if (feature.type === 'node' && kinds.includes('power')) {
      const p = placed(...feature.geometry[0])
      if (p.y!==undefined && Math.hypot(p.x-center.x,p.z-center.z)<=radius) poles.push(p)
      continue
    }
    if (!kinds.includes('guardrail') && !kinds.includes('sign')) continue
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
  const vertices = lines.filter(line => line.kind === 'power').flatMap(line => line.points)
  const standalone = poles.filter(p => !vertices.some(q => Math.hypot(p.x-q.x,p.z-q.z)<1))
  return {rails,signs,lines,poles:standalone}
}

export function inferredRoadside(track,d,radius,ground,mappedRails) {
  const rails = [], poles = [], signs = [], fence = []
  const frame = distance => {
    const p = track.at(distance), a = track.at(Math.max(0,distance-2)), b = track.at(Math.min(track.length,distance+2))
    const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
    return length ? {p,fx:dx/length,fz:dz/length,half:roadHalfWidth(p.y ?? 0)} : undefined
  }
  const position = (distance,side,offset) => {
    const f = frame(distance)
    if (!f) return
    const x = f.p.x-f.fz*side*offset, z = f.p.z+f.fx*side*offset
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
  // Timber chevrons line the outside of tight bends below Empire Pass; every bend gets a warning diamond.
  const tight = s => s>=12 && s<=track.length-12 && Math.abs(turnRate(track,s))>tightCurve
  for (let s=Math.ceil(low/8)*8;s<=high;s+=8) {
    const f = frame(s)
    if (!f || (f.p.y ?? 0)>=chevronLimit || !tight(s)) continue
    const turn = turnRate(track,s), p = position(s,Math.sign(turn),f.half+1.6)
    if (p) signs.push({...p,kind:'chevron',yaw:Math.atan2(-f.fx,-f.fz),flip:turn>0})
  }
  let warned = -Infinity
  for (let s=Math.ceil((low+45)/4)*4-60;s<=Math.min(track.length,high+45);s+=4) {
    if (!tight(s) || tight(s-4) || s-warned<60) continue
    warned = s
    const at = s-45, f = frame(at), p = f && at>=low && position(at,1,f.half+1.4)
    if (p) signs.push({...p,kind:'curve',yaw:Math.atan2(-f.fx,-f.fz),flip:turnRate(track,s)>0})
  }
  // Chain-link rockfall fence on a concrete barrier where the summit road is cut into steep slopes.
  for (const side of [-1,1]) for (let s=Math.ceil(low/4)*4;s+4<=high;s+=4) {
    const sample = t => {
      const f = frame(t)
      if (!f || (f.p.y ?? 0)<rockfallFrom) return
      const foot = position(t,side,f.half+1.1), slope = position(t,side,f.half+5)
      return foot && slope && slope.y-foot.y>=1.6 ? foot : undefined
    }
    const a = sample(s), b = sample(s+4)
    if (a && b && sample(s-4) && sample(s+8)) fence.push({a,b})
  }
  return {rails,poles,signs,fence}
}
