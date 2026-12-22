import {mkdir, readdir, writeFile} from 'node:fs/promises'
import {routes, course} from '../ride.js'
import {tileBounds, tileSize, gridSize, tileKey, sceneryRadius} from '../scenery-grid.js'
import {encodeSceneryPhoto} from './encode-scenery-photo.js'

const dem = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
const naip = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'
const usda = 'https://apps.geo.fpac.usda.gov/geo-imagery/rest/services/naip/conus_naip/ImageServer/exportImage'
const output = new URL('../scenery/',import.meta.url)
const tiles = new Map()
for (const {points} of routes) {
  const track = course(points)
  const [lon,lat] = points[0]
  const dx = track.project(lon+1,lat).x
  for (let d=0;d<track.length+250;d+=250) {
    const {x,z} = track.at(Math.min(d,track.length))
    for (let row=-3;row<=3;row++) for (let col=-4;col<=4;col++) {
      const i = Math.floor((lon+x/dx)/tileSize)+col
      const j = Math.floor((lat-z/111195)/tileSize)+row
      const [w,s,e,n] = tileBounds(i,j)
      const nw = track.project(w,n), se = track.project(e,s)
      if (Math.hypot(Math.max(nw.x-x,0,x-se.x),Math.max(nw.z-z,0,z-se.z)) <= sceneryRadius+500)
        tiles.set(tileKey(i,j),[w,s,e,n])
    }
  }
}

async function raster(endpoint,bbox,size,options) {
  for (let attempt=0;;attempt++) {
    try {
      const signal = AbortSignal.timeout(60000)
      const source = endpoint===naip && attempt%2===1 ? usda : endpoint
      const query = new URLSearchParams({
        bbox:bbox.map(value => String(Number(value.toFixed(10+attempt)))).join(','),
        bboxSR:'4326',imageSR:'4326',size:`${size},${size}`,adjustAspectRatio:'false',...options,
        ...(endpoint===naip ? {compressionQuality:String(82+attempt)} : {}),f:'image'
      })
      const response = await fetch(`${source}?${query}`,{signal})
      if (!response.ok) throw Error(`${new URL(source).hostname} returned HTTP ${response.status}`)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (attempt===3) throw error
      await new Promise(resolve => setTimeout(resolve,2000*(attempt+1)))
    }
  }
}

function elevations(tiff) {
  // The uncompressed float export fits in one 128 x 128 GeoTIFF tile.
  if (tiff.readUInt32LE(0)!==0x002a4949) throw Error('Expected little-endian GeoTIFF')
  const directory = tiff.readUInt32LE(4), tags = new Map()
  for (let i=0;i<tiff.readUInt16LE(directory);i++) {
    const p = directory+2+12*i
    if (tiff.readUInt32LE(p+4)===1) tags.set(tiff.readUInt16LE(p),tiff.readUInt32LE(p+8))
  }
  const count = gridSize**2, offset = tags.get(324)
  if ([256,257,322,323].some(tag => tags.get(tag)!==gridSize) ||
      tags.get(258)!==32 || tags.get(259)!==1 || tags.get(339)!==3 ||
      tags.get(325)!==4*count || !(offset+4*count<=tiff.length))
    throw Error('Unexpected elevation TIFF layout')
  const result = Buffer.alloc(count*2)
  for (let i=0;i<count;i++) {
    const h = tiff.readFloatLE(offset+4*i)
    if (!(h>1000 && h<4500)) throw Error(`Unexpected Park City elevation: ${h}`)
    result.writeUInt16LE(Math.round(10*h),i*2)
  }
  return result
}

await mkdir(output,{recursive:true})
const existing = new Set(await readdir(output))
const selection = process.argv.slice(2).filter(arg => arg!=='--refresh')
for (const key of selection) if (!tiles.has(key)) throw Error(`Unknown scenery tile ${key}`)
const queue = [...tiles].filter(([key]) => (!selection.length || selection.includes(key)) &&
  (process.argv.includes('--refresh') || !existing.has(`${key}.bin`)))
const errors = []
await Promise.all(Array.from({length:10},async () => {
  for (let item; (item = queue.shift());) {
    const [key,bounds] = item
    const half = tileSize/(2*(gridSize-1))
    const padded = bounds.map((value,i) => value+(i<2?-half:half))
    try {
      const tiff = await raster(dem,padded,gridSize,{format:'tiff',pixelType:'F32',compression:'None'})
      const photo = await raster(naip,bounds,1024,{format:'jpg',bandIds:'0,1,2'})
      await writeFile(new URL(`${key}.bin`,output),Buffer.concat([elevations(tiff),await encodeSceneryPhoto(photo)]))
      console.log(key)
    } catch (error) {
      errors.push(key)
      console.error(`Could not capture scenery tile ${key}: ${error.message}`)
    }
  }
}))
if (errors.length) throw Error(`Missing ${errors.length} of ${tiles.size} scenery tiles`)
console.log(`Capture complete for ${selection.length || tiles.size} scenery tiles`)
