import {spawn} from 'node:child_process'
import {mkdir,readdir,writeFile} from 'node:fs/promises'
import {course,routes} from '../ride.js'
import {detailGrid,landscapeBounds,landscapeCoverage,landscapeGrid} from '../landscape-grid.js'
import {encodeSceneryPhoto} from './encode-scenery-photo.js'

const dem = 'https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage'
const naip = 'https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage'
const usda = 'https://apps.geo.fpac.usda.gov/geo-imagery/rest/services/naip/conus_naip/ImageServer/exportImage'
const output = new URL('../landscape/',import.meta.url)
const tiles = [...new Set(routes.flatMap(route => [...landscapeCoverage(course(route.points))]))].sort()

async function raster(endpoints,bounds,size,options,magic,decode=bytes => bytes) {
  for (let attempt=0;;attempt++) {
    try {
      const source = endpoints[attempt%endpoints.length]
      const query = new URLSearchParams({
        bbox:bounds.map(value => value.toFixed(10+attempt)).join(','),
        bboxSR:'4326',imageSR:'4326',size:`${size},${size}`,adjustAspectRatio:'false',...options,f:'image'
      })
      const result = await fetch(`${source}?${query}`,{signal:AbortSignal.timeout(60000)})
      if (!result.ok) throw Error(`${new URL(source).hostname} returned HTTP ${result.status}`)
      const bytes = Buffer.from(await result.arrayBuffer())
      if (bytes.length<4 || bytes.readUInt16BE(0)!==magic)
        throw Error(`${new URL(source).hostname} did not return ${options.format}`)
      return await decode(bytes)
    } catch (error) {
      if (attempt===4) throw error
      await new Promise(resolve => setTimeout(resolve,2000*(attempt+1)))
    }
  }
}

function encodeElevations(tiff,size) {
  if (tiff.readUInt32LE(0)!==0x002a4949) throw Error('Expected little-endian GeoTIFF')
  const directory = tiff.readUInt32LE(4), tags = new Map()
  for (let i=0;i<tiff.readUInt16LE(directory);i++) {
    const p = directory+2+12*i
    tags.set(tiff.readUInt16LE(p),{count:tiff.readUInt32LE(p+4),value:tiff.readUInt32LE(p+8)})
  }
  const scalar = tag => tags.get(tag)?.count===1 ? tags.get(tag).value : undefined
  const width = scalar(322), height = scalar(323)
  const across = Math.ceil(size/width), down = Math.ceil(size/height)
  const offsets = tags.get(324), lengths = tags.get(325)
  if (scalar(256)!==size || scalar(257)!==size || scalar(258)!==32 || scalar(259)!==1 ||
      scalar(339)!==3 || !width || !height || offsets?.count!==across*down || lengths?.count!==offsets.count)
    throw Error('Unexpected elevation TIFF layout')
  const result = Buffer.alloc(size**2*2)
  for (let j=0;j<down;j++) for (let i=0;i<across;i++) {
    const tile = j*across+i
    const offset = offsets.count===1 ? offsets.value : tiff.readUInt32LE(offsets.value+4*tile)
    const length = lengths.count===1 ? lengths.value : tiff.readUInt32LE(lengths.value+4*tile)
    if (length!==width*height*4 || offset+length>tiff.length) throw Error('Incomplete elevation TIFF tile')
    for (let z=0;z<height && j*height+z<size;z++) for (let x=0;x<width && i*width+x<size;x++) {
      const h = tiff.readFloatLE(offset+4*(z*width+x))
      const col = i*width+x, row = j*height+z
      if (h>1000 && h<4500) result.writeUInt16LE(Math.round(10*h),2*(row*size+col))
      else if (h!==0 && h!==-999999 && h!==-9999)
        throw Error(`Unexpected Park City elevation: ${h} at column ${col}, row ${row}`)
    }
  }
  return result
}

async function elevationRaster(bounds) {
  const options = {format:'tiff',pixelType:'F32',compression:'None'}
  const retrieve = (extent,size) => raster([dem],extent,size,options,0x4949,
    bytes => encodeElevations(bytes,size))
  const [west,south,east,north] = bounds
  const heights = await retrieve(bounds,landscapeGrid)
  async function fill(col,row,size) {
    let gap = false
    for (let z=0;z<size;z++) for (let x=0;x<size;x++) {
      const offset = 2*((row+z)*landscapeGrid+col+x)
      gap ||= heights.readUInt16LE(offset)===0
    }
    if (!gap || size<=64) return
    const half = size/2
    const stepX = (east-west)/landscapeGrid, stepY = (north-south)/landscapeGrid
    // Keep valid samples and re-request gaps in smaller windows on the same grid.
    await Promise.all([[0,0],[half,0],[0,half],[half,half]].map(async ([x,z]) => {
      const i = col+x, j = row+z
      const extent = [west+i*stepX,north-(j+half)*stepY,west+(i+half)*stepX,north-j*stepY]
      const patch = await retrieve(extent,half)
      for (let dz=0;dz<half;dz++) for (let dx=0;dx<half;dx++) {
        const offset = 2*((j+dz)*landscapeGrid+i+dx)
        if (heights.readUInt16LE(offset)===0)
          heights.writeUInt16LE(patch.readUInt16LE(2*(dz*half+dx)),offset)
      }
      await fill(i,j,half)
    }))
  }
  await fill(0,0,landscapeGrid)
  for (let i=0;i<heights.length;i+=2) if (heights.readUInt16LE(i)===0)
    throw Error(`3DEP elevation still missing at sample ${i/2} in ${bounds.join(',')}`)
  return heights
}

async function vegetationMask(photo) {
  const rgb = await new Promise((resolve,reject) => {
    const decoder = spawn('ffmpeg',['-hide_banner','-loglevel','error','-threads','1','-i','pipe:0',
      '-frames:v','1','-threads','1','-f','rawvideo','-pix_fmt','rgb24','pipe:1'])
    const chunks = [], stderr = []
    decoder.stdout.on('data',chunk => chunks.push(chunk))
    decoder.stderr.on('data',chunk => stderr.push(chunk))
    decoder.on('error',reject)
    decoder.stdin.on('error',reject)
    decoder.on('close',code => {
      if (code!==0) reject(Error(`ffmpeg exited with ${code}: ${Buffer.concat(stderr)}`))
      else resolve(Buffer.concat(chunks))
    })
    decoder.stdin.end(photo)
  })
  if (rgb.length!==3*detailGrid**2) throw Error('Unexpected false-color NAIP image size')
  const mask = Buffer.alloc(detailGrid**2/4)
  for (let i=0;i<detailGrid**2;i++) {
    const nir = rgb[3*i], red = rgb[3*i+1], green = rgb[3*i+2]
    // Broad spectral classes; the runtime also checks slope before placing rocks.
    const type = nir>60 && nir-red>Math.max(28,(nir+red)*.23) && green<115 ? 1
      : red>126 && green>120 && Math.abs(red-green)<33 && nir-red<28 ? 2 : 0
    mask[i>>2] |= type<<((i&3)*2)
  }
  return mask
}

await mkdir(output,{recursive:true})
const existing = new Set(await readdir(output))
const selection = process.argv.slice(2).filter(arg => arg!=='--refresh')
for (const key of selection) if (!tiles.includes(key)) throw Error(`Unknown landscape tile ${key}`)
const queue = tiles.filter(key => (!selection.length || selection.includes(key)) &&
  (process.argv.includes('--refresh') || !existing.has(`${key}.bin`)))
console.log(`Capturing ${queue.length} of ${tiles.length} landscape tiles`)
const errors = []
await Promise.all(Array.from({length:6},async () => {
  for (let key; (key = queue.shift());) {
    const bounds = landscapeBounds(...key.split('_').map(Number))
    const half = (bounds[2]-bounds[0])/(2*(landscapeGrid-1))
    const padded = bounds.map((value,i) => value+(i<2?-half:half))
    try {
      const [heights,photo,mask] = await Promise.all([
        elevationRaster(padded),
        raster([naip,usda],bounds,1024,{format:'jpg',bandIds:'0,1,2',compressionQuality:77},0xffd8),
        raster([naip,usda],bounds,detailGrid,{format:'jpg',bandIds:'3,0,1',compressionQuality:88},0xffd8,vegetationMask)
      ])
      await writeFile(new URL(`${key}.bin`,output),Buffer.concat([heights,mask,await encodeSceneryPhoto(photo)]))
      console.log(key)
    } catch (error) {
      errors.push(key)
      console.error(`Could not capture landscape tile ${key}: ${error.message}`)
    }
  }
}))
if (errors.length) throw Error(`Missing ${errors.length} landscape tiles: ${errors.join(', ')}`)
