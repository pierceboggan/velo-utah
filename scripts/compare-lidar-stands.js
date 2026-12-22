// LANDFIRE LF 2023 EVT CONUS ImageServer /getSamples, WGS84. 30 m proxy labels.
// 7011: Rocky Mountain Aspen Forest and Woodland. 7055: subalpine spruce-fir.
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {gunzipSync} from 'node:zlib'
import {decodeTile,tileMeters} from '../lidar-grid.js'
import {mercator} from './lidar-ept.js'

const groups = {
  calibration:[
    [-111.54875,40.60755,1],
    [-111.50835,40.61275,1],
    [-111.51185,40.61345,0],
    [-111.52265,40.61025,0]
  ],
  evaluation:[
    [-111.55635,40.60675,0],
    [-111.54195,40.61035,1],
    [-111.53235,40.60995,1],
    [-111.49995,40.62595,1]
  ]
}
const [dir='lidar',group='evaluation'] = process.argv.slice(2)
if (!Object.hasOwn(groups,group)) throw Error('Expected calibration or evaluation')
const names = ['conifer','aspen','scrub']
const radius = 22
let agreement = 0, measured = 0
for (const [lon,lat,kind] of groups[group]) {
  const [x,y] = mercator(lon,lat)
  const pad = radius/Math.cos(lat*Math.PI/180)
  const counts = [0,0,0]
  for (let tx=Math.floor((x-pad)/tileMeters);tx<=Math.floor((x+pad)/tileMeters);tx++) {
    for (let ty=Math.floor((y-pad)/tileMeters);ty<=Math.floor((y+pad)/tileMeters);ty++) {
      let data
      try { data = await readFile(join(dir,`${tx}_${ty}.lid`)) }
      catch (error) {
        if (error.code!=='ENOENT') throw error
        console.warn(`No tile ${tx}_${ty} at stand ${lon}, ${lat}`)
        continue
      }
      for (const tree of decodeTile(gunzipSync(data)).trees) {
        if ((tx*tileMeters+tree.x-x)**2+(ty*tileMeters+tree.y-y)**2<=pad**2) counts[tree.kind]++
      }
    }
  }
  const count = counts.reduce((a,b) => a+b,0)
  if (count) { agreement += counts[kind]/count; measured++ }
  console.log(`${lon}, ${lat} (${names[kind]}): [${counts.join(', ')}]${count ? '' : ' no crowns'}`)
}
if (!measured) throw Error(`No crowns at ${group} stands in ${dir}`)
console.log(`${group}: ${(100*agreement/measured).toFixed(1)}% mean mapped-type share across ${measured} stands`)
