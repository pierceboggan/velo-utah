import {test} from 'node:test'
import {strict as assert} from 'node:assert'
import * as T from 'three'
import {terrainDetails} from './terrain-compute.js'

test('worker terrain details match indexed Three.js normals and canopy boundaries', () => {
  const positions = new Float32Array([
    0,0,0, 1,1,0, 2,0,0,
    0,0,1, 1,2,1, 2,0,1,
    0,1,2, 1,0,2, 2,0,2
  ])
  const mask = new Float32Array([1,0,0,0,1,0,0,0,0])
  const result = terrainDetails(positions,mask,3)
  const geometry = new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(result.indices,1))
  geometry.setAttribute('position',new T.BufferAttribute(positions,3))
  geometry.computeVertexNormals()
  for (let i=0;i<result.normals.length;i++)
    assert.ok(Math.abs(result.normals[i]-geometry.attributes.normal.array[i])<1e-6)
  for (const value of result.canopy) assert.ok(Math.abs(value-3.2/9)<1e-6)
  geometry.dispose()
})
