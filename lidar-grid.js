// Lidar corridor tiles: 128 x 128 cells on a Web Mercator grid of 128 m (about 97 m at Park City).
export const tileMeters = 128
export const cells = 128
// Real meters either side of each route that get lidar ground, canopy mask and trees.
export const corridor = 200

const base = 1000

export function encodeTile(ground,mask,trees) {
  const n = cells*cells
  const buffer = new ArrayBuffer(2*n+2+5*trees.length)
  const view = new DataView(buffer)
  for (let c=0;c<n;c++) view.setUint16(2*c,Math.round((ground[c]-base)*10)<<1|mask[c],true)
  view.setUint16(2*n,trees.length,true)
  trees.forEach((tree,i) => {
    const o = 2*n+2+5*i
    view.setUint8(o,Math.min(255,Math.round(tree.x*2)))
    view.setUint8(o+1,Math.min(255,Math.round(tree.y*2)))
    view.setUint8(o+2,Math.min(255,Math.round(tree.h*5)))
    view.setUint8(o+3,Math.min(255,Math.round(tree.r*20)))
    view.setUint8(o+4,tree.kind)
  })
  return new Uint8Array(buffer)
}

export function decodeTile(bytes) {
  const n = cells*cells
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const ground = new Float32Array(n), mask = new Uint8Array(n)
  for (let c=0;c<n;c++) {
    const v = view.getUint16(2*c,true)
    ground[c] = base+(v>>1)/10
    mask[c] = v&1
  }
  const count = view.getUint16(2*n,true), trees = []
  for (let i=0;i<count;i++) {
    const o = 2*n+2+5*i
    trees.push({x:view.getUint8(o)/2,y:view.getUint8(o+1)/2,h:view.getUint8(o+2)/5,
      r:view.getUint8(o+3)/20,kind:view.getUint8(o+4)})
  }
  return {ground,mask,trees}
}
