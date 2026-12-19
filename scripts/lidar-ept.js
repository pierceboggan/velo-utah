// Minimal reader for USGS 3DEP Entwine Point Tile (EPT) lidar on AWS Open Data.
import {createLazPerf} from 'laz-perf'

const R = 6378137
export const mercator = (lon,lat) => [R*lon*Math.PI/180,R*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))]
export const geographic = (x,y) => [x/R*180/Math.PI,(2*Math.atan(Math.exp(y/R))-Math.PI/2)*180/Math.PI]

const bucket = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/'
let laz

async function get(url,type='json') {
  for (let attempt=0;;attempt++) {
    try {
      const response = await fetch(url,{signal:AbortSignal.timeout(120000)})
      if (response.status===404) return
      if (!response.ok) throw Error(`HTTP ${response.status}`)
      return type==='json' ? response.json() : new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (attempt>=4) throw Error(`${url}: ${error.message}`)
      await new Promise(resolve => setTimeout(resolve,2000*(attempt+1)))
    }
  }
}

export async function dataset(name) {
  const root = bucket+name+'/'
  const info = await get(root+'ept.json')
  const hierarchy = new Map()
  async function load(key) {
    const page = await get(`${root}ept-hierarchy/${key}.json`)
    for (const [k,count] of Object.entries(page)) hierarchy.set(k,count)
  }
  await load('0-0-0-0')
  const [x0,y0,z0,x1] = info.bounds
  const side = x1-x0

  // Every node whose cube meets the box, down to maxDepth, fetching hierarchy pages lazily.
  async function nodes([west,south,east,north],maxDepth) {
    const found = []
    async function visit(d,x,y,z) {
      const key = `${d}-${x}-${y}-${z}`
      let count = hierarchy.get(key)
      if (count===undefined) return
      if (count===-1) {
        await load(key)
        count = hierarchy.get(key)
      }
      const size = side/2**d
      const w = x0+x*size, s = y0+y*size
      if (w>east || w+size<west || s>north || s+size<south) return
      if (count>0) found.push(key)
      if (d===maxDepth) return
      for (const [dx,dy,dz] of [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]])
        await visit(d+1,2*x+dx,2*y+dy,2*z+dz)
    }
    await visit(0,0,0,0)
    return found
  }

  // Decode one node into packed [x,y,z,class,returnNumber,returnCount] rows.
  async function points(key) {
    const bytes = await get(`${root}ept-data/${key}.laz`,'bytes')
    if (!bytes) return new Float64Array(0)
    laz ??= await createLazPerf()
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
    const scale = [131,139,147].map(o => view.getFloat64(o,true))
    const offset = [155,163,171].map(o => view.getFloat64(o,true))
    const file = laz._malloc(bytes.length)
    laz.HEAPU8.set(bytes,file)
    const reader = new laz.LASZip()
    try {
      reader.open(file,bytes.length)
      const count = reader.getCount(), length = reader.getPointLength(), format = reader.getPointFormat()
      const point = laz._malloc(length)
      const out = new Float64Array(count*6)
      try {
        for (let i=0;i<count;i++) {
          reader.getPoint(point)
          const p = new DataView(laz.HEAPU8.buffer,point,length)
          const extended = format>=6
          const returns = p.getUint8(14)
          out.set([
            p.getInt32(0,true)*scale[0]+offset[0],
            p.getInt32(4,true)*scale[1]+offset[1],
            p.getInt32(8,true)*scale[2]+offset[2],
            extended ? p.getUint8(16) : p.getUint8(15)&31,
            extended ? returns&15 : returns&7,
            extended ? returns>>4 : (returns>>3)&7
          ],i*6)
        }
      } finally {
        laz._free(point)
      }
      return out
    } finally {
      reader.delete()
      laz._free(file)
    }
  }

  return {info,nodes,points}
}
