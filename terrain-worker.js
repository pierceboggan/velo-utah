import {terrainDetails} from './terrain-compute.js'

self.onmessage = ({data:{id,positions,mask,verts}}) => {
  const result = terrainDetails(positions,mask,verts)
  self.postMessage({id,...result},[result.positions.buffer,result.indices.buffer,result.normals.buffer,result.canopy.buffer])
}
