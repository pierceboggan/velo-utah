export function terrainDetails(positions,mask,verts) {
  const canopy = new Float32Array(verts*verts)
  const normals = new Float32Array(positions.length)
  const indices = new Uint32Array((verts-1)*(verts-1)*6)
  let offset = 0
  for (let j=0;j<verts-1;j++) for (let i=0;i<verts-1;i++) {
    const a=j*verts+i, b=a+1, c=a+verts, d=c+1
    indices.set([a,c,b,b,c,d],offset)
    offset += 6
  }
  for (let k=0;k<indices.length;k+=3) {
    const a=indices[k]*3, b=indices[k+1]*3, c=indices[k+2]*3
    const cbx=positions[c]-positions[b], cby=positions[c+1]-positions[b+1], cbz=positions[c+2]-positions[b+2]
    const abx=positions[a]-positions[b], aby=positions[a+1]-positions[b+1], abz=positions[a+2]-positions[b+2]
    const nx=cby*abz-cbz*aby, ny=cbz*abx-cbx*abz, nz=cbx*aby-cby*abx
    for (const n of [a,b,c]) { normals[n]+=nx; normals[n+1]+=ny; normals[n+2]+=nz }
  }
  for (let k=0;k<normals.length;k+=3) {
    const length = Math.hypot(normals[k],normals[k+1],normals[k+2]) || 1
    normals[k]/=length; normals[k+1]/=length; normals[k+2]/=length
  }
  for (let j=0;j<verts;j++) for (let i=0;i<verts;i++) {
    let sum = 0, n = 0
    for (let dj=-2;dj<=2;dj++) for (let di=-2;di<=2;di++) {
      const jj=j+dj, ii=i+di
      if (jj<0 || ii<0 || jj>=verts || ii>=verts) continue
      sum += mask[jj*verts+ii]
      n++
    }
    canopy[j*verts+i] = Math.min(1,1.6*sum/n)
  }
  return {positions,indices,normals,canopy}
}
