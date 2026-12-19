import {tileSize} from './scenery-grid.js'

export const tilesPerSide = 4
export const landscapeSize = tileSize*tilesPerSide
export const landscapeRadius = 15000
export const landscapeGrid = 256
export const detailGrid = 512
export const landscapeHeader = landscapeGrid**2*2+detailGrid**2/4

export const landscapeBounds = (i,j) => [
  i*landscapeSize,j*landscapeSize,(i+1)*landscapeSize,(j+1)*landscapeSize
]

export function landscapeParent(i,j) {
  const x = Math.floor(i/tilesPerSide), z = Math.floor(j/tilesPerSide)
  return {key:`${x}_${z}`,index:(tilesPerSide-1-j+z*tilesPerSide)*tilesPerSide+i-x*tilesPerSide}
}

export const tileDistance = ({west,north,width,depth},x,z) =>
  Math.hypot(Math.max(west-x,0,x-west-width),Math.max(north-z,0,z-north-depth))

export function projectBounds(track,[w,s,e,n]) {
  const nw = track.project(w,n), se = track.project(e,s)
  return {west:nw.x,north:nw.z,width:se.x-nw.x,depth:se.z-nw.z}
}

export function landscapeCoverage(track) {
  const tiles = new Set()
  const interval = 500
  for (let d=0;d<track.length+interval;d+=interval) {
    const {x,z} = track.at(Math.min(d,track.length))
    const a = track.unproject(x-landscapeRadius-interval,z-landscapeRadius-interval)
    const b = track.unproject(x+landscapeRadius+interval,z+landscapeRadius+interval)
    for (let j=Math.floor(b.lat/landscapeSize);j<=Math.floor(a.lat/landscapeSize);j++) {
      for (let i=Math.floor(a.lon/landscapeSize);i<=Math.floor(b.lon/landscapeSize);i++) {
        if (tileDistance(projectBounds(track,landscapeBounds(i,j)),x,z)<=landscapeRadius+interval)
          tiles.add(`${i}_${j}`)
      }
    }
  }
  return tiles
}

export function decodeLandscape(data) {
  const bytes = new Uint8Array(data)
  if (bytes.length<=landscapeHeader+2 || bytes[landscapeHeader]!==255 || bytes[landscapeHeader+1]!==216)
    throw Error('Incomplete landscape tile')
  const view = new DataView(data)
  const heights = Uint16Array.from({length:landscapeGrid**2},(_,i) => view.getUint16(i*2,true))
  const mask = bytes.subarray(heights.byteLength,landscapeHeader)
  return {heights,mask,photo:bytes.subarray(landscapeHeader)}
}

export function detailAt(mask,u,v) {
  const x = Math.min(detailGrid-1,Math.floor(u*detailGrid))
  const z = Math.min(detailGrid-1,Math.floor(v*detailGrid))
  const index = z*detailGrid+x
  return (mask[index>>2]>>((index&3)*2))&3
}
