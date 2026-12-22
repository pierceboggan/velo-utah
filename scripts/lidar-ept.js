// Minimal reader for USGS 3DEP Entwine Point Tile (EPT) lidar on AWS Open Data.
import {createLazPerf} from 'laz-perf'
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {join} from 'node:path'

const R = 6378137
export const mercator = (lon,lat) => [R*lon*Math.PI/180,R*Math.log(Math.tan(Math.PI/4+lat*Math.PI/360))]
export const geographic = (x,y) => [x/R*180/Math.PI,(2*Math.atan(Math.exp(y/R))-Math.PI/2)*180/Math.PI]

const bucket = 'https://s3-us-west-2.amazonaws.com/usgs-lidar-public/'
let laz

export async function get(url,type='json',timeout=120000) {
  for (let attempt=0;;attempt++) {
    try {
      const response = await fetch(url,{signal:AbortSignal.timeout(timeout)})
      if (response.status===404) return
      if (!response.ok) throw Error(`HTTP ${response.status}`)
      return type==='json' ? await response.json() : new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (attempt>=4) throw Error(`${url}: ${error.message}`)
      await new Promise(resolve => setTimeout(resolve,2000*(attempt+1)))
    }
  }
}

export const pointStride = 7

export async function readLaz(bytes,accept) {
  const wasm = await (laz ??= createLazPerf())
  const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
  const scale = [131,139,147].map(o => view.getFloat64(o,true))
  const offset = [155,163,171].map(o => view.getFloat64(o,true))
  const file = wasm._malloc(bytes.length)
  wasm.HEAPU8.set(bytes,file)
  const reader = new wasm.LASZip()
  try {
    reader.open(file,bytes.length)
    const count = reader.getCount(), length = reader.getPointLength(), format = reader.getPointFormat()
    const point = wasm._malloc(length)
    const out = accept ? undefined : new Float64Array(count*pointStride)
    try {
      const extended = format>=6
      let heap = wasm.HEAPU8, p = new DataView(heap.buffer,point,length)
      for (let i=0,o=0;i<count;i++,o+=pointStride) {
        reader.getPoint(point)
        if (heap!==wasm.HEAPU8) {
          heap = wasm.HEAPU8
          p = new DataView(heap.buffer,point,length)
        }
        const x = p.getInt32(0,true)*scale[0]+offset[0]
        const y = p.getInt32(4,true)*scale[1]+offset[1]
        const z = p.getInt32(8,true)*scale[2]+offset[2]
        const cls = extended ? p.getUint8(16) : p.getUint8(15)&31
        if (accept) accept(x,y,z,cls)
        else {
          const returns = p.getUint8(14)
          out[o] = x
          out[o+1] = y
          out[o+2] = z
          out[o+3] = cls
          out[o+4] = extended ? returns&15 : returns&7
          out[o+5] = extended ? returns>>4 : (returns>>3)&7
          out[o+6] = p.getUint16(12,true)
        }
      }
    } finally {
      wasm._free(point)
    }
    return out
  } finally {
    reader.delete()
    wasm._free(file)
  }
}

export async function dataset(name,cache) {
  const root = bucket+name+'/'
  const info = await get(root+'ept.json')
  if (!info || info.srs.horizontal!=='3857') throw Error(`${name}: expected a Web Mercator EPT dataset`)
  const cacheDir = cache && join(cache,name)
  if (cacheDir) await mkdir(cacheDir,{recursive:true})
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
      const size = side/2**d
      const w = x0+x*size, s = y0+y*size
      if (w>east || w+size<west || s>north || s+size<south) return
      const key = `${d}-${x}-${y}-${z}`
      let count = hierarchy.get(key)
      if (count===undefined) return
      if (count===-1) {
        await load(key)
        count = hierarchy.get(key)
      }
      if (count>0) found.push(key)
      if (d===maxDepth) return
      for (const [dx,dy,dz] of [[0,0,0],[1,0,0],[0,1,0],[1,1,0],[0,0,1],[1,0,1],[0,1,1],[1,1,1]])
        await visit(d+1,2*x+dx,2*y+dy,2*z+dz)
    }
    await visit(0,0,0,0)
    return found
  }

  // Decode packed [x,y,z,class,returnNumber,returnCount,intensity] rows.
  async function points(key) {
    const path = cacheDir && join(cacheDir,`${key}.laz`)
    let bytes
    if (path) {
      try { bytes = await readFile(path) }
      catch (error) { if (error.code!=='ENOENT') throw error }
    }
    if (!bytes) {
      bytes = await get(`${root}ept-data/${key}.laz`,'bytes')
      if (!bytes) throw Error(`${name}: missing indexed node ${key}`)
      if (path) {
        const temp = `${path}.${process.pid}.part`
        await writeFile(temp,bytes)
        await rename(temp,path)
      }
    }
    return readLaz(bytes)
  }

  return {info,nodes,points}
}
