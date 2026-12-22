import {readFile} from 'node:fs/promises'
import {basename, join} from 'node:path'
import {get, mercator, readLaz} from './lidar-ept.js'

export const kamasWorkunit = 'UT_StatewideNCentral_2_2020'
const project = `Elevation/LPC/Projects/UT_StatewideNCentral_2020_A20/${kamasWorkunit}/`
const index = `https://prd-tnm.s3.amazonaws.com/StagedProducts/${project}${kamasWorkunit}.vpc`
const downloads = `https://rockyweb.usgs.gov/vdelivery/Datasets/Staged/${project}`

// Inverse UTM zone 12N on GRS80. Match the route grid using NAD83 as WGS84 horizontally,
// as in the other lidar sources. Keep the NAVD88 elevation in meters unchanged.
const a = 6378137, f = 1/298.257222101, k = .9996
const e2 = f*(2-f), ep2 = e2/(1-e2), n = f/(2-f)
const meridian = a*k*(1-e2/4-3*e2**2/64-5*e2**3/256)
const j1 = 3*n/2-27*n**3/32, j2 = 21*n**2/16-55*n**4/32, j3 = 151*n**3/96, j4 = 1097*n**4/512
const rad = Math.PI/180

export function utm12ToGeographic(x,y) {
  const u = y/meridian
  const p = u+j1*Math.sin(2*u)+j2*Math.sin(4*u)+j3*Math.sin(6*u)+j4*Math.sin(8*u)
  const sin = Math.sin(p), cos = Math.cos(p), tan = sin/cos
  const q = 1-e2*sin*sin, c = ep2*cos*cos, t = tan*tan
  const d = (x-500000)*Math.sqrt(q)/(k*a), d2 = d*d
  const lon = d*(1-d2*(1+2*t+c)/6+d2*d2*(5-2*c+28*t-3*c*c+8*ep2+24*t*t)/120)/cos
  const lat = p-q*tan/(1-e2)*d2*(.5-d2*(5+3*t+10*c-4*c*c-9*ep2)/24+
    d2*d2*(61+90*t+298*c+45*t*t-252*ep2-3*c*c)/720)
  return [-111+lon/rad,lat/rad]
}

export async function kamasDataset() {
  const cache = process.env.KAMAS_LIDAR_CACHE
  const catalog = cache ? JSON.parse(await readFile(join(cache,`${kamasWorkunit}.vpc`),'utf8')) : await get(index)
  if (!catalog?.features?.length) throw Error(`Missing lidar tile index: ${index}`)
  const files = catalog.features.map(({bbox:[w,s,,e,n],assets}) => {
    const url = new URL(assets.data.href,downloads).href
    if (!url.startsWith(`${downloads}LAZ/`) || !url.endsWith('.laz')) throw Error(`Unexpected lidar tile URL: ${url}`)
    return {bounds:[...mercator(w,s),...mercator(e,n)],url}
  })
  return {
    nodes([w,s,e,n]) {
      return files.filter(({bounds:[left,bottom,right,top]}) =>
        left<=e && right>=w && bottom<=n && top>=s).map(file => file.url)
    },
    async points(url,accept) {
      const bytes = cache ? await readFile(join(cache,basename(new URL(url).pathname))) : await get(url,'bytes',900000)
      if (!bytes) throw Error(`Missing lidar tile: ${url}`)
      try {
        await readLaz(bytes,(x,y,z,cls) => {
          const [mx,my] = mercator(...utm12ToGeographic(x,y))
          accept(mx,my,z,cls)
        })
      } catch (error) {
        throw Error(`Failed to decode ${url}`,{cause:error})
      }
    }
  }
}
