// OpenTopoData SRTM90m samples, south to north, west to east.
const heights = [
  [2956,2792,2679,2662,2597],
  [3002,2837,2809,2715,2728],
  [2771,2846,2666,2543,2539],
  [2782,2572,2708,2515,2290],
  [2629,2542,2514,2321,2347]
]

export function parkCityTerrain(track) {
  const sw = track.project(-111.55,40.60)
  const ne = track.project(-111.50,40.64)
  return (x,z) => {
    const u = 4*(x-sw.x)/(ne.x-sw.x)
    const v = 4*(z-sw.z)/(ne.z-sw.z)
    if (u<0 || u>4 || v<0 || v>4) return undefined
    const i = Math.min(3,Math.floor(u)), j = Math.min(3,Math.floor(v))
    const row = k => heights[k][i]*(1-u+i)+heights[k][i+1]*(u-i)
    return row(j)*(1-v+j)+row(j+1)*(v-j)
  }
}
