export const tileSize = .02
export const gridSize = 128
export const sceneryRadius = 4500
export const tileKey = (i,j) => `${i}_${j}`
export const tileBounds = (i,j) => [i*tileSize,j*tileSize,(i+1)*tileSize,(j+1)*tileSize]

export function tileNormals(heights,width,depth) {
  const normals = new Float32Array(gridSize*gridSize*3)
  const stepX = width/(gridSize-1), stepZ = depth/(gridSize-1)
  for (let z=0;z<gridSize;z++) for (let x=0;x<gridSize;x++) {
    const left = Math.max(0,x-1), right = Math.min(gridSize-1,x+1)
    const north = Math.max(0,z-1), south = Math.min(gridSize-1,z+1)
    const dx = .1*(heights[z*gridSize+right]-heights[z*gridSize+left])/((right-left)*stepX)
    const dz = .1*(heights[south*gridSize+x]-heights[north*gridSize+x])/((south-north)*stepZ)
    const length = Math.hypot(dx,1,dz), i = (z*gridSize+x)*3
    normals[i] = -dx/length
    normals[i+1] = 1/length
    normals[i+2] = -dz/length
  }
  return normals
}

export function tileElevation(heights,u,v) {
  const x = u*(gridSize-1), z = v*(gridSize-1)
  const i = Math.min(gridSize-2,Math.floor(x)), j = Math.min(gridSize-2,Math.floor(z))
  const a = j*gridSize+i, b = a+1, c = a+gridSize, d = c+1
  const s = x-i, t = z-j
  // Match the triangles in the mesh, including on steep slopes and at edges.
  return .1*(s+t<=1
    ? heights[a]*(1-s-t)+heights[b]*s+heights[c]*t
    : heights[d]*(s+t-1)+heights[b]*(1-t)+heights[c]*(1-s))
}
