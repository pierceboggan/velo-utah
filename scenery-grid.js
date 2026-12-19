export const tileSize = .02
export const gridSize = 128
export const sceneryRadius = 4500
export const tileKey = (i,j) => `${i}_${j}`
export const tileBounds = (i,j) => [i*tileSize,j*tileSize,(i+1)*tileSize,(j+1)*tileSize]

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
