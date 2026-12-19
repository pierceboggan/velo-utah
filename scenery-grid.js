export const tileSize = .02
export const gridSize = 128
export const sceneryRadius = 4500
export const tileKey = (i,j) => `${i}_${j}`
export const tileBounds = (i,j) => [i*tileSize,j*tileSize,(i+1)*tileSize,(j+1)*tileSize]

export function tileNormals(heights,width,depth,size=gridSize) {
  const normals = new Float32Array(size*size*3)
  const stepX = width/(size-1), stepZ = depth/(size-1)
  for (let z=0;z<size;z++) for (let x=0;x<size;x++) {
    const left = Math.max(0,x-1), right = Math.min(size-1,x+1)
    const north = Math.max(0,z-1), south = Math.min(size-1,z+1)
    const dx = .1*(heights[z*size+right]-heights[z*size+left])/((right-left)*stepX)
    const dz = .1*(heights[south*size+x]-heights[north*size+x])/((south-north)*stepZ)
    const length = Math.hypot(dx,1,dz), i = (z*size+x)*3
    normals[i] = -dx/length
    normals[i+1] = 1/length
    normals[i+2] = -dz/length
  }
  return normals
}

export function distantIndices(size,stride) {
  const end = size-1, indices = []
  const steps = [0]
  for (let step=stride;step<end-1;step+=stride) steps.push(step)
  steps.push(end)
  for (let j=0;j<steps.length-1;j++) for (let i=0;i<steps.length-1;i++) {
    const x = steps[i], z = steps[j], r = steps[i+1], b = steps[j+1]
    const nw = z*size+x, ne = z*size+r, sw = b*size+x, se = b*size+r
    if (x>0 && z>0 && r<end && b<end) {
      indices.push(nw,sw,ne,ne,sw,se)
      continue
    }
    // Keep every sample on the perimeter so different LODs meet without cracks.
    const perimeter = [nw]
    if (x===0) for (let row=z+1;row<b;row++) perimeter.push(row*size)
    perimeter.push(sw)
    if (b===end) for (let col=x+1;col<r;col++) perimeter.push(b*size+col)
    perimeter.push(se)
    if (r===end) for (let row=b-1;row>z;row--) perimeter.push(row*size+r)
    perimeter.push(ne)
    if (z===0) for (let col=r-1;col>x;col--) perimeter.push(col)
    const center = Math.floor((z+b)/2)*size+Math.floor((x+r)/2)
    for (let k=0;k<perimeter.length;k++) indices.push(center,perimeter[k],perimeter[(k+1)%perimeter.length])
  }
  return indices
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
