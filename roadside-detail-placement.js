import {roadHalfWidth} from './road-profile.js'

// Deterministic roadside dressing: every placement is hashed from the route distance, so the same
// stretch of road always grows the same rocks, scrub, trees and fences no matter where the ring is built.
const hash = (a,b,c=0) => {
  let h = Math.imul(a|0,374761393)+Math.imul(b|0,668265263)+Math.imul(c|0,2246822519)|0
  h = Math.imul(h^h>>>13,1274126177)
  h ^= h>>>16
  return (h>>>0)/4294967296
}
const smooth = (a,b,x) => { const t = Math.min(1,Math.max(0,(x-a)/(b-a))); return t*t*(3-2*t) }

export const detailStep = 3
export const detailKinds = ['boulder','shrub','conifer','broadleaf','post','rail','marker']

export function roadsideDetail(track,d,radius,ground,center) {
  const items = []
  const low = Math.max(0,d-radius), high = Math.min(track.length,d+radius)
  const frame = s => {
    const p = track.at(s), a = track.at(Math.max(0,s-2)), b = track.at(Math.min(track.length,s+2))
    const dx = b.x-a.x, dz = b.z-a.z, length = Math.hypot(dx,dz)
    return length ? {p,fx:dx/length,fz:dz/length,half:roadHalfWidth(p.y ?? 0)} : undefined
  }
  const place = (kind,f,side,offset,seed,scale,yaw=0) => {
    const x = f.p.x-f.fz*side*offset, z = f.p.z+f.fx*side*offset
    if (Math.hypot(x-center.x,z-center.z)>radius) return
    const y = ground(x,z)
    if (y===undefined) return
    items.push({kind,x,y,z,scale,yaw,tint:.82+hash(seed,7,side)*.3})
  }
  for (let s=Math.ceil(low/detailStep)*detailStep;s<=high;s+=detailStep) {
    const f = frame(s)
    if (!f) continue
    const alt = f.p.y ?? 0, id = Math.round(s/detailStep)
    const alpine = smooth(2300,2850,alt), meadow = 1-smooth(1960,2140,alt)
    for (const side of [-1,1]) {
      const r = k => hash(id,side*17+k,3)
      if (r(1)<.07+.22*alpine) place('boulder',f,side,f.half+1.8+r(2)*9,id+side,.45+r(3)**2*1.5,r(4)*6.28)
      if (r(5)<.5-.3*alpine) place('shrub',f,side,f.half+1.2+r(6)*10,id+side*3,.6+r(7)*.9,r(8)*6.28)
      // Sparse near the road so the forest proper still reads as forest behind it.
      if (r(9)<.3*(1-alpine*.8)*(1-meadow*.7)) {
        const conifer = alt>2250 ? r(10)<.9 : alt>1900 ? r(10)<.45 : r(10)<.15
        place(conifer ? 'conifer' : 'broadleaf',f,side,f.half+6+r(11)*16,id+side*5,5+r(12)*6.5,r(13)*6.28)
      }
    }
  }
  // Ranch fence in runs of whole stretches through the lower valleys, aligned along the road.
  for (let s=Math.ceil(low/5)*5;s<=high;s+=5) {
    const f = frame(s), g = frame(Math.min(track.length,s+5))
    if (!f || !g || (f.p.y ?? 0)>2150) continue
    for (const side of [-1,1]) {
      if (hash(Math.floor(s/90),side,41)>.4) continue
      const offset = f.half+3.4, at = k => ({x:k.p.x-k.fz*side*offset,z:k.p.z+k.fx*side*offset})
      const a = at(f), b = at(g)
      if (Math.hypot(a.x-center.x,a.z-center.z)>radius) continue
      const ya = ground(a.x,a.z), yb = ground(b.x,b.z)
      if (ya===undefined || yb===undefined) continue
      items.push({kind:'post',x:a.x,y:ya,z:a.z,scale:1,yaw:0,tint:.85+hash(Math.round(s),side,9)*.2})
      const length = Math.hypot(b.x-a.x,b.z-a.z)
      items.push({kind:'rail',x:(a.x+b.x)/2,y:(ya+yb)/2,z:(a.z+b.z)/2,scale:length,yaw:Math.atan2(b.x-a.x,b.z-a.z),
        pitch:Math.atan2(yb-ya,length),tint:1})
    }
  }
  // Distance markers every 500 m on the right shoulder.
  for (let s=Math.ceil(low/500)*500;s<=high;s+=500) {
    if (s<=0 || s>=track.length) continue
    const f = frame(s)
    if (f) place('marker',f,1,f.half+1.5,s,1,Math.atan2(-f.fx,-f.fz))
  }
  return items
}

// Splits items into near/far LOD buckets by distance to the viewer; anything past `reach` is culled.
export function lodSplit(items,x,z,near,reach) {
  const result = {near:[],far:[]}
  for (const item of items) {
    const d = Math.hypot(item.x-x,item.z-z)
    if (d>reach) continue
    ;(d<near ? result.near : result.far).push(item)
  }
  return result
}
